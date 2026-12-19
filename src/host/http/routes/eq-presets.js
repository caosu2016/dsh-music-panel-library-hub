/**
 * AutoEQ 设备预设（只读库）：搜索 + 来源过滤 + 分页。
 *
 * 数据与打分在 services 侧，这里只做参数与响应。
 */
import { fail, sendJson } from '../http.js'

function ok(res, ...args) { sendJson(res, ...args); return true }
function err(res, ...args) { fail(res, ...args); return true }

export async function handleEqPresetRoutes(ctx, req, res, route) {
  const { loadEqPresets, searchEqPresets, eqPresetRow } = ctx
  const { pathname, method, params } = route
  if (pathname === '/eq/presets' && method === 'GET') {
    try {
      const payload = await loadEqPresets()
      const query = (params.get('q') || '').trim()
      const source = (params.get('source') || '').trim()
      const limit = Number(params.get('limit')) || 40
      const offset = Number(params.get('offset')) || 0
      return sendJson(res, 200, {
        ok: true,
        total: payload.presets.length,
        generated: payload.generated,
        bands: payload.bands,
        sources: payload.sources,
        results: searchEqPresets(payload, query, { limit, source, offset }).map(eqPresetRow),
      })
    } catch (error) {
      return fail(res, 500, 'EQ_DATA_MISSING', 'AutoEQ 预设数据不可用，请重新安装插件')
    }
  }
  return false
}
