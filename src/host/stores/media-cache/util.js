/**
 * 媒体缓存的小工具：id/扩展名/类型归一与 ReplayGain 解析。
 */

export const VERSION = 2
export const META_VERSION = 1
/** A file below this is an error page, not audio (Folia's `MIN_CACHEABLE_AUDIO_BYTES`). */
export const MIN_CACHEABLE_AUDIO_BYTES = 16 * 1024

export const EXT_BY_TYPE = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
}
export const KNOWN_EXTS = ['mp3', 'flac', 'ogg', 'opus', 'm4a', 'aac', 'wav', 'audio']

export function safeId(value) {
  return String(value ?? '').replace(/[^a-zA-Z0-9_-]/g, '')
}

export function extOf(contentType) {
  const type = String(contentType || '').split(';')[0].trim().toLowerCase()
  return EXT_BY_TYPE[type] || 'audio'
}

export function typeOfExt(ext) {
  for (const [type, value] of Object.entries(EXT_BY_TYPE)) {
    if (value === ext) return type
  }
  return 'audio/mpeg'
}

export function finite(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : fallback
}

/** Only the four numeric ReplayGain fields are persisted. */
export function replayGainOf(value) {
  if (value === null || typeof value !== 'object') return null
  const out = {}
  for (const key of ['trackGain', 'albumGain', 'trackPeak', 'albumPeak']) {
    const number = Number(value[key])
    if (Number.isFinite(number)) out[key] = number
  }
  return Object.keys(out).length > 0 ? out : null
}

/** @param {{ dir: string }} options */
