/**
 * 把抛出的错拆成字段 —— 移植自 Folia `packages/folium-source-kit/src/errorText.ts`。
 *
 * 日志能直接交 Error 本身的就直接交（`console.warn('[模块] ...', error)`），
 * 只有要把错塞进一个对象或一行记录时才拆：对象里的 Error 会被 JSON 化成 {}。
 *
 * @module dsh-music-panel/diagnostics/error-text
 */

/** 抛出来的东西的那句话。 */
export function errorMessage(thrown) {
  if (thrown instanceof Error) {
    if (thrown.message) return thrown.message
    const { errors, cause } = thrown
    const inside = Array.isArray(errors) ? errors[0] : cause
    return inside instanceof Error ? inside.message : ''
  }
  if (typeof thrown !== 'object' || thrown === null) return String(thrown)
  try {
    return JSON.stringify(thrown) ?? Object.prototype.toString.call(thrown)
  } catch {
    return Object.prototype.toString.call(thrown)
  }
}

/** 一个代号或者状态码：字符串原样，数转成字符串，别的没有。 */
export function codeText(value) {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return undefined
}

/** 一个抛出的错拆成字段：名字、那句话、代号和调用栈（后两样有才带）。 */
export function errorFields(thrown) {
  const { name, code, stack } = thrown instanceof Error ? thrown : {}
  const held = codeText(code)
  return {
    name: typeof name === 'string' && name ? name : 'Error',
    message: errorMessage(thrown),
    ...(held !== undefined ? { code: held } : {}),
    ...(typeof stack === 'string' && stack ? { stack } : {}),
  }
}
