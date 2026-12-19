/**
 * 播放上报、缓存统计与清理、平台列表。
 */
import { createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { fail, readJson, sendJson } from '../../http.js'
import { isAllowedCoverUrl } from '../../url-safety.js'
import { readTrackMeta } from '../../../services/media/meta.js'
import { createCacheWriter } from '../../../services/media/cache-writer.js'
import { omni } from '../../../providers/sources/index.js'
import { resolveLegacyStream } from '../../../providers/index.js'
import * as ND from '../../../providers/navidrome.js'
import { createFoliaLoginBridge } from '../../../providers/login/folia-session.js'
import { createSourceAuthPort } from '../../../providers/login/source-auth.js'
import { loginFailureOf } from '../../../services/core/login-failure.js'
import { kugouServiceStatus, refreshKugouAccount, restartKugouService } from '../../../providers/sources/kugou-folia/status.js'
import { createAmllClient } from '../../../services/lyrics/amll.js'
import { pickBestLyricCandidate } from '../../../services/lyrics/lyrics-match.js'
import { classifyOnlineFailure } from '../../../services/playback/online-failure.js'
import { buildLyricSourceOrder, isLyricSource } from '../../../services/lyrics/lyrics-sources.js'
import { recommendPodcasts, searchPodcasts, channelPrograms, podcastProgram } from '../../../services/online/netease-podcasts.js'
import {
  buildLyricSearchQuery,
  findBestLyrics,
  linesFromLrc,
  lrcTime,
} from '../../../services/lyrics/lyrics-match-runner.js'
import {
  ONLINE_QUALITY_LADDER, ONLINE_REFERERS, ONLINE_UA, cdnFailureMessage, nextLowerOnlineQuality, onlineAudioMime, onlineLyricKey, onlineReferer, onlineSongId, peekFirstChunk, rangeStartOf, replayGainHeaders, retriableCdnStatus, sniffAudioMime, sniffFileAudioMime, writeUpstreamBody,
} from './stream.js'

function ok(res, ...args) { sendJson(res, ...args); return true }
function err(res, ...args) { fail(res, ...args); return true }

export async function handleCacheRoutes(ctx, req, res, route) {
  const { REQUIRED_DEPS, lyricRecords, mediaCache, cacheWriter, onlineFailureOf, resolveStreamInfo, serveCachedAudio, isOnlineSource, supportsQrLogin, localServiceStatus, restartLocalService, recentReports, allowPlaybackReport, loginStore, login, lyricMatchIo, ioOverride, fetchLyricSource, payloadHasWords, findMatchedLyric, settings, providerStore, accountStore, accountReads, kugouSessions, profileState, vipInfoState, vipState, invalidateProviderCaches } = ctx
  const { url, pathname, method, params } = route
    if (pathname === '/online/played' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const provider = String(body?.provider || '')
      const id = String(body?.id || '')
      if (!isOnlineSource(provider) || id === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / id')
      }
      if (cacheWriter === null) return ok(res, 200, { ok: true, stored: false, reason: 'unavailable' })
      const requestedQuality = String(body?.quality || '')
      const preferred = ['standard', 'high', 'lossless', 'hires'].includes(requestedQuality)
        ? requestedQuality
        : (await settings.read()).onlineQuality || 'standard'
      // Record a copy at the level the stream route would ask at (preference clamped to the levels
      // the source lists — quality.js); serveCachedAudio matches copies against that same level.
      const quality = omni.qualityFor(provider, preferred)
      const result = await cacheWriter.storePlayed({
        provider,
        id,
        quality,
        limitGb: body?.limitGb,
        durationSec: body?.durationSec,
        coverUrl: body?.coverUrl,
      })
      return ok(res, 200, { ok: true, ...result })
    }

    if (pathname === '/online/cache/distrust' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const provider = String(body?.provider || '')
      const id = String(body?.id || '')
      if (!isOnlineSource(provider) || id === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / id')
      }
      // The copy failed to decode: bypass it for the rest of this process, like Folia's
      // session-scoped distrust mark. A successful write clears it.
      if (cacheWriter !== null) cacheWriter.markDistrusted(provider, id)
      return ok(res, 200, { ok: true })
    }

    if (pathname === '/online/cache-info' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const id = (params.get('id') || '').trim()
      if (!isOnlineSource(provider) || id === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / id')
      }
      const cached = mediaCache === undefined ? null : await mediaCache.lookup(provider, id)
      return ok(res, 200, {
        ok: true,
        cached: cached !== null,
        quality: cached === null ? '' : cached.quality,
        size: cached === null ? 0 : cached.size,
        replayGain: cached === null ? null : cached.replayGain,
      })
    }

    if (pathname === '/online/cache' && method === 'GET') {
      const stats =
        mediaCache === undefined
          ? { songs: 0, files: 0, bytes: 0, categories: { audio: { files: 0, bytes: 0 }, cover: { files: 0, bytes: 0 } } }
          : await mediaCache.stats()
      return ok(res, 200, { ok: true, ...stats })
    }

    if (pathname === '/online/cache' && method === 'POST') {
      let body = null
      try {
        body = await readJson(req)
      } catch {
        body = null
      }
      const category = body?.category === 'audio' || body?.category === 'cover' || body?.category === 'lyrics'
        ? body.category
        : 'all'
      let removed = 0
      if (category === 'lyrics') {
        removed = (await lyricRecords.clear?.()) ?? 0
      } else if (mediaCache !== undefined) {
        removed = await mediaCache.clear(category)
      }
      return ok(res, 200, { ok: true, removed, category })
    }

    if (pathname === '/online/providers' && method === 'GET') {
      // 酷狗的登录态在移植源里（桥自己加密存），过期由上游的读取判定；这里只读一次账号，
      // 让下面的头像/昵称补全有东西可用。
      // Folia 的规则：先用磁盘里的账号快照回答，平台校验放到后台。
      // 这里不能 await 网络，否则首屏会把「还不知道」显示成「未登录」。
      void refreshKugouAccount()
      const summary = providerStore === undefined ? {} : await providerStore.summary()
      const accounts = accountStore === undefined ? {} : await accountStore.summary()
      // The registry also contains the local library (kind: 'local'). It is not an
      // online provider and must not be sent to the client's source list.
      const onlineSources = omni.summaries().filter((source) => source.kind === 'online')
      const registeredIds = new Set(onlineSources.map((source) => source.id))
      // Every registered platform the store knows about is refreshed; the
      // registry is the platform list, not this loop.
      for (const provider of Object.keys(summary)) {
        if (!registeredIds.has(provider)) continue
        if (summary[provider] && summary[provider].loggedIn === true) {
          const account = accounts[provider]
          // Folia: show the kept snapshot at once; fill what it has now and let the
          // platform answer in the background. A missing name/avatar must not delay
          // the status response or turn into a signed-out row.
          if (account?.user) {
            if (account.user.nickname) summary[provider].nickname = account.user.nickname
            if (account.user.avatarUrl) summary[provider].avatarUrl = account.user.avatarUrl
            if (account.user.id) summary[provider].accountId = account.user.id
          }
          if (accountReads !== undefined) void accountReads.readIfStale(provider)
          // Warm the profile/VIP caches for the next read; never wait for them here.
          void profileState(provider)
          void vipInfoState(provider)
        }
      }
      // Sources registered outside the legacy provider store (Bodian today) are
      // merged in here so the client can list every platform with its
      // capabilities. A stored row for a platform this runtime cannot register
      // (optional package missing) is not shown.
      const merged = {}
      const registered = new Set()
      for (const source of onlineSources) {
        registered.add(source.id)
        const account = accounts[source.id] ?? null
        const row = summary[source.id] ?? null
        const storedSignedIn = summary[source.id]?.loggedIn === true
        // Folia: what was kept on disk is shown at once; the platform is asked in the
        // background. `unknown`/`loading` means "still finding out", not "signed out".
        const storedUser =
          account?.user && (account.user.id || account.user.nickname || account.user.avatarUrl)
            ? account.user
            : null
        // The window reads `avatarUrl`/`nickname` from the row; expose the same fields as
        // a user object so every caller sees the profile even without a full account read.
        const rowUser =
          row && (row.accountId || row.nickname || row.avatarUrl)
            ? { id: String(row.accountId || ''), nickname: row.nickname || '', avatarUrl: row.avatarUrl || '' }
            : null
        // A Folia source's kept account lives in accounts.json; its old sessions row must
        // not be mistaken for a kept account (that was the stale "signed in" bug).
        const user = source.folia === true ? storedUser : (storedUser ?? rowUser)
        // Kept account present: show authenticated immediately (freshness may be stale).
        // Credentials present but no kept user yet: 'unknown' while the platform is asked.
        const checking = storedSignedIn && user === null
        const status = storedSignedIn ? (checking ? 'unknown' : 'authenticated') : 'anonymous'
        const hydration = checking ? 'loading' : 'ready'
        if (storedSignedIn && accountReads !== undefined) void accountReads.readIfStale(source.id)
        merged[source.id] = {
          ...(summary[source.id] ?? {}),
          // 登录态本身也以这里算出来的为准：移植源没登录时，旧快照的 loggedIn 不能让界面以为已登录；
          // 同时把旧快照里的昵称/头像/会员信息一并清掉。
          loggedIn: storedSignedIn,
          ...(checking ? { nickname: '', avatarUrl: '', accountId: '', vip: false, vipExpiresAt: '' } : {}),
          ...(source.folia === true && !storedSignedIn ? { nickname: '', avatarUrl: '', accountId: '', vip: false, vipExpiresAt: '' } : {}),
          displayName: source.displayName,
          kind: source.kind,
          capabilities: source.capabilities,
          searchKinds: omni.searchKinds(source.id),
          qualityLevels: source.qualityLevels,
          loginMethods: source.loginMethods,
          availability: source.availability,
          // Navidrome is "configured" once a server is stored; the other platforms need
          // no configuration beyond signing in.
          configured: source.id === 'navidrome'
            ? Boolean(summary[source.id] && summary[source.id].server)
            : true,
          requiresAccount: source.requiresAccount,
          status: status,
          user: storedSignedIn ? user : null,
          collections: Array.isArray(account?.collections) ? account.collections : [],
          freshness: checking ? 'refreshing' : (account?.freshness ?? 'stale'),
          lastUpdatedAt: Number(account?.savedAt) || 0,
          error: account?.error ?? undefined,
          hydration: hydration,
        }
      }
      for (const [id, entry] of Object.entries(summary)) {
        if (registered.has(id) && merged[id] === undefined) merged[id] = entry
      }
      return ok(res, 200, { ok: true, providers: merged })
    }
  return false
}
