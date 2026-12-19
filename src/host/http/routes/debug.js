/**
 * 客户端诊断上报，以及诊断日志的读口。
 *
 * 上报仍然在内存里留最近 40 条（老的通道，面板和测试用它），同时把每一条写进诊断日志：
 * 客户端自己才知道的现场（歌词升级、解码失败、audio 报错）Host 记不到。
 *
 * `/debug/logs` 与 agent 工具 `music_diagnostics` 是同一个读口（services/diagnostics/report.js），
 * 面板将来要显示日志时直接走这里，不必再实现一套。
 */
import { fail, readJson, sendJson } from '../http.js'

function ok(res, ...args) { sendJson(res, ...args); return true }
function err(res, ...args) { fail(res, ...args); return true }

/** 内存里留这么多条上报。 */
const REPORT_LIMIT = 40

/** `params` 是 URLSearchParams（真实路由）或者普通对象（测试）：两种都读得到。 */
function paramOf(params, name) {
  if (params === null || params === undefined) return undefined
  if (typeof params.get === 'function') return params.get(name) ?? undefined
  return params[name]
}

function numberOf(value, fallback) {
  const raw = Array.isArray(value) ? value[0] : value
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

/** 行首 `[模块名]` 就是 scope（上游约定），客户端没给 scope 时从文本里读。 */
function scopeOf(text) {
  const match = /^\[([^\]\s]{1,40})\]/.exec(String(text ?? ''))
  return match === null ? 'Music:Client' : match[1]
}

function textOf(value, fallback = '') {
  const raw = Array.isArray(value) ? value[0] : value
  return typeof raw === 'string' && raw !== '' ? raw : fallback
}

export async function handleDebugRoutes(ctx, req, res, route) {
  const { debugReports, diag, diagnostics } = ctx
  const { pathname, method, params } = route

  if (pathname === '/debug/report' && method === 'POST') {
    let body
    try {
      body = await readJson(req)
    } catch {
      return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
    }
    debugReports.push({ at: Date.now(), report: body })
    while (debugReports.length > REPORT_LIMIT) debugReports.shift()
    // 客户端报上来的现场进同一份日志：agent 不用分两个地方查。
    // 例外是 `tick`——歌词舞台每约 2 秒一次的心跳。它在内存里留 40 条给面板看就够了，
    // 写进文件是一天几万行，正是上游提醒过的那种「日志把要查的东西埋掉」。
    const kind = body !== null && typeof body === 'object' ? String(body.kind ?? '') : ''
    if (kind !== 'tick') diag?.child?.('Music:Client')?.event('report', body !== null && typeof body === 'object' ? body : { value: body })
    return ok(res, 200, { ok: true })
  }

  if (pathname === '/debug/report' && method === 'GET') {
    return ok(res, 200, { ok: true, reports: debugReports })
  }

  // 用户动作只留在 Host 内存里，失败行要用时才随行带出去。
  if (pathname === '/debug/actions' && method === 'POST') {
    let body
    try {
      body = await readJson(req)
    } catch {
      return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
    }
    const actions = Array.isArray(body?.actions) ? body.actions.slice(0, 200) : []
    const kept = diag?.recordActions?.(actions) ?? 0
    return ok(res, 200, { ok: true, kept })
  }

  if (pathname === '/debug/logs' && method === 'POST') {
    let body
    try {
      body = await readJson(req)
    } catch {
      return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
    }
    const lines = Array.isArray(body?.lines) ? body.lines.slice(0, 500) : []
    let written = 0
    for (const line of lines) {
      if (line === null || typeof line !== 'object') continue
      const msg = String(line.msg ?? '')
      if (msg === '') continue
      const at = Date.parse(String(line.t ?? ''))
      const scope = typeof line.scope === 'string' && line.scope !== '' ? line.scope : scopeOf(msg)
      const okWrite = diag?.record?.(String(line.level ?? 'info'), scope, msg, line.data, Number.isNaN(at) ? undefined : at)
      if (okWrite === true) written += 1
    }
    return ok(res, 200, { ok: true, written })
  }

  if (pathname === '/debug/logs' && method === 'GET') {
    if (diagnostics === undefined || diagnostics === null) return err(res, 503, 'NO_DIAGNOSTICS', '诊断日志没有接线')
    // 先把本进程攒着的行刷出去：刚发生的问题不该等下一秒才读得到。
    diag?.flush?.()
    const report = diagnostics.report({
      sinceMinutes: numberOf(paramOf(params, 'sinceMinutes') ?? paramOf(params, 'since'), 60),
      level: textOf(paramOf(params, 'level'), 'all'),
      scope: textOf(paramOf(params, 'scope'), ''),
      query: textOf(paramOf(params, 'q'), ''),
      limit: numberOf(paramOf(params, 'limit'), 30),
      lines: textOf(paramOf(params, 'lines'), '1') !== '0',
    })
    return ok(res, 200, { ok: true, text: report.text, meta: report.meta })
  }

  return false
}
