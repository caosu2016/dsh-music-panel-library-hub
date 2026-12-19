/**
 * 凭据打码 —— 移植自 Folia `electron/debug/redactCredentials.cjs`。
 *
 * 只动「值」，不动「谁在场」：哪个参数、哪个 Cookie 名出现在日志里仍然看得出来，
 * 否则一条日志既查不出问题也证明不了什么。IP、错误原文、请求路径都照留。
 *
 * 上游的 Cookie 名是从各平台自己的 `credentialCookies.cjs` 里收集的；本插件的平台代码
 * 在 vendor bundle 里，没有这份表，所以名字这一类用通行的键名规则兜住，
 * `cookie=` 地址参数与 Cookie/Set-Cookie 头这三条通用规则照搬。
 *
 * @module dsh-music-panel/diagnostics/redact
 */

export const REDACTED = '<redacted>'

const RULES = [
  // 地址里的 ?cookie= / &cookie=：到下一个 & 或行尾。解码过的值里有空格和分号，不能停在空白上。
  [/([?&]cookie=)[^&\r\n]*/gi, `$1${REDACTED}`],
  // JSON 或打出来的对象里的 cookie 字段："cookie":"…"、cookie: '…'。hasLoginCookie 之类的名字不算。
  [/((?:^|[^\w])["']?(?:set-)?cookie["']?\s*:\s*)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/gim, `$1"${REDACTED}"`],
  // 没加引号的 Cookie / Set-Cookie 头：到行尾。
  [/(^|[\s{,;])((?:set-)?cookie:(?!\s*["'])\s*)[^\r\n]*/gim, `$1$2${REDACTED}`],
  // Authorization 头：连 Bearer 一起换掉，否则替换完只剩一个 Bearer 单词、令牌还留在后面。
  [/(\bauthorization\s*[:=]\s*)(?:Bearer\s+)?[^\s,;"'}]+/gi, `$1${REDACTED}`],
  // 对象里的凭据字段：token / access_token / password / secret / apiKey …
  [/(?<![A-Za-z0-9_-])((?:access[_-]?|refresh[_-]?)?token|password|passwd|secret|api[_-]?key|private[_-]?key)(?![A-Za-z0-9_-])(["']?\s*[:=]\s*)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s,;&"'}]+)/gi, `$1$2${REDACTED}`],
  // Authorization 头的 Bearer 值。
  [/(\bBearer)\s+[A-Za-z0-9._~+/=-]{8,}/g, `$1 ${REDACTED}`],
]

/** 一行日志去掉凭据的值；不是字符串原样返回。永远不抛。 */
export function redactCredentials(text) {
  if (typeof text !== 'string' || text === '') return text
  let result = text
  for (const [pattern, replacement] of RULES) {
    try { result = result.replace(pattern, replacement) } catch { /* 单条规则出错不连累别的 */ }
  }
  return result
}
