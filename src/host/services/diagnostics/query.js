/**
 * 诊断日志的读取与聚合：给 agent 工具和 HTTP 接口用。
 *
 * 读的是 JSONL 而不是上游的纯文本，因为读者是工具：要按级别、模块、失败分类筛，
 * 还要能按「同一句话」聚合出排行。人眼直接看的路径是 `formatLine` 输出的那一行。
 *
 * @module dsh-music-panel/diagnostics/query
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** 一次最多读这么多行（从旧到新读，超出时丢最旧的）。 */
export const MAX_SCAN_LINES = 20000
/** 单条 data 在文本里最多这么长，避免一行甩出几 KB。 */
export const MAX_DATA_CHARS = 600

const dayStamp = (ms) => new Date(ms).toISOString().slice(0, 10)
const LEVEL_MARK = { debug: 'D', info: 'I', warn: 'W', error: 'E' }

export function logDir(root, folder = 'logs/music') {
  return join(root, folder)
}

/** 目录里的日志文件（按名字即日期排序）。 */
export function listLogFiles(root, folder = 'logs/music') {
  const dir = logDir(root, folder)
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith('.jsonl'))
      .sort()
      .map((name) => {
        let bytes = 0
        try { bytes = statSync(join(dir, name)).size } catch { bytes = 0 }
        return { name, path: join(dir, name), bytes }
      })
  } catch {
    return []
  }
}

/**
 * 读出时间窗内的行。
 * @param {{ root: string, folder?: string, sinceMs: number, untilMs?: number, maxLines?: number }} options
 */
export function readEntries({ root, folder = 'logs/music', sinceMs, untilMs = Date.now(), maxLines = MAX_SCAN_LINES }) {
  const dir = logDir(root, folder)
  const from = dayStamp(sinceMs)
  const to = dayStamp(untilMs)
  const names = listLogFiles(root, folder)
    .map((file) => file.name)
    .filter((name) => name.slice(0, 10) >= from && name.slice(0, 10) <= to)
  const entries = []
  for (const name of names) {
    let text = ''
    try { text = readFileSync(join(dir, name), 'utf8') } catch { continue }
    for (const line of text.split('\n')) {
      if (line === '') continue
      let entry = null
      try { entry = JSON.parse(line) } catch { continue }
      if (entry === null || typeof entry !== 'object') continue
      const at = Date.parse(String(entry.t ?? ''))
      if (Number.isNaN(at) || at < sinceMs || at > untilMs) continue
      entries.push(entry)
    }
  }
  return entries.length > maxLines ? entries.slice(entries.length - maxLines) : entries
}

function caseOf(entry) {
  const data = entry.data
  if (data === null || typeof data !== 'object') return null
  const value = data.case ?? data.failureCase ?? data.failure
  return typeof value === 'string' && value !== '' ? value : null
}

function providerOf(entry) {
  const data = entry.data
  if (data === null || typeof data !== 'object') return null
  const value = data.provider ?? data.source
  return typeof value === 'string' && value !== '' ? value : null
}

/** 按 scope / 级别 / 失败分类 / 平台 / 错误签名聚合。 */
export function summarize(entries) {
  const byLevel = { debug: 0, info: 0, warn: 0, error: 0 }
  const scopes = new Map()
  const cases = new Map()
  const providers = new Map()
  const errors = new Map()
  for (const entry of entries) {
    const level = LEVEL_MARK[entry.level] === undefined ? 'info' : entry.level
    byLevel[level] += 1
    const scope = String(entry.scope ?? 'Music')
    const bucket = scopes.get(scope) ?? { scope, count: 0, errors: 0 }
    bucket.count += 1
    if (level === 'error') bucket.errors += 1
    scopes.set(scope, bucket)
    const caseId = caseOf(entry)
    if (caseId !== null) {
      const held = cases.get(caseId) ?? { case: caseId, count: 0, last: entry.t }
      held.count += 1
      held.last = entry.t
      cases.set(caseId, held)
    }
    const provider = providerOf(entry)
    if (provider !== null) {
      const held = providers.get(provider) ?? { provider, count: 0 }
      held.count += 1
      providers.set(provider, held)
    }
    if (level === 'error') {
      const key = `${scope}|${entry.msg}|${caseId ?? ''}`
      const held = errors.get(key) ?? { key, scope, msg: entry.msg, case: caseId, count: 0, last: entry.t, sample: entry.data }
      held.count += 1
      held.last = entry.t
      held.sample = entry.data
      errors.set(key, held)
    }
  }
  const sortCount = (list) => list.sort((a, b) => b.count - a.count)
  return {
    count: entries.length,
    first: entries.length > 0 ? entries[0].t : null,
    last: entries.length > 0 ? entries[entries.length - 1].t : null,
    byLevel,
    byScope: sortCount([...scopes.values()]),
    byCase: sortCount([...cases.values()]),
    byProvider: sortCount([...providers.values()]),
    topErrors: sortCount([...errors.values()]).slice(0, 8),
  }
}

