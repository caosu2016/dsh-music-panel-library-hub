/**
 * 诊断日志写盘器 —— 移植自 Folia `electron/debug/debugLogWriter.cjs`。
 *
 * 上游那三条规矩原样保留，它们是这套东西能查出问题的原因：
 *   - 一天一个文件，文件名本身就是「什么时候」，老文件按 KEEP_DAYS 清掉（一个会撑满磁盘的
 *     调试模块比没有更糟）；
 *   - 攒一批再写（FLUSH_MS / MAX_PENDING），但落盘用 writeSync：进程崩掉时，还没出去的那几行
 *     正是要查的现场，异步流在退出前根本来不及冲；
 *   - 跨零点懒切换：开着播放过夜时，「一天一个文件」和「7 天清理」不能悄悄失效。
 *
 * 与上游的差异只有取名字的地方：文件夹与后缀由调用方给（这里用 logs/music + .jsonl），
 * 因为读这份日志的是工具，不是人眼。
 *
 * @module dsh-music-panel/diagnostics/log-writer
 */
import { closeSync, mkdirSync, openSync, readdirSync, unlinkSync, writeSync } from 'node:fs'
import { join } from 'node:path'

/** 超过这个天数的日志文件在写盘器打开时被清掉。 */
export const KEEP_DAYS = 7
/** 一行最多在内存里待这么久就落盘。 */
export const FLUSH_MS = 1000
/** 攒到这个行数立刻写，不等定时器（突发日志不占内存）。 */
export const MAX_PENDING = 400

const dayStamp = (at) => new Date(at).toISOString().slice(0, 10)

/** 只认本写盘器自己命名出来的文件（`<YYYY-MM-DD><后缀>`），别的都不动。 */
function prune(dir, extension, keepDays, now) {
  const cutoff = now - keepDays * 86_400_000
  let names = []
  try { names = readdirSync(dir) } catch { return }
  for (const name of names) {
    if (!name.endsWith(extension)) continue
    const stamp = Date.parse(name.slice(0, 10))
    if (Number.isNaN(stamp) || stamp >= cutoff) continue
    try { unlinkSync(join(dir, name)) } catch { /* 正在用，或者已经没了 */ }
  }
}

/**
 * @param {{ root: string, folder: string, extension?: string, mode?: 'append'|'overwrite',
 *   keepDays?: number, flushMs?: number, maxPending?: number, now?: () => number }} options
 */
export function createLogWriter({
  root,
  folder,
  extension = '.jsonl',
  mode = 'append',
  keepDays = KEEP_DAYS,
  flushMs = FLUSH_MS,
  maxPending = MAX_PENDING,
  now = Date.now,
} = {}) {
  if (typeof root !== 'string' || root === '') throw new TypeError('log writer needs a root directory')
  const dir = join(root, folder)
  let day = null
  let file = null
  let fd = null
  let pending = []
  let timer = null

  const closeFd = () => {
    if (fd === null) return
    try { closeSync(fd) } catch { /* 已经关了 */ }
    fd = null
  }

  /** 把攒着的行写出去。写失败只丢这几行，绝不把异常抛回打日志的地方。 */
  const flush = () => {
    if (timer !== null) { clearTimeout(timer); timer = null }
    if (pending.length === 0) return
    const chunk = pending.join('')
    pending = []
    if (fd === null) return
    try { writeSync(fd, chunk) } catch { /* 磁盘满、权限、目录被删 */ }
  }

  const open = () => {
    try {
      mkdirSync(dir, { recursive: true })
      prune(dir, extension, keepDays, now())
      day = dayStamp(now())
      file = join(dir, day + extension)
      // 描述符 + writeSync，不是写流：批处理已经去掉了逐行开销，流额外换来的是
      // 「退出时还没落地的那次写」——而这份日志的全部职责就是活过那一次崩溃。
      fd = openSync(file, mode === 'overwrite' ? 'w' : 'a')
      return true
    } catch {
      fd = null
      return false
    }
  }

  const ensureOpen = () => {
    if (fd === null) return open()
    if (day === dayStamp(now())) return true
    // 跨零点：先把昨天的行冲进昨天的文件，再换描述符。
    flush()
    closeFd()
    return open()
  }

  const write = (text) => {
    if (typeof text !== 'string' || text === '') return false
    if (!ensureOpen()) return false
    pending.push(text)
    if (pending.length >= maxPending) { flush(); return true }
    if (timer === null) {
      timer = setTimeout(() => { timer = null; flush() }, flushMs)
      // 插件不该因为一个等着的定时器拖住宿主进程退出。
      if (typeof timer.unref === 'function') timer.unref()
    }
    return true
  }

  const close = () => {
    flush()
    closeFd()
    day = null
    file = null
  }

  const list = () => {
    try { return readdirSync(dir).filter((name) => name.endsWith(extension)).sort() } catch { return [] }
  }

  const currentFile = () => file ?? join(dir, dayStamp(now()) + extension)

  return { dir, extension, mode, keepDays, write, flush, close, list, currentFile, get file() { return fd === null ? null : file } }
}
