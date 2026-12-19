/**
 * 给 agent 工具与 HTTP 接口的同一个读口：把日志读成一段能直接看的文字。
 *
 * 一次返回两样东西：给人/模型读的 `text`，和给调用方判断的 `meta`（窗口、行数、文件）。
 * 默认只给聚合 + 少量样本行，不吐整份文件——一个 7 天的日志直接把上下文撑爆是查不出问题的。
 *
 * @module dsh-music-panel/diagnostics/report
 */
import { formatLine, formatSummary, listLogFiles, readEntries, selectEntries, summarize } from './query.js'

/** 默认窗口：一小时，够覆盖「刚才那首歌放不出来」。 */
export const DEFAULT_WINDOW_MINUTES = 60
/** 窗口上限：日志只留 7 天，再长也读不到。 */
export const MAX_WINDOW_MINUTES = 7 * 24 * 60

/**
 * @param {{ root: string, folder?: string, now?: () => number }} options
 */
export function createDiagnosticsReader({ root, folder = 'logs/music', now = Date.now } = {}) {
  if (typeof root !== 'string' || root === '') throw new TypeError('diagnostics reader needs a data directory')

  function normalizeWindow(minutes) {
    const value = Number(minutes)
    const bounded = Number.isFinite(value) && value > 0 ? Math.min(MAX_WINDOW_MINUTES, Math.round(value)) : DEFAULT_WINDOW_MINUTES
    return bounded
  }

  /**
   * @param {{ sinceMinutes?: number, level?: string, scope?: string, query?: string,
   *   limit?: number, lines?: boolean }} [options]
   */
  function report(options = {}) {
    const sinceMinutes = normalizeWindow(options.sinceMinutes)
    const untilMs = now()
    const sinceMs = untilMs - sinceMinutes * 60000
    const files = listLogFiles(root, folder)
    const entries = readEntries({ root, folder, sinceMs, untilMs })
    const summary = summarize(entries)
    const text = [formatSummary(summary, { sinceMs, untilMs, files })]
    const wantLines = options.lines !== false
    let rows = []
    if (wantLines && entries.length > 0) {
      rows = selectEntries(entries, {
        level: options.level ?? 'all',
        scope: options.scope ?? '',
        query: options.query ?? '',
        limit: options.limit ?? 30,
      })
      if (rows.length > 0) {
        text.push('', `样本（最新 ${rows.length} 行）：`)
        for (const entry of rows) text.push(formatLine(entry))
      } else {
        text.push('', '按当前筛选条件没有匹配的行。')
      }
    }
    return {
      text: text.join('\n'),
      meta: {
        sinceMinutes,
        sinceMs,
        untilMs,
        lines: summary.count,
        errors: summary.byLevel.error,
        files: files.map((file) => file.name),
        dir: null,
      },
    }
  }

  return {
    report,
    files: () => listLogFiles(root, folder),
    /** 目录与当前正在写的文件：agent 要自己 grep 时用。 */
    paths: () => ({ dir: root, folder }),
  }
}
