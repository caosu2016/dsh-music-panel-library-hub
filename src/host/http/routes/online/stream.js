/**
 * 在线取流工具：UA/Referer、MIME 嗅探、上游响应转发、ReplayGain 头、质量阶梯与歌曲键。
 */

export const ONLINE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

export const ONLINE_REFERERS = {
  netease: 'https://music.163.com/',
  qq: 'https://y.qq.com/',
  kugou: 'https://www.kugou.com/',
  kugouLite: 'https://www.kugou.com/',
  bodian: 'https://www.kuwo.cn/',
  qishui: 'https://music.douyin.com/',
}

/** A CDN often answers octet-stream; MSE and <audio> both need a real audio type. */
export function onlineAudioMime(upstreamType, streamUrl, quality) {
  const type = String(upstreamType || '').split(';')[0].trim().toLowerCase()
  if (type.startsWith('audio/')) return type
  let path = ''
  try { path = new URL(streamUrl).pathname.toLowerCase() } catch (error) {}
  if (path.endsWith('.flac')) return 'audio/flac'
  if (path.endsWith('.m4a') || path.endsWith('.mp4')) return 'audio/mp4'
  if (path.endsWith('.ogg') || path.endsWith('.opus')) return 'audio/ogg'
  if (path.endsWith('.wav')) return 'audio/wav'
  if (path.endsWith('.mp3')) return 'audio/mpeg'
  if (quality === 'lossless' || quality === 'hires') return 'audio/flac'
  return 'audio/mpeg'
}

/**
 * Issue #28: NetEase's CDN labels a real FLAC file as `audio/mpeg`. The browser trusts the
 * label, tries to demux MP3, and reports a decode failure. Sniff the container from the first
 * bytes instead of believing the header; return null when the bytes say nothing.
 */
export function sniffAudioMime(chunk) {
  if (chunk === null || chunk === undefined || chunk.length < 4) return null
  const tag = chunk.subarray(0, 4).toString('latin1')
  if (tag === 'fLaC') return 'audio/flac'
  if (tag === 'OggS') return 'audio/ogg'
  if (tag === 'RIFF') return 'audio/wav'
  if (tag === 'ID3') return 'audio/mpeg'
  if (chunk.length >= 8 && chunk.subarray(4, 8).toString('latin1') === 'ftyp') return 'audio/mp4'
  // MPEG audio frame sync: 11 set bits at the start of an MP3 frame.
  if (chunk[0] === 0xff && (chunk[1] & 0xe0) === 0xe0) return 'audio/mpeg'
  return null
}

/**
 * The same sniff for a copy in Folia's media cache: its stored mime came from the CDN, and a
 * NetEase lossless copy carries the same wrong audio/mpeg label. Read the file's first bytes.
 */
export async function sniffFileAudioMime(file) {
  if (typeof file !== 'string' || file === '') return null
  let handle = null
  try {
    handle = await open(file, 'r')
    const header = Buffer.alloc(16)
    const read = await handle.read(header, 0, header.length, 0)
    return sniffAudioMime(header.subarray(0, read.bytesRead))
  } catch (error) {
    return null
  } finally {
    if (handle !== null) await handle.close().catch(() => {})
  }
}

/** Read only the first chunk so the container can be sniffed before headers go out. */
export async function peekFirstChunk(body) {
  if (body === null || typeof body.getReader !== 'function') return null
  const reader = body.getReader()
  try {
    const first = await reader.read()
    if (first.done) {
      try { reader.releaseLock() } catch (error) {}
      return null
    }
    return { first: Buffer.from(first.value), reader }
  } catch (error) {
    try { reader.releaseLock() } catch (releaseError) {}
    return null
  }
}

/**
 * Write the peeked first chunk (if any) and the rest of the upstream body. With no peek, the
 * original stream is iterated as before.
 */