/** 按条件筛；返回最新的 `limit` 条（顺序仍是旧的在前）。 */
export function selectEntries(entries, { level = 'all', scope = '', query = '', limit = 40 } = {}) {
  const needle = String(scope).toLowerCase()
  const text = String(query).toLowerCase()
  const wanted = String(level ?? 'all').toLowerCase()
  const rows = entries.filter((entry) => {
    if (wanted !== 'all' && String(entry.level) !== wanted) return false
    if (needle !== '' && !String(entry.scope ?? '').toLowerCase().includes(needle)) return false
    if (text !== '') {
      const haystack = `${entry.msg} ${JSON.stringify(entry.data ?? '')}`.toLowerCase()
      if (!haystack.includes(text)) return false
    }
    return true
  })
  const size = Number.isFinite(limit) && limit > 0 ? Math.trunc(limit) : 40
  return rows.length > size ? rows.slice(rows.length - size) : rows
}

/** 一行日志的文本形式。 */
export function formatLine(entry) {
  const mark = LEVEL_MARK[entry.level] ?? 'I'
  const data = entry.data === undefined ? '' : ' ' + truncate(JSON.stringify(entry.data), MAX_DATA_CHARS)
  return `${entry.t} ${mark} [${entry.scope ?? 'Music'}] ${entry.msg}${data}`
}

function truncate(text, max) {
  if (typeof text !== 'string') return ''
  return text.length > max ? text.slice(0, max) + '…' : text
}

/** 聚合结果写成一段给 agent 读的短文本。 */
export function formatSummary(summary, { sinceMs, untilMs = Date.now(), files = [] } = {}) {
  const lines = []
  const window = sinceMs === undefined ? '全部' : `${minutesOf(untilMs - sinceMs)} 分钟`
  lines.push(`诊断日志：最近 ${window}，${summary.count} 行`)
  if (summary.count === 0) {
    lines.push('没有记录。可能这段窗口没出问题，也可能日志开关是关的。')
    if (files.length > 0) lines.push(`已有文件：${files.map((file) => `${file.name}(${file.bytes} B)`).join('、')}`)
    return lines.join('\n')
  }
  lines.push(`时间：${summary.first} → ${summary.last}`)
  lines.push(`级别：error ${summary.byLevel.error} / warn ${summary.byLevel.warn} / info ${summary.byLevel.info}`)
  if (summary.byCase.length > 0) lines.push(`失败分类：${summary.byCase.map((row) => `${row.case}×${row.count}`).join('、')}`)
  if (summary.byProvider.length > 0) lines.push(`平台：${summary.byProvider.map((row) => `${row.provider}×${row.count}`).join('、')}`)
  lines.push(`模块：${summary.byScope.map((row) => `${row.scope}×${row.count}${row.errors > 0 ? `(error ${row.errors})` : ''}`).join('、')}`)
  if (summary.topErrors.length > 0) {
    lines.push('错误排行：')
    for (const row of summary.topErrors) {
      lines.push(`  ${row.count}× [${row.scope}] ${row.msg}${row.case === null ? '' : ` (case=${row.case})`} 最近 ${row.last}`)
      if (row.sample !== undefined) lines.push(`     ${truncate(JSON.stringify(row.sample), 300)}`)
    }
  }
  return lines.join('\n')
}

function minutesOf(ms) {
  const minutes = Math.round(ms / 60000)
  return minutes < 1 ? '<1' : String(minutes)
}
