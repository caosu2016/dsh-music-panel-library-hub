/**
 * Reads one signed-in account from its platform and writes the display-level
 * snapshot (user, playlists, liked ids) into `stores/accounts.js`.
 *
 * Rules:
 * - one read per platform at a time; a second caller joins it
 * - a failed read never clears what was shown; it only marks the snapshot stale
 * - credentials are read from `providerStore` and never written here
 * - the function never rejects; callers are UI/status paths
 *
 * @module dsh-music-panel/services/account-read
 */

/** A snapshot older than this is refreshed the next time the account list is read. */
export const ACCOUNT_STALE_MS = 5 * 60 * 1000

/** 等平台回答「谁登录着」的上限（上游 WHO_WAIT_MS 的同一个意思）：问不动就保持现状。 */
export const WHO_WAIT_MS = 8_000

/** 平台明确说「这次请求要登录」：只有这一种失败才可能意味着登录过期。 */
function isAuthRequired(error) {
  return error !== null && typeof error === 'object' && error.code === 'auth-required'
}

/**
 * 等一个 Promise，超过上限就按「没回答」处理。
 *
 * 定时器**不能 unref**：在 node:test 这类「事件循环闲着就结束」的环境里，
 * unref 的超时永远等不到，测试会以 "Promise resolution is still pending but the
 * event loop has already resolved" 失败（Linux CI 上复现过，Windows 没暴露）。
 * 上限只有 8 秒，且 promise 一落定就 clearTimeout，不会拖住宿主。
 */
function answeredWithin(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms)
    promise.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error) => { clearTimeout(timer); reject(error) },
    )
  })
}

function messageOf(error) {
  if (error === null || error === undefined) return ''
  if (typeof error === 'string') return error
  if (typeof error.message === 'string') return error.message
  return String(error)
}

function normaliseUser(user) {
  if (user === null || typeof user !== 'object') return null
  return {
    id: String(user.id ?? user.accountId ?? ''),
    nickname: String(user.nickname ?? ''),
    avatarUrl: String(user.avatarUrl ?? ''),
  }
}

/**
 * @param {{
 *   accountStore: ReturnType<import('../stores/accounts.js').createAccountStore>,
 *   providerStore: ReturnType<import('../providers/provider-store.js').createProviderStore>,
 *   omni: object,
 *   now?: () => number,
 * }} options
 */
