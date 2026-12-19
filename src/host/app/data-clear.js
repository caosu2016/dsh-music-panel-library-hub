/**
 * 「清空插件数据」的唯一真源：类别 → 要清的文件（services/media/plugin-data）与要失效的
 * 内存 store。
 *
 * 为什么要有这一层：AGENTS.md 要求「新增任何持久化时同步扩充清空范围」。这条约束一旦
 * 分散在三处互不引用的地方（plugin-data 的类别表、路由的失效映射、index.js 的全量重置），
 * 加一个 store 时漏改哪一处都不会报错。
 *
 * 这里把「哪个类别对应哪个 store」显式列全（没有 store 的写 null），COVERAGE 常量与测试
 * 一起盯着：plugin-data 新增了类别而这里没登记，测试就会红。
 */
import { CLEARABLE_CATEGORIES, clearData, clearDataCategory } from '../services/media/plugin-data.js'

/**
 * 类别 → ctx.stores 里的 store 名。
 *
 * `null` 表示这一类没有需要失效的内存副本（文件删干净就够）。
 * `settings` / `accounts` 只能整体清空，不在这里单列。
 */
export const STORE_OF_CATEGORY = Object.freeze({
  favorites: 'favorites',
  playlists: 'playlists',
  stats: 'stats',
  lyrics: 'lyricRecords',
  playback: 'playback',
  cache: 'mediaCache',
  // 诊断日志没有内存副本：写盘器每次写都是追加，删干净文件就够。
  logs: null,
  trash: null,
  other: null,
})

/** plugin-data 允许单独清的类别，是否都被上面的表解释过。 */
export function categoriesCovered() {
  return CLEARABLE_CATEGORIES.filter((category) => !(category in STORE_OF_CATEGORY))
}

/**
 * 清一个类别：文件先删，再把内存副本丢掉。
 *
 * 顺序不能反：store 多半是「读时缓存、写时回写」，先失效再删文件，下一次写会把旧数据写回来。
 *
 * @param {{dir: string, roots: string[], category: string, stores: Record<string, any>}} options
 * @returns {Promise<{ok: boolean, reason?: string, cleared?: object, category?: string}>}
 */
export async function clearOneCategory(options) {
  const { dir, roots, category, stores } = options
  if (!CLEARABLE_CATEGORIES.includes(category)) return { ok: false, reason: 'BAD_CATEGORY' }
  const cleared = await clearDataCategory(dir, category, Array.isArray(roots) ? roots : [])
  // Every store memoizes its file; clearing the files must also drop the memory copy,
  // or the next write puts the whole old payload back (and a restart reads the .bak).
  const key = STORE_OF_CATEGORY[category]
  const store = key === null || key === undefined ? null : stores?.[key]
  if (store !== null && store !== undefined && typeof store.invalidate === 'function') store.invalidate()
  return { ok: true, cleared, category }
}

/**
 * 清空全部插件数据：文件全删，再让宿主把所有 store 重置（含内存与设置种子）。
 *
 * @param {{dir: string, roots: string[], resetData: () => Promise<void>}} options
 */
export async function clearAllPluginData(options) {
  const { dir, roots, resetData } = options
  const cleared = await clearData(dir, Array.isArray(roots) ? roots : [])
  if (typeof resetData === 'function') await resetData()
  return cleared
}
