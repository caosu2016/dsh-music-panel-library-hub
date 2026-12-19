/**
 * 模型工具的控制队列：面板轮询它，取走并执行。
 *
 * 这条路由只做「取走」，真正的执行在客户端。
 */
import { sendJson } from '../http.js'

// 叶子的约定：答过了就回 true，hub 才不会再往下匹配（回 undefined 会一直落到 404 分支）。
function ok(res, ...args) {
  sendJson(res, ...args)
  return true
}

export async function handleControlRoutes(ctx, req, res, route) {
  // hub 把 takeControls 放在 ctx 里传进来；漏了这一步就是每次轮询 500，
  // 而 music_control 的指令会一直积压、界面看起来「工具说排队了但没反应」。
  const { takeControls } = ctx
  const { pathname, method } = route
  if (pathname === '/control/pending' && method === 'GET') {
    return ok(res, 200, { ok: true, actions: takeControls() })
  }
  return false
}
