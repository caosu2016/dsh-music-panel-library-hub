/**
 * 歌词视图层的纯工具：导出文件名、查询参数解析。
 *
 * 为什么单独一层：「歌词怎么导出、priority/formatOrder 怎么解释」是领域规则，
 * 不该藏在 HTTP 装配里——规则写在这里，路由只做参数校验与响应，规则可以直接单测。
 *
 * 归属判据（新目录的规矩）：app/ 只依赖 services/ 与 stores/，**不得 import http/**。
 */
import { basename, extname } from 'node:path'

/** 导出的歌词文件后缀：格式提示 → 扩展名，未知格式退回 lrc。 */
export const LYRIC_EXPORT_EXT = { lrc: 'lrc', vtt: 'vtt', ttml: 'ttml', qrc: 'qrc', yrc: 'yrc', krc: 'krc' }

/**
 * 一条歌词记录 key → 导出文件名（不含扩展名）。
 *
 * 在线曲目的 key 是 `online:<provider>:<id>`，取余下部分并把分隔符换成 `-`；
 * 本地曲目用文件名（去扩展名）。文件系统非法字符统一替换，空名兜底为 lyrics。
 */
export function lyricExportName(key) {
  const raw = String(key)
  const name = raw.startsWith('online:')
    ? raw.split(':').slice(1).join('-')
    : basename(raw, extname(raw))
  const safe = name.replace(/[\\/:*?"<>|]/g, '_').trim()
  return safe === '' ? 'lyrics' : safe.slice(0, 120)
}

/** `priority=online` 才切到在线，其余一律本地优先。 */
export function lyricPriorityOf(params) {
  return String(params.get('priority') || '') === 'online' ? 'online' : 'local'
}

/** `formatOrder=lrc,vtt` → ['lrc','vtt']；空值表示不限制。 */
export function lyricFormatOrderOf(params) {
  const raw = String(params.get('formatOrder') || '').trim()
  return raw === '' ? undefined : raw.split(',').map((format) => format.trim()).filter(Boolean)
}

/** `preferred=amll` → 'amll'；空值表示跟随设置。 */
export function lyricPreferredOf(params) {
  const preferred = String(params.get('preferred') || '').trim()
  return preferred === '' ? undefined : preferred
}
