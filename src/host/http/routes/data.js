/**
 * 数据路由的 hub：只做分发。
 *
 * 数据路由的 hub：只做分发。五个叶按域各管一段（收藏 / 回收站 / 插件数据 / 文件与标签 /
 * 歌词来源与匹配）。原来每加一条路由都要在这张长表里找位置，且同一个域的参数校验、
 * 错误码、依赖都散在 400 行里。
 *
 * 约定与其它路由叶一致：叶返回 true 表示已处理，hub 原样透传。
 */
import { handleDataFavoritesRoutes } from './data/favorites.js'
import { handleDataFilesRoutes } from './data/files.js'
import { handleDataLyricsRoutes } from './data/lyrics.js'
import { handleDataPluginRoutes } from './data/plugin.js'
import { handleDataTrashRoutes } from './data/trash.js'

export async function handleDataRoutes(ctx, req, res, route) {
  if (await handleDataFavoritesRoutes(ctx, req, res, route)) return true
  if (await handleDataTrashRoutes(ctx, req, res, route)) return true
  if (await handleDataPluginRoutes(ctx, req, res, route)) return true
  if (await handleDataFilesRoutes(ctx, req, res, route)) return true
  if (await handleDataLyricsRoutes(ctx, req, res, route)) return true
  return false
}
