/**
 * 诊断日志的门面：一行一条 JSONL，写盘、内存里留最近若干条、凭据打码。
 *
 * 行格式与上游的阅读习惯对齐（`docs/client-logging.md`）：scope 就是行首那个 `[模块名]`，
 * 一个词、无空格；记决定不记经过；成功也记——只在失败时打印的子系统，沉默既代表没事
 * 也代表从没跑过。
 *
 * 这里所有出口都保证「不抛」：日志写失败只是少一行日志，绝不能变成调用方的异常。
 *
 * @module dsh-music-panel/diagnostics/logger
 */
import { createLogWriter } from './log-writer.js'
import { redactCredentials } from './redact.js'
import { errorFields } from './error-text.js'

/** 内存里留最近这么多条，供 tail 与「刚发生的事」即时查看（文件还没落盘也能读）。 */
export const RECENT_LIMIT = 200
/** 内存里留最近这么多条用户动作（不落盘，只跟着失败行走）。 */
export const ACTION_LIMIT = 50
/** 一条失败行里带几条动作：事故前最后几步。 */
export const ACTION_TRAIL = 5
const LEVELS = new Set(['debug', 'info', 'warn', 'error'])

function redactDeep(value, depth = 0, seen = new WeakSet()) {
  if (depth > 6) return '[deep]'
  if (typeof value === 'string') return redactCredentials(value)
  if (typeof value === 'bigint') return String(value)
  if (typeof value === 'function' || typeof value === 'symbol') return undefined
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Error) return redactDeep(errorFields(value), depth + 1, seen)
  if (seen.has(value)) return '[circular]'
  seen.add(value)
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redactDeep(item, depth + 1, seen))
  const out = {}
  for (const [key, item] of Object.entries(value).slice(0, 40)) {
    const next = redactDeep(item, depth + 1, seen)
    if (next !== undefined) out[key] = next
  }
  return out
}

/** 把 error 与附加字段并成一个 data 对象。 */
function withError(error, data) {
  const fields = errorFields(error)
  if (data !== null && typeof data === 'object' && !Array.isArray(data)) return { ...data, error: fields }
  if (data === undefined) return { error: fields }
  return { detail: redactDeep(data), error: fields }
}

/**
 * @param {{ dir: string, folder?: string, enabled?: boolean, now?: () => number,
 *   recentLimit?: number, writer?: ReturnType<typeof createLogWriter> }} options
 */
export function createDiagnosticsLog({
  dir,
  folder = 'logs/music',
  enabled = true,
  now = Date.now,
  recentLimit = RECENT_LIMIT,
  writer = null,
} = {}) {
  if (typeof dir !== 'string' || dir === '') throw new TypeError('diagnostics log needs a data directory')
  let isEnabled = enabled !== false
  let writerImpl = writer
  const recent = []
  // 用户动作只留在内存：记操作流水会让文件变大，而排查要的是「出事前那几步」。
  const actions = []

  const ensureWriter = () => {
    if (writerImpl === null) writerImpl = createLogWriter({ root: dir, folder, extension: '.jsonl', mode: 'append', now })
    return writerImpl
  }

  /**
   * 失败行附上最近几条用户动作：没有它，「点了没反应」只剩一个错，
   * 有了它才知道出事前用户点了播放、切了歌、拖了进度中的哪一下。info 行不附，免得文件变大。
   */
  function withRecentActions(level, data) {
    if (actions.length === 0) return data
    if (level !== 'error' && level !== 'warn') return data
    const trail = actions.slice(-ACTION_TRAIL)
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      return data === undefined ? { recentActions: trail } : { detail: data, recentActions: trail }
    }
    return { ...data, recentActions: trail }
  }

  /** 记一行；返回是否真的记下了（关掉开关或写盘失败都是 false）。 */
  function record(level, scope, message, data, at) {
    if (!isEnabled) return false
    let entry
    try {
      // `at` 是 client 侧发生的时间：跨进程看同一个问题时按真实先后排序，不是按谁先送到 Host。
      entry = {
        t: new Date(Number.isFinite(at) ? at : now()).toISOString(),
        level: LEVELS.has(level) ? level : 'info',
        scope: typeof scope === 'string' && scope !== '' ? scope : 'Music',
        msg: redactCredentials(String(message ?? '')),
      }
      const payload = withRecentActions(entry.level, data)
      if (payload !== undefined) entry.data = redactDeep(payload)
    } catch {
      return false
    }
    // 最后再整行过一遍打码：字段拆开打码时看不到跨字段的写法（`"Cookie":"名字=值"` 要拼起来才认得出）。
    try { ensureWriter().write(redactCredentials(JSON.stringify(entry)) + '\n') } catch { /* 写盘器自己的问题，不往回抛 */ }
    recent.push(entry)
    if (recent.length > recentLimit) recent.splice(0, recent.length - recentLimit)
    return true
  }

  /** 一个模块的日志出口：`const log = diag.child('Music:Online')`。 */
  function child(scope) {
    return {
      scope,
      debug: (message, data) => record('debug', scope, message, data),
      info: (message, data) => record('info', scope, message, data),
      warn: (message, data) => record('warn', scope, message, data),
      error: (message, error, data) => record('error', scope, message, withError(error, data)),
      /** 一次「决定」：选了谁、为什么。 */
      event: (name, fields) => record('info', scope, name, fields),
    }
  }

  return {
    dir,
    folder,
    get enabled() { return isEnabled },
    setEnabled(next) {
      const value = next !== false
      if (value === isEnabled) return
      isEnabled = value
      if (!value) {
        // 关掉之后不该还留着刚说不要的那些行。
        recent.length = 0
        actions.length = 0
        try { writerImpl?.flush() } catch { /* 已经是关掉的状态 */ }
      } else {
        try { ensureWriter() } catch { /* 下次写的时候再试 */ }
      }
    },
    record,
    /** 收下客户端推来的用户动作（只留最近 ACTION_LIMIT 条，不落盘）。 */
    recordActions(list) {
      if (!Array.isArray(list)) return actions.length
      for (const item of list) {
        if (item === null || typeof item !== 'object') continue
        const name = typeof item.name === 'string' ? item.name.slice(0, 60) : ''
        if (name === '') continue
        const at = Number(item.at ?? item.t)
        actions.push({
          ...(Number.isFinite(at) ? { t: new Date(at).toISOString() } : {}),
          name,
          ...(item.detail !== undefined ? { detail: item.detail } : {}),
        })
      }
      if (actions.length > ACTION_LIMIT) actions.splice(0, actions.length - ACTION_LIMIT)
      return actions.length
    },
    child,
    /** 内存里最近的行，最新的在后面。 */
    recent(count = recentLimit) {
      const size = Number.isFinite(count) && count > 0 ? Math.trunc(count) : recentLimit
      return recent.slice(Math.max(0, recent.length - size))
    },
    flush() { try { writerImpl?.flush() } catch { /* 无盘可写 */ } },
    close() { try { writerImpl?.close() } catch { /* 已经关了 */ } recent.length = 0; actions.length = 0 },
    currentFile() { try { return ensureWriter().currentFile() } catch { return null } },
    files() { try { return ensureWriter().list() } catch { return [] } },
  }
}
