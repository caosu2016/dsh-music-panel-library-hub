/**
 * 一首歌在一个音质档上的 CDN 地址缓存（几分钟）。
 *
 * 媒体元素每次拖动都会重新请求字节范围；每请求一次都去问平台，Chromium 会看到一个
 * 「换了地址的资源」，可能就不认 Range 了。Folia 的元素始终对着同一个稳定 CDN 地址，
 * 这里也是同样的做法。
 *
 * 读写走方法而不是裸 Map：过期与「空地址不缓存」的判断只有一处。
 */

/** @param {{ttlMs?: number, now?: () => number}} [options] */
export function createStreamUrlCache(options = {}) {
  const ttlMs = Number(options.ttlMs) > 0 ? Number(options.ttlMs) : 4 * 60 * 1000
  const now = typeof options.now === 'function' ? options.now : Date.now
  const entries = new Map()

  function key(provider, id, quality) {
    return provider + ':' + id + ':' + quality
  }

  /** 还在有效期、且地址非空的才返回；过期的顺手删掉。 */
  function get(provider, id, quality) {
    const stamp = key(provider, id, quality)
    const entry = entries.get(stamp)
    if (entry === undefined) return null
    if (now() - entry.at >= ttlMs || entry.stream.url === '') {
      entries.delete(stamp)
      return null
    }
    return entry.stream
  }

  /** 地址为空的不记：否则一次失败会把后面 4 分钟都钉在空地址上。 */
  function remember(provider, id, quality, stream) {
    if (stream === null || typeof stream !== 'object' || typeof stream.url !== 'string' || stream.url === '') return
    entries.set(key(provider, id, quality), { stream, at: now() })
  }

  function drop(provider, id, quality) {
    entries.delete(key(provider, id, quality))
  }

  function size() {
    return entries.size
  }

  return { key, get, remember, drop, size }
}
