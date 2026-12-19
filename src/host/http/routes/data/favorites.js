/**
 * 收藏：列表与切换。
 *
 * 一个域一个叶，沿用既有约定——
 * handleXxxRoutes(ctx, req, res, route)，命中返回 true，用 ok/err 包装响应。
 */
import { fail, readJson, sendJson } from '../../http.js'

function ok(res, ...args) { sendJson(res, ...args); return true }
function err(res, ...args) { fail(res, ...args); return true }

export async function handleDataFavoritesRoutes(ctx, req, res, route) {
  const { settings, resolveTrack, favorites } = ctx
  const { pathname, method } = route

  if (pathname === '/favorites' && method === 'GET') {
    const list = favorites === undefined ? [] : await favorites.list()
    return ok(res, 200, { ok: true, favorites: list })
  }

  if (pathname === '/favorites' && method === 'POST') {
    if (favorites === undefined) return err(res, 503, 'UNAVAILABLE', '收藏未启用')
    let body
    try {
      body = await readJson(req)
    } catch {
      return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
    }
    const config = await settings.read()
    const file = await resolveTrack(body?.path, config.roots)
    if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
    const result = await favorites.toggle(file)
    return ok(res, 200, { ok: true, favorite: result.favorite, favorites: result.favorites })
  }

  return false
}
