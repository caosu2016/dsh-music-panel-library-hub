/**
 * 封面抓取：把远端图片下载成写标签要的 { buffer, mime }。
 *
 * 写标签与网络抓取是两件事：前者是纯文件操作，后者要做 SSRF 判断与超时控制。
 * tags.js 因此不 import http 层，封面的地址检查只在这里发生。
 */
import { assertPublicHttpUrl } from '../../http/url-safety.js'

/** 远端封面的大小与时间上限。 */
export const MAX_COVER_BYTES = 8 * 1024 * 1024
export const COVER_TIMEOUT_MS = 10_000

export function invalidCover(message) {
  return Object.assign(new Error(message), { code: 'INVALID_COVER' })
}

/**
 * 字面上的内网地址。真正的 SSRF 判断在 assertPublicHttpUrl（会查解析结果），
 * 这里只是给「localhost / 私有网段」一个立刻可读的错误文案。
 */
function isPrivateHost(hostname) {
  const host = hostname.toLowerCase()
  if (host === 'localhost' || host === '::1' || host.endsWith('.local')) return true
  if (/^127\./.test(host)) return true
  if (/^10\./.test(host)) return true
  if (/^192\.168\./.test(host)) return true
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true
  return false
}

/**
 * 下载一张封面。只接受 http(s)、公网地址、image/*，并且有大小与超时上限。
 *
 * @param {string} url
 * @returns {Promise<{buffer: Buffer, mime: string}>}
 */
export async function downloadCover(url) {
  let parsed
  try {
    parsed = new URL(String(url))
  } catch {
    throw invalidCover('封面地址不合法')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw invalidCover('封面地址必须是 http/https')
  }
  await assertPublicHttpUrl(parsed)
  if (isPrivateHost(parsed.hostname)) throw invalidCover('不允许内网封面地址')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), COVER_TIMEOUT_MS)
  try {
    const res = await fetch(parsed, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'dsh-music-panel/0.3.23' },
    })
    if (!res.ok) throw new Error(`封面下载失败：HTTP ${res.status}`)
    const type = String(res.headers.get('content-type') || '')
    if (!type.startsWith('image/')) throw new Error('封面不是图片')
    const buffer = Buffer.from(await res.arrayBuffer())
    if (buffer.length === 0) throw new Error('封面为空')
    if (buffer.length > MAX_COVER_BYTES) throw new Error('封面超过 8MB')
    return { buffer, mime: type.split(';')[0].trim() }
  } finally {
    clearTimeout(timer)
  }
}