/**
 * 播放上报的限流闸：真实账号只该收到人能产生的上报频率。
 *
 * 规则是两道：一小时最多 60 次，且两次之间至少 5 秒。
 * 时间源可注入，因此不需要真的等一小时就能测到边界。
 */

/**
 * @param {{now?: () => number, windowMs?: number, maxPerWindow?: number, minGapMs?: number}} [options]
 */
export function createReportGate(options = {}) {
  const now = typeof options.now === 'function' ? options.now : Date.now
  const windowMs = Number(options.windowMs) > 0 ? Number(options.windowMs) : 60 * 60 * 1000
  const maxPerWindow = Number(options.maxPerWindow) > 0 ? Number(options.maxPerWindow) : 60
  const minGapMs = Number(options.minGapMs) >= 0 ? Number(options.minGapMs) : 5000
  const stamps = []

  /** @returns {boolean} 这次上报能不能发出 */
  function allow() {
    const at = now()
    while (stamps.length > 0 && at - stamps[0] >= windowMs) stamps.shift()
    if (stamps.length >= maxPerWindow) return false
    const last = stamps[stamps.length - 1]
    if (last !== undefined && at - last < minGapMs) return false
    stamps.push(at)
    return true
  }

  return { allow, stamps }
}
