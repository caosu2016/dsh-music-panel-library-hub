/**
 * Ducking 注册表：别的插件经 /music/audio-focus/duck 让播放器自动压低音量。
 *
 * 这不是 Folia 的功能，是本插件为了
 * 让 TTS / 语音插件在不拥有播放器的情况下也能降音量而加的。每个 reason 带 TTL，
 * 调用方崩了也不会把播放器永久压住。
 */

const DEFAULT_DUCK_LEVEL = 0.3
const DEFAULT_DUCK_FADE_MS = 300
const DEFAULT_DUCK_TTL_MS = 60000
const MAX_DUCK_TTL_MS = 300000

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function normalizeReason(value) {
  const reason = String(value ?? '').trim().toLowerCase()
  if (!/^[a-z0-9:_-]{1,64}$/.test(reason)) return ''
  return reason
}

/**
 * @param {{now?: () => number}} [options]
 */
export function createDuckingRegistry(options = {}) {
  const now = typeof options.now === 'function' ? options.now : Date.now
  // Defaults for ducks whose caller does not pass a level/fade (the browser half mirrors
  // the two settings here so a cross-process caller gets the listener's levels).
  let duckLevel = DEFAULT_DUCK_LEVEL
  let duckFadeMs = DEFAULT_DUCK_FADE_MS
  const ducks = new Map()

  function pruneDucks(at) {
    for (const [reason, entry] of ducks) {
      if (entry.expiresAt > 0 && entry.expiresAt <= at) ducks.delete(reason)
    }
  }

  /** The strongest (lowest level) live duck, after dropping the expired ones. */
  function state(at) {
    pruneDucks(at)
    if (ducks.size === 0) return { active: false, level: 1, fadeMs: 0, reasons: [] }
    let best = null
    for (const [reason, entry] of ducks) {
      if (best === null || entry.level < best.level) best = { reason, ...entry }
    }
    return {
      active: true,
      level: best.level,
      fadeMs: best.fadeMs,
      reasons: [...ducks.keys()],
    }
  }

  /** Only the two listener preferences; anything else is ignored. */
  function configure(input) {
    if (input === null || typeof input !== 'object') return
    if (Number.isFinite(Number(input.duckLevel))) duckLevel = clamp(Number(input.duckLevel), 0, 1)
    if (Number.isFinite(Number(input.duckFadeMs))) duckFadeMs = clamp(Math.round(Number(input.duckFadeMs)), 0, 5000)
  }

  function begin(input = {}) {
    const reason = normalizeReason(input.reason)
    if (reason === '') return
    const level = Number.isFinite(Number(input.level)) ? clamp(Number(input.level), 0, 1) : duckLevel
    const fadeMs = Number.isFinite(Number(input.fadeMs))
      ? clamp(Math.round(Number(input.fadeMs)), 0, 5000)
      : duckFadeMs
    const ttl = Number.isFinite(Number(input.ttlMs))
      ? clamp(Math.round(Number(input.ttlMs)), 0, MAX_DUCK_TTL_MS)
      : DEFAULT_DUCK_TTL_MS
    ducks.set(reason, { level, fadeMs, expiresAt: ttl > 0 ? now() + ttl : 0 })
  }

  function end(reason) {
    const key = normalizeReason(reason)
    if (key !== '') ducks.delete(key)
  }

  function clear() {
    ducks.clear()
  }

  return { state, configure, begin, end, clear }
}
