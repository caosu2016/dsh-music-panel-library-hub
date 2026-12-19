/**
 * 在线登录路由：扫码登录、会话、本地服务、自检、Navidrome 登录与退出。
 */
import { fail, readJson, sendJson } from '../../http.js'
import { omni } from '../../../providers/sources/index.js'
import * as ND from '../../../providers/navidrome.js'
import { loginFailureOf } from '../../../services/core/login-failure.js'

function ok(res, ...args) { sendJson(res, ...args); return true }
function err(res, ...args) { fail(res, ...args); return true }

export async function handleLoginRoutes(ctx, req, res, route) {
  const { isOnlineSource, supportsQrLogin, localServiceStatus, restartLocalService, login, providerStore, accountStore, accountReads } = ctx
  const { url, pathname, method, params } = route
    if (pathname === '/online/login/start' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const provider = String(body?.provider || '')
      if (!supportsQrLogin(provider)) {
        return err(res, 400, 'BAD_PROVIDER', '未知平台')
      }
      try {
        const mode = String(body?.mode || '')
        const snapshot = await login.start(provider, mode)
        if (snapshot.status === 'error') {
          const failure = loginFailureOf('start', {
            message: snapshot.message,
            code: snapshot.failure === null || snapshot.failure === undefined ? '' : snapshot.failure.code,
            retryAfterMs: snapshot.failure?.retryAfterMs,
          })
          return err(res, 502, 'LOGIN_START_FAILED', failure.message, { failure: failure.case, facts: failure.facts })
        }
        return ok(res, 200, {
          ok: true,
          provider,
          mode,
          key: snapshot.key,
          imageDataUrl: snapshot.imageDataUrl,
          url: snapshot.url,
          expiresAt: snapshot.expiresAt,
        })
      } catch (error) {
        const failure = loginFailureOf('start', error)
        return err(res, 502, 'LOGIN_START_FAILED', failure.message, { failure: failure.case, facts: failure.facts })
      }
    }


    // Folia-shaped account session: one snapshot for the client controller.
    // The Host owns the QR state machine; the client no longer passes keys
    // around or re-derives phases from a raw status string.
    if (pathname === '/online/login/status' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const key = (params.get('key') || '').trim()
      if (!supportsQrLogin(provider) || key === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / key')
      }
      // A poll belongs to the exact key it was started with. Without this an
      // answer from a replaced attempt would overwrite the current one.
      const current = login.snapshot(provider)
      if (String(current?.key ?? '') !== key) {
        return err(res, 409, 'LOGIN_STALE', '这次登录已经被新的尝试取代')
      }
      try {
        const snapshot = await login.poll(provider)
        if (snapshot.status === 'error') {
          const failure = loginFailureOf('check', {
            message: snapshot.message,
            code: snapshot.failure === null || snapshot.failure === undefined ? '' : snapshot.failure.code,
            case: snapshot.failure?.case,
            retryAfterMs: snapshot.failure?.retryAfterMs,
            scanned: snapshot.detail === 'scanned',
          })
          return err(res, 502, 'LOGIN_STATUS_FAILED', failure.message, { failure: failure.case, facts: failure.facts })
        }
        const status = snapshot.status === 'authenticated'
          ? 'success'
          : snapshot.transient === true
            ? (snapshot.detail === 'scanned' ? 'scanned' : 'waiting')
            : snapshot.detail || snapshot.status
        return ok(res, 200, { ok: true, status, transient: snapshot.transient === true })
      } catch (error) {
        const failure = loginFailureOf('check', error)
        return err(res, 502, 'LOGIN_STATUS_FAILED', failure.message, { failure: failure.case, facts: failure.facts })
      }
    }

    if (pathname === '/online/login/session' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      if (!supportsQrLogin(provider)) {
        return err(res, 400, 'BAD_PROVIDER', '该平台没有扫码登录')
      }
      try {
        // Reading the session is a read: it must not poll the platform and
        // change the sign-in state under the caller.
        return ok(res, 200, {
          ok: true,
          provider,
          login: login.sessionOf(provider),
          lastLoginCompletion: null,
          setup: null,
        })
      } catch (error) {
        return err(
          res,
          502,
          'LOGIN_SESSION_FAILED',
          error instanceof Error ? error.message : '登录会话查询失败',
        )
      }
    }

    if (pathname === '/online/login/cancel' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const provider = String(body?.provider || '')
      if (!supportsQrLogin(provider)) {
        return err(res, 400, 'BAD_PROVIDER', '该平台没有扫码登录')
      }
      // The key makes the cancel attempt-scoped: a window that closed after a newer
      // attempt started must not delete the newer one.
      await login.cancel(provider, String(body?.key || ''))
      return ok(res, 200, { ok: true })
    }

    // Navidrome/Subsonic has no QR flow: the client posts a server URL plus
    // credentials, we verify with ping, then persist only salt + token.
    if (pathname === '/online/account-sync' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const provider = String(body?.provider || '')
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      if (accountReads === undefined) return ok(res, 200, { ok: true, account: null })
      try {
        const account = await accountReads.read(provider, 'sync')
        return ok(res, 200, { ok: true, account })
      } catch (error) {
        return err(res, 502, 'ACCOUNT_SYNC_FAILED', error instanceof Error ? error.message : '账号同步失败')
      }
    }

    if (pathname === '/online/account' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      return ok(res, 200, {
        ok: true,
        account: accountStore === undefined ? null : await accountStore.get(provider),
      })
    }

    if (pathname === '/online/login/local-service' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      return ok(res, 200, { ok: true, localService: await localServiceStatus(provider) })
    }

    if (pathname === '/online/login/local-service/restart' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const provider = String(body?.provider || '')
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      await restartLocalService(provider)
      return ok(res, 200, { ok: true, localService: await localServiceStatus(provider) })
    }

    if (pathname === '/online/login/self-check' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const checks = [{
        id: 'source',
        ok: isOnlineSource(provider),
        detail: isOnlineSource(provider) ? 'registered' : 'not registered',
      }]
      const local = await localServiceStatus(provider)
      if (local.available === true) {
        checks.push({
          id: 'local-service',
          ok: local.failed !== true,
          detail: local.error || (local.failed === true ? 'failed' : 'running or idle'),
        })
      }
      return ok(res, 200, { ok: checks.every((check) => check.ok), checks })
    }

    if (pathname === '/online/login/diagnostics' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const snapshot = login.snapshot(provider)
      const local = await localServiceStatus(provider)
      return ok(res, 200, {
        ok: true,
        lines: [
          `provider=${provider}`,
          `registered=${isOnlineSource(provider)}`,
          `phase=${snapshot?.status ?? 'unknown'}`,
          `failure=${snapshot?.failure?.code ?? 'none'}`,
          `local-service=${local.available ? (local.failed ? 'failed' : 'ok') : 'n/a'}`,
        ],
      })
    }

    if (pathname === '/online/navidrome/login' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const server = ND.normalizeServer(body?.server)
      const username = String(body?.username || '').trim()
      const password = String(body?.password || '')
      if (server === '') return err(res, 400, 'BAD_SERVER', '服务器地址无效')
      if (username === '') return err(res, 400, 'BAD_USER', '请填写用户名')
      if (password === '') return err(res, 400, 'BAD_PASSWORD', '请填写密码')

      const { salt, token } = ND.makeToken(password)
      // Opt-in: keeping the password lets the host mint a native JWT, which is
      // the only way to page through the whole library. Without it we store
      // just the salted token and fall back to Subsonic's random sample.
      const storePassword = body?.storePassword === true
      try {
        const info = await ND.ping({ server, username, salt, token })
        if (storePassword) {
          // Prove the password really works before writing it to disk.
          try {
            await ND.nativeSongs({ server, username, password }, { limit: 1 })
          } catch {
            return err(res, 400, 'NATIVE_LOGIN_FAILED', '原生接口登录失败，请检查密码')
          }
        }
        if (providerStore !== undefined) {
          await providerStore.setLogin('navidrome', {
            server,
            username,
            salt,
            token,
            password: storePassword ? password : '',
            nativeSongs: storePassword,
            nickname: username,
          })
        }
        return ok(res, 200, {
          ok: true,
          serverVersion: info.serverVersion,
          type: info.type,
          nativeSongs: storePassword,
        })
      } catch (error) {
        return err(
          res,
          502,
          'NAVIDROME_LOGIN_FAILED',
          error instanceof Error ? error.message : '连接服务器失败',
        )
      }
    }

    if (pathname === '/online/logout' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const provider = String(body?.provider || '')
      if (!isOnlineSource(provider)) {
        return err(res, 400, 'BAD_PROVIDER', '未知平台')
      }
      // The bridge clears the stored session and drops any pending QR state.
      await login.logout(provider)
      if (accountReads !== undefined) await accountReads.signOut(provider)
      // The native-API token cache is optional per source; a source without one must
      // not turn a sign-out into a failed request (or an unhandled rejection).
      try {
        omni.forgetTokens(provider)
      } catch {
        // Best effort: the stored session is already gone.
      }
      return ok(res, 200, { ok: true })
    }

    // Browseable song list. Only Navidrome serves one; the Chinese platforms are
    // search-driven and answer with an empty list.
    //
    // Two modes: when the user opted into the native API we page the whole
    // library (ordered on the server so pages never overlap); otherwise we
    // serve Subsonic's getRandomSongs sample, which has no offset.
  return false
}