export async function writeUpstreamBody(res, upstream, firstChunk, reader, onStop) {
  // A Buffer is a Uint8Array, but writing one through a plain Node response is fine while a
  // fake/test sink stringifies it differently. Hand over a plain view either way.
  const writeChunk = (chunk) => res.write(Buffer.isBuffer(chunk)
    ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
    : chunk)
  // `res.write` returning false is the consumer's backpressure signal (the browser's
  // media buffer is full). A podcast file is tens of megabytes, so ignoring it lets the
  // upstream download run far ahead into the Node response queue. The socket then holds
  // most of the file and playback can sit silent until the queue drains. Stop reading
  // upstream until the response drains.
  const awaitDrain = () => new Promise((resolve) => {
    if (typeof res.once !== 'function') { resolve(); return }
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      res.removeListener('drain', done)
      res.removeListener('close', done)
      res.removeListener('error', done)
      resolve()
    }
    res.once('drain', done)
    res.once('close', done)
    res.once('error', done)
  })
  const write = async (chunk) => {
    if (writeChunk(chunk) === false) await awaitDrain()
  }
  if (firstChunk !== null && firstChunk.length > 0) {
    if (res.writableEnded || res.destroyed) {
      if (reader !== null) reader.cancel().catch(() => {})
      return
    }
    await write(firstChunk)
  }
  if (reader !== null) {
    while (true) {
      const next = await reader.read()
      if (next.done) return
      if (res.writableEnded || res.destroyed) {
        if (typeof onStop === 'function') onStop()
        reader.cancel().catch(() => {})
        return
      }
      await write(next.value)
    }
  }
  if (upstream.body === null) return
  for await (const chunk of upstream.body) {
    if (res.writableEnded || res.destroyed) {
      if (typeof onStop === 'function') onStop()
      break
    }
    await write(chunk)
  }
}

/**
 * The whole resource's length as the CDN declared it: Content-Range's total wins over a
 * partial Content-Length. Used for the `x-music-total-bytes` answer header below.
 */
export function onlineTotalBytes(headers) {
  if (headers === null || headers === undefined || typeof headers.get !== 'function') return null
  const range = headers.get('content-range')
  if (typeof range === 'string' && range !== '') {
    const slash = range.lastIndexOf('/')
    const total = Number(range.slice(slash + 1))
    if (Number.isFinite(total) && total > 0) return total
  }
  const length = Number(headers.get('content-length'))
  return Number.isFinite(length) && length > 0 ? length : null
}

export function replayGainHeaders(gain) {
  const headers = {}
  if (gain === null || typeof gain !== 'object') return headers
  for (const [field, name] of [
    ['trackGain', 'x-music-track-gain'],
    ['albumGain', 'x-music-album-gain'],
    ['trackPeak', 'x-music-track-peak'],
    ['albumPeak', 'x-music-album-peak'],
  ]) {
    if (typeof gain[field] === 'number' && Number.isFinite(gain[field])) {
      headers[name] = String(gain[field])
    }
  }
  return headers
}

export function onlineReferer(provider) {
  return ONLINE_REFERERS[provider] || 'https://www.kugou.com/'
}

/** Folia's quality ladder, lowest first; only used when a resolved URL is dead. */
export const ONLINE_QUALITY_LADDER = ['standard', 'high', 'lossless', 'hires']

export function rangeStartOf(value) {
  const match = /^bytes=(\d+)-(\d*)$/.exec(String(value || '').trim())
  return match === null ? null : Number.parseInt(match[1], 10)
}

export function nextLowerOnlineQuality(quality) {
  const index = ONLINE_QUALITY_LADDER.indexOf(quality)
  return index > 0 ? ONLINE_QUALITY_LADDER[index - 1] : null
}

/**
 * A CDN answer that is about this request, not this song: a node rejecting the client it was
 * asked from (403), an object the node no longer has, throttling, or a node that is down. Worth
 * one more signed address before the listener is told the track is unavailable.
 */
export function retriableCdnStatus(status) {
  const code = Number(status) || 0
  return code === 403 || code === 404 || code === 408 || code === 429 || code >= 500
}

/**
 * What a refused CDN answer means, in one line.
 *
 * Before this, only the status reached the client, and a status is not a reason: the client fed
 * the answer to its media element and Chromium reported the kernel's
 * `PipelineStatus::DEMUXER_ERROR_COULD_NOT_OPEN` instead (issue #26).
 */
export function cdnFailureMessage(status) {
  const code = Number(status) || 0
  if (code === 403) return '音乐平台 CDN 节点拒绝了取流请求（HTTP 403）'
  if (code === 404 || code === 410) return '音乐平台 CDN 上已没有这个文件（HTTP ' + code + '）'
  if (code === 429) return '音乐平台 CDN 正在限流，请稍后再试（HTTP 429）'
  if (code >= 500) return '音乐平台 CDN 暂时不可用（HTTP ' + code + '）'
  return '音乐平台 CDN 返回 HTTP ' + code
}

/** Client tracks carry onlineId; accept both wire shapes. */
export function onlineSongId(song) {
  if (song === null || typeof song !== 'object') return ''
  return String(song.id || song.onlineId || '')
}

/** The lyric record key for an online song (the same store local files use). */
export function onlineLyricKey(provider, id) {
  return `online:${String(provider ?? '')}:${String(id ?? '')}`
}
