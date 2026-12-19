/**
 * 音频焦点：Folia 的 Windows 麦克风暂停 + 给 TTS/语音插件用的 ducking 接口。
 *
 * 三条路由的校验与错误码相互独立；麦克风暂停与 ducking 是同一件事的两面。
 */
import { fail, readJson, sendJson } from '../http.js'

function ok(res, ...args) { sendJson(res, ...args); return true }
function err(res, ...args) { fail(res, ...args); return true }

export async function handleAudioFocusRoutes(ctx, req, res, route) {
  const { audioFocus } = ctx
  const { pathname, method } = route
  if (pathname === '/audio-focus/status' && method === 'GET') {
    if (audioFocus === undefined || audioFocus === null) {
      return fail(res, 503, 'AUDIO_FOCUS_UNAVAILABLE', '音频焦点服务不可用')
    }
    return sendJson(res, 200, { ok: true, ...audioFocus.status() })
  }
  if (pathname === '/audio-focus/config' && method === 'POST') {
    if (audioFocus === undefined || audioFocus === null) {
      return fail(res, 503, 'AUDIO_FOCUS_UNAVAILABLE', '音频焦点服务不可用')
    }
    let body
    try {
      body = await readJson(req)
    } catch {
      return fail(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
    }
    if (body?.voiceInputPause !== undefined && typeof body.voiceInputPause !== 'boolean') {
      return fail(res, 400, 'BAD_REQUEST', 'voiceInputPause 必须是布尔值')
    }
    if (body?.duckLevel !== undefined && !Number.isFinite(Number(body.duckLevel))) {
      return fail(res, 400, 'BAD_REQUEST', 'duckLevel 必须是数字')
    }
    if (body?.duckFadeMs !== undefined && !Number.isFinite(Number(body.duckFadeMs))) {
      return fail(res, 400, 'BAD_REQUEST', 'duckFadeMs 必须是数字')
    }
    return sendJson(res, 200, {
      ok: true,
      ...audioFocus.configure({
        voiceInputPause: body?.voiceInputPause,
        duckLevel: body?.duckLevel,
        duckFadeMs: body?.duckFadeMs,
      }),
    })
  }
  if (pathname === '/audio-focus/duck' && method === 'POST') {
    if (audioFocus === undefined || audioFocus === null) {
      return fail(res, 503, 'AUDIO_FOCUS_UNAVAILABLE', '音频焦点服务不可用')
    }
    let body
    try {
      body = await readJson(req)
    } catch {
      return fail(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
    }
    const reason = String(body?.reason ?? '').trim()
    if (reason === '') return fail(res, 400, 'BAD_REQUEST', '缺少 reason')
    if (typeof body?.active !== 'boolean') {
      return fail(res, 400, 'BAD_REQUEST', 'active 必须是布尔值')
    }
    const next = body.active
      ? audioFocus.beginDuck({
          reason,
          level: body.level,
          fadeMs: body.fadeMs,
          ttlMs: body.ttlMs,
        })
      : audioFocus.endDuck(reason)
    return sendJson(res, 200, { ok: true, ...next })
  }
  return false
}
