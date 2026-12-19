/**
 * 媒体库路由：列表、版本号、音频流与内嵌封面。
 *
 * 命中返回 true；resolveTrack/sendStream/sendCover 由 ctx 注入。
 */
import { fail, sendJson } from '../http.js'

function ok(res, ...args) { sendJson(res, ...args); return true }
function err(res, ...args) { fail(res, ...args); return true }

export async function handleMediaRoutes(ctx, req, res, route) {
  const { settings, library, libraryRevisionOf, resolveTrack, sendStream, sendCover } = ctx
  const { pathname, method, params } = route
    if (pathname === '/library' && (method === 'GET' || method === 'HEAD')) {
      const config = await settings.read()
      const result = await library.scan({ refresh: params.get('refresh') === '1' })
      return ok(res, 200, { ok: true, config, ...result })
    }

    // A cheap number the panel polls while 自动扫描已导入文件夹 is on; a change means the
    // watcher finished a rescan and the client should re-read the library.
    if (pathname === '/library/revision' && method === 'GET') {
      return ok(res, 200, { ok: true, revision: Number(libraryRevisionOf()) || 0 })
    }

    if (pathname === '/stream' && (method === 'GET' || method === 'HEAD')) {
      const config = await settings.read()
      const file = await resolveTrack(params.get('path'), config.roots)
      if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
      return await sendStream(req, res, file)
    }

    if (pathname === '/cover' && method === 'GET') {
      const config = await settings.read()
      const file = await resolveTrack(params.get('path'), config.roots)
      if (file === null) return err(res, 404, 'NOT_FOUND', '文件不在已配置的音乐目录内')
      return await sendCover(res, file)
    }
  return false
}
