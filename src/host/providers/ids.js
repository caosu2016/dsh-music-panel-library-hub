/**
 * 平台 id 的唯一定义处。
 *
 * 酷狗有两个 id：`kugou`（正式版）与 `kugouLite`（概念版客户端）。只有这里知道两者
 * 等价，其它地方一律问 `isKugou()`——否则加第三个别名时必然漏改。
 */

export const KUGOU_IDS = Object.freeze(['kugou', 'kugouLite'])

/** @param {unknown} provider
 *  @returns {boolean} 是否走酷狗音源（两个 id 等价） */
export function isKugou(provider) {
  return provider === 'kugou' || provider === 'kugouLite'
}
