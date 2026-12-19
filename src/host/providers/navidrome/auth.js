/**
 * Subsonic 认证与请求：salt/token、endpoint、有界 JSON 请求与 ping。
 */

import { createHash, randomBytes } from 'node:crypto'

export const TIMEOUT_MS = 10_000
export const API_VERSION = '1.16.1'
export const CLIENT_NAME = 'dsh-music-panel'

/** Bound every response so a hostile/looping server cannot exhaust memory. */
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024
/** The native login response is tiny; keep it bounded as well. */
export const MAX_AUTH_BYTES = 256 * 1024

/** A salted auth pair. `salt` is hex; `token` is md5(password + salt) in hex. */
export function makeToken(password, salt) {
  const useSalt = typeof salt === 'string' && salt !== '' ? salt : randomBytes(8).toString('hex')
  const token = createHash('md5').update(String(password) + useSalt, 'utf8').digest('hex')
  return { salt: useSalt, token }
}

/** Round-trip a credentials payload into the stored {salt, token} shape. */
export function credentialsFromPassword(password) {
  return makeToken(String(password ?? ''), '')
}

/** Normalize a user-supplied server URL: trim, strip a trailing slash, reject non-http(s). */
export function normalizeServer(raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (text === '') return ''
  let url
  try {
    url = new URL(text)
  } catch {
    return ''
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
  // Navidrome lives under a sub-path when reverse-proxied; keep any path prefix.
  const pathname = url.pathname.replace(/\/+$/, '')
  return url.origin + pathname
}

/** Build one authenticated Subsonic query string. */
export function authQuery(config, extra = {}) {
  const params = new URLSearchParams({
    u: String(config.username ?? ''),
    t: String(config.token ?? ''),
    s: String(config.salt ?? ''),
    v: API_VERSION,
    c: CLIENT_NAME,
    f: 'json',
    ...extra,
  })
  return params.toString()
}

export function endpoint(config, view, extra) {
  const server = normalizeServer(config.server)
  if (server === '') throw new Error('Navidrome 服务器地址无效')
  return server + '/rest/' + view + '?' + authQuery(config, extra)
}

export async function requestJson(config, view, extra) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(endpoint(config, view, extra), {
      headers: { 'User-Agent': CLIENT_NAME },
      signal: controller.signal,
    })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const declared = Number(res.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) throw new Error('响应过大')
    const text = await res.text()
    if (text.length > MAX_RESPONSE_BYTES) throw new Error('响应过大')
    const data = JSON.parse(text)
    const body = data && data['subsonic-response']
    if (!body) throw new Error('响应格式不符（缺少 subsonic-response）')
    if (body.status === 'failed') {
      const err = body.error || {}
      throw new Error('Subsonic 错误 ' + String(err.code ?? '') + '：' + String(err.message ?? 'unknown'))
    }
    return body
  } finally {
    clearTimeout(timer)
  }
}

/** Verify the server answers and the credentials are accepted. */
export async function ping(config) {
  const body = await requestJson(config, 'ping.view', {})
  return {
    serverVersion: String(body.serverVersion ?? ''),
    type: String(body.type ?? ''),
    openSubsonic: body.openSubsonic === true,
  }
}

