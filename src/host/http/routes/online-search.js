/**
 * 本地曲目的在线搜索（标签编辑器与歌词匹配用）。
 *
 * 标题/歌手/专辑都按字符串收，缺省为空。
 */
import { fail, readJson, sendJson } from '../http.js'

function ok(res, ...args) { sendJson(res, ...args); return true }
function err(res, ...args) { fail(res, ...args); return true }

export async function handleOnlineSearchRoutes(ctx, req, res, route) {
  const { searchOnline } = ctx
  const { pathname, method } = route
  if (pathname === '/online-search' && method === 'POST') {
    let body
    try {
      body = await readJson(req)
    } catch {
      return fail(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
    }
    try {
      const result = await searchOnline({
        title: typeof body?.title === 'string' ? body.title : '',
        artist: typeof body?.artist === 'string' ? body.artist : '',
        album: typeof body?.album === 'string' ? body.album : '',
      })
      return sendJson(res, 200, { ok: true, results: result.results, sources: result.sources })
    } catch (error) {
      return fail(res, 500, 'ONLINE_SEARCH_FAILED', String(error?.message ?? error))
    }
  }
  return false
}
