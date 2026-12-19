/**
 * Navidrome 原生 JWT 登录与原生接口请求。
 */

import { CLIENT_NAME, MAX_AUTH_BYTES, TIMEOUT_MS, normalizeServer } from './auth.js'

export const NATIVE_TOKEN_TTL_MS = 12 * 60 * 60 * 1000
export const nativeTokens = new Map()

export function nativeKey(config) {
  return normalizeServer(config.server) + '|' + String(config.username ?? '')
}

/** Drop a cached JWT, e.g. after the server answered 401. */
export function forgetNativeToken(config) {
  nativeTokens.delete(nativeKey(config))
}

/**
 * Drop every cached JWT.
 *
 * Used on logout, where the stored session has already been cleared and the
 * server + username needed to compute a key are gone. Without this, logging out
 * and back in — or changing the password — keeps reusing the old token until
 * its 12h TTL expires.
 */
export function forgetAllNativeTokens() {
  nativeTokens.clear()
}

export async function nativeLogin(config) {
  const key = nativeKey(config)
  const now = Date.now()
  const cached = nativeTokens.get(key)
  if (cached !== undefined && cached.expiresAt > now) return cached.token

  const server = normalizeServer(config.server)
  if (server === '') throw new Error('Navidrome 服务器地址无效')
  const password = String(config.password ?? '')
  if (password === '') throw new Error('未保存密码，无法读取完整曲库')

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(server + '/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'User-Agent': CLIENT_NAME },
      body: JSON.stringify({ username: String(config.username ?? ''), password }),
      signal: controller.signal,
    })
    if (!res.ok) throw new Error('Navidrome 登录失败 HTTP ' + res.status)
    const declared = Number(res.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > MAX_AUTH_BYTES) throw new Error('登录响应过大')
    const text = typeof res.text === 'function' ? await res.text() : ''
    if (text.length > MAX_AUTH_BYTES) throw new Error('登录响应过大')
    const data = text !== '' ? JSON.parse(text) : await res.json()
    const token = String((data && data.token) || '')
    if (token === '') throw new Error('Navidrome 登录响应缺少 token')
    nativeTokens.set(key, { token, expiresAt: now + NATIVE_TOKEN_TTL_MS })
    return token
  } finally {
    clearTimeout(timer)
  }
}


export const NATIVE_SORT = {
  title: 'title',
  artist: 'artist',
  album: 'album',
  duration: 'duration',
  added: 'createdAt',
  recent: 'playDate',
}

export async function nativeRequest(config, path, params, retry = true) {
  const server = normalizeServer(config.server)
  const token = await nativeLogin(config)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const url = server + path + '?' + params.toString()
    const res = await fetch(url, {
      headers: { 'x-nd-authorization': 'Bearer ' + token, 'User-Agent': CLIENT_NAME },
      signal: controller.signal,
    })
    // The JWT can expire between the TTL guess and the call; log in once more.
    if (res.status === 401 && retry) {
      forgetNativeToken(config)
      return nativeRequest(config, path, params, false)
    }
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const total = Number(res.headers.get('x-total-count'))
    const rows = await res.json()
    return { rows: Array.isArray(rows) ? rows : [], total: Number.isFinite(total) ? total : 0 }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * One page of the complete library, ordered on the server so pages never
 * overlap or skip (client-side re-sorting would break that guarantee).
 *
 * @returns {Promise<{ songs: object[], total: number, offset: number }>}
 */