export function createAccountReads(options) {
  const accountStore = options.accountStore
  const providerStore = options.providerStore
  const omni = options.omni
  const now = options.now ?? (() => Date.now())
  const pending = new Map()
  const lastAttempt = new Map()
  const log = options.log && typeof options.log === 'object' ? options.log : null
  // 测试可改成几十毫秒；生产用 8 秒。
  const whoWaitMs = Number(options.whoWaitMs) > 0 ? Number(options.whoWaitMs) : WHO_WAIT_MS

  async function contextOf(provider) {
    return {
      cookie: await providerStore.cookie(provider),
      session: await providerStore.session(provider),
    }
  }

  /**
   * 平台说「这次要登录」之后，照上游 accountRead 的 askWho 再问一次「谁登录着」：
   * 答没人就是这个账号已经离开——清掉保存的账号、把凭据标记过期、让平台清它自己那份。
   * 问不动或答的是别的错，就保持原样（只标记失败），不拿一次网络抖动当过期。
   */
  async function askWho(provider) {
    let user
    try {
      user = await answeredWithin(omni.profile(provider, await contextOf(provider)), whoWaitMs)
    } catch (caught) {
      if (!isAuthRequired(caught)) return 'unknown'
      user = null
    }
    if (user !== null && user !== undefined) return 'user'
    await dropAccount(provider)
    return 'ran-out'
  }

  /** 账号离开：顺序照上游——先让平台清它那份，再清我们保存的账号与登录状态。 */
  async function dropAccount(provider) {
    try { await omni.signInRanOut(provider) } catch { /* 平台没有这一步就算了 */ }
    try { await accountStore.clear(provider) } catch { /* 清不掉也继续标记过期 */ }
    try { await providerStore?.markExpired?.(provider) } catch { /* 同上 */ }
    log?.warn?.('登录已失效，账号离开：已清掉保存的账号并标记凭据过期', { provider })
  }

  async function isSignedIn(provider) {
    const summary = await providerStore.summary()
    return summary[provider]?.loggedIn === true
  }

  /**
   * Read one account. Never rejects. `reason` is diagnostic only for now, but
   * the call sites already use Folia's names (`start`, `sign-in`, `switch`,
   * `sync`) so the decisions stay in one place.
   */
  function read(provider, reason = 'start') {
    const running = pending.get(provider)
    if (running !== undefined) return running
    const task = (async () => {
      let previous = null
      try {
        previous = await accountStore.get(provider)
      if (!(await isSignedIn(provider))) return previous
      const ctx = await contextOf(provider)
      let capabilities
      try {
        capabilities = omni.capabilities(provider)
      } catch (caught) {
        // A source can be temporarily unavailable while the host is booting; an
        // account snapshot must degrade to stale, never reject the host load.
        try { await accountStore.markError(provider, messageOf(caught)) } catch {}
        return previous
      }
      let user = previous?.user ?? null
      let collections = previous?.collections ?? []
      let likedSongIds = previous?.likedSongIds ?? []
      let failed = false
      // 只有 auth-required（或 profile 答「没人」）才可能意味着过期；别的错不能让账号消失。
      let authRequired = false
      let error = ''

      try {
        const profile = await omni.profile(provider, ctx)
        if (profile === null || profile === undefined) authRequired = true
        const nextUser = normaliseUser(profile)
        if (nextUser !== null) {
          // A provider may answer with only a nickname or only an avatar; never replace a
          // fuller stored user with the empty fields of a partial read.
          const merged = { ...(user ?? {}) }
          if (nextUser.id !== '') merged.id = nextUser.id
          if (nextUser.nickname !== '') merged.nickname = nextUser.nickname
          if (nextUser.avatarUrl !== '') merged.avatarUrl = nextUser.avatarUrl
          if (merged.id || merged.nickname || merged.avatarUrl) user = merged
        }
      } catch (caught) {
        failed = true
        if (isAuthRequired(caught)) authRequired = true
        error = messageOf(caught)
      }

      if (capabilities?.userPlaylists === true) {
        try {
          const list = await omni.myPlaylists(provider, ctx)
          if (Array.isArray(list)) collections = list
        } catch (caught) {
          failed = true
          if (isAuthRequired(caught)) authRequired = true
          error = error || messageOf(caught)
        }
      }

      if (capabilities?.likes === true) {
        try {
          const ids = await omni.likedIds(provider, ctx)
          if (Array.isArray(ids)) likedSongIds = ids
        } catch (caught) {
          failed = true
          if (isAuthRequired(caught)) authRequired = true
          error = error || messageOf(caught)
        }
      }

      if (authRequired) {
        // 照上游：再问一次「谁登录着」。答没人 → 这个账号离开（清快照、标记过期、平台清凭据）。
        const who = await askWho(provider)
        if (who === 'ran-out') return null
        // 问不动或答的仍是别人：保持原样，只把这次读取标记为失败。
      }

      if (failed) {
        await accountStore.markError(provider, error)
        if (previous === null) {
          await accountStore.save(provider, {
            user,
            collections,
            likedSongIds,
            freshness: 'error',
            error,
          })
        }
      } else {
        await accountStore.save(provider, {
          user,
          collections,
          likedSongIds,
          freshness: 'fresh',
          error: null,
          savedAt: now(),
        })
      }
        return await accountStore.get(provider)
      } catch (caught) {
        // The read is a status path: even store/source failures must resolve.
        try { await accountStore.markError(provider, messageOf(caught)) } catch {}
        return previous
      }
    })().finally(() => {
      pending.delete(provider)
    })
    pending.set(provider, task)
    return task
  }

  /** Read only when the snapshot is missing or older than the stale window. */
  async function readIfStale(provider) {
    const entry = await accountStore.get(provider)
    const last = lastAttempt.get(provider) ?? 0
    if (now() - last < 30_000) return entry
    if (entry === null || now() - (Number(entry.savedAt) || 0) > ACCOUNT_STALE_MS) {
      lastAttempt.set(provider, now())
      void read(provider, 'start')
    }
    return entry
  }

  async function signOut(provider) {
    pending.delete(provider)
    lastAttempt.delete(provider)
    await accountStore.clear(provider)
  }

  async function clearAll() {
    pending.clear()
    lastAttempt.clear()
    await accountStore.clearAll()
  }

  return {
    read,
    readIfStale,
    signOut,
    clearAll,
    summary: () => accountStore.summary(),
  }
}
