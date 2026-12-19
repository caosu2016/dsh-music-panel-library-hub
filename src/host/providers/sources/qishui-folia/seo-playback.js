/**
 * 汽水播放的回退通道。
 *
 * 2026 年起车机 `/media/mget/` 需要字节系签名头（X-Helios / X-Medusa），无签名时
 * 返回的 track_entity 不再带 player_info，qishui-music-api 因此抛
 * "Qishui returned no player information"。字节保留了一个免签名的 H5 SEO 接口，
 * 它返回同样的 track_player（明文 m4a 地址；VIP 歌是 30 秒试听）。
 * 这里只做解析与取址，不碰账号凭据；解析失败时调用方继续抛原始错误。
 */

const SEO_ENDPOINT = 'https://beta-luna.douyin.com/luna/h5/seo_track'
const MEDIA_HOST_SUFFIXES = ['douyinvod.com', 'douyinpic.com', 'douyin.com', 'zjcdn.com', 'byteimg.com']

function mediaUrlAllowed(raw) {
  try {
    const parsed = new URL(String(raw || ''))
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    const host = parsed.hostname.toLowerCase()
    return MEDIA_HOST_SUFFIXES.some(function (suffix) { return host === suffix || host.endsWith('.' + suffix) })
  } catch (error) {
    return false
  }
}

function trackPlayerOf(body) {
  return body && typeof body === 'object' ? body.track_player || null : null
}

/** SEO 响应 → 播放源；没有可用明文地址时返回 null。 */
export function parseQishuiSeoPlayback(body, requestedQuality = 'high', now = Date.now()) {
  const player = trackPlayerOf(body)
  if (player === null) return null
  let model = player.video_model
  if (typeof model === 'string') {
    try { model = JSON.parse(model) } catch (error) { return null }
  }
  const list = model && Array.isArray(model.video_list) ? model.video_list : []
  const candidates = []
  for (const item of list) {
    if (item === null || typeof item !== 'object') continue
    const url = typeof item.main_url === 'string' ? item.main_url : ''
    if (url === '' || !mediaUrlAllowed(url)) continue
    const crypt = item.encrypt_info || {}
    if (crypt.encrypt || crypt.spade_a || item.PlayAuth || Number(item.Encrypt || 0) > 0) continue
    const sourceQuality = item.video_meta && item.video_meta.quality
    const quality = sourceQuality === 'medium' ? 'standard' : 'high'
    candidates.push({ url: url, quality: quality, bitrate: Number(item.video_meta && item.video_meta.bitrate) || 0 })
  }
  if (candidates.length === 0) return null
  const wanted = requestedQuality === 'standard' ? 'standard' : 'high'
  const tier = candidates.filter(function (candidate) { return candidate.quality === wanted })
  const pool = tier.length > 0 ? tier : candidates
  pool.sort(function (a, b) { return b.bitrate - a.bitrate })
  const best = pool[0]
  const track = body.seo_track && body.seo_track.track ? body.seo_track.track : null
  const audition = track && track.audition_info ? track.audition_info : null
  const auditionMs = audition ? Number(audition.duration_ms) || 0 : 0
  const preview = auditionMs > 0
  const clipStartMs = audition ? Number(audition.start_ms) || 0 : 0
  const expireAtSec = Number(player.expire_at) || 0
  const expiresAt = expireAtSec > 0 ? expireAtSec * 1000 : 0
  return {
    url: best.url,
    quality: best.quality,
    fetchedAt: now,
    ...(expiresAt > now ? { expiresAt: expiresAt } : {}),
    ...(preview ? { preview: true } : {}),
    ...(preview && clipStartMs > 0 ? { clipStartMs: clipStartMs } : {}),
  }
}

/** 读 H5 SEO 接口并解析；任何失败都交给调用方回退到原始错误。 */
export async function fetchQishuiSeoPlayback(songId, requestedQuality, options = {}) {
  const id = String(songId || '')
  if (!/^\d{1,30}$/.test(id)) return null
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : fetch
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 10000
  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timer = controller === null ? null : setTimeout(function () { controller.abort() }, timeoutMs)
  try {
    const response = await fetchImpl(
      SEO_ENDPOINT + '?track_id=' + encodeURIComponent(id) + '&device_platform=web',
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
          Referer: 'https://music.douyin.com/',
        },
        ...(controller === null ? {} : { signal: controller.signal }),
      },
    )
    if (!response || response.ok !== true) return null
    return parseQishuiSeoPlayback(await response.json(), requestedQuality)
  } catch (error) {
    return null
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}
