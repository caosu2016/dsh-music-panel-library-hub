/**
 * 登录与账号：profile / vip / vipInfo、扫码登录状态机、退出与忘记凭据。
 *
 * 登录判据全在 auth@1 上；插件侧只提供
 * 状态机（start/check/cancel）与把自己记住的账号 id 清掉。
 */
import { hasMethod, foliaError } from '../errors.js'

export function applyAuthFamily(source, ctx) {
  const { declared, state, sourceId, rememberAccount, families } = ctx
  const { auth } = families

  if (hasMethod(auth, 'getLoginStatus')) {
    source.profile = async () => {
      try {
        const user = rememberAccount(await auth.getLoginStatus())
        if (!user) return null
        return {
          nickname: String(user.nickname ?? ''),
          avatarUrl: String(user.avatarUrl ?? ''),
          accountId: String(user.id ?? ''),
          vipType: Number(user.vipType) || 0,
        }
      } catch (error) {
        const translated = foliaError(error, sourceId)
        if (translated.code === 'auth-required') return null
        throw translated
      }
    }
    source.vip = async () => {
      const profile = await source.profile()
      return profile === null ? null : Number(profile.vipType) > 0
    }
    source.vipInfo = async () => {
      const profile = await source.profile()
      return { vip: profile !== null && Number(profile.vipType) > 0, expiresAt: 0 }
    }
  }
  if (declared.loginQr) {
      const statusOfState = { expired: 'expired', waiting: 'waiting', scanned: 'scanned', confirmed: 'success', error: 'failed' }
      source.loginStart = async (_ctx, methodId) => {
        try {
          // Folia 的登录窗启动前先 resolveLoginMethods：QQ 桌面后端据此发现 `qqmusic`
          // 通道并收起 QQ/微信选择器；不调用它，declaredChannels 永远是 null，会落回 qq。
          if (typeof auth.resolveLoginMethods === 'function') {
            try { await auth.resolveLoginMethods() } catch { /* 探测失败就沿用硬编码默认通道 */ }
          }
          const key = await auth.startLogin(methodId)
          const image = await auth.createQr(key)
          const value = String(image ?? '')
          // Folia 的 provider 自己声明二维码寿命（QQ 175s、波点/汽水 300s）；
          // 没声明就只认平台返回的过期状态。
          const ttlMs = typeof auth.getLoginTtlMs === 'function' ? Number(auth.getLoginTtlMs()) : 0
          return {
            key: String(key ?? ''),
            imageDataUrl: value.startsWith('data:') || value === '' ? value : (/^https?:/i.test(value) ? '' : 'data:image/png;base64,' + value),
            url: /^https?:/i.test(value) ? value : '',
            expiresAt: Number.isFinite(ttlMs) && ttlMs > 0 ? Date.now() + ttlMs : 0,
          }
        } catch (error) { throw foliaError(error, sourceId) }
      }
      source.cancelLogin = async (key) => {
        if (typeof auth.cancelLogin !== 'function') return false
        try {
          await auth.cancelLogin(String(key))
          return true
        } catch (error) { throw foliaError(error, sourceId) }
      }
      source.loginStatus = async (key) => {
        try {
          const answered = await auth.checkLogin(String(key))
          const state = String(answered?.state ?? 'error')
          const status = statusOfState[state] ?? 'failed'
          if (status !== 'success') {
            return { status, message: String(answered?.message ?? ''), ...(answered?.failure ? { case: String(answered.failure) } : {}) }
          }
          const user = typeof source.profile === 'function' ? await source.profile() : null
          return {
            status: 'success',
            message: '',
            userid: user?.accountId ?? '',
            nickname: user?.nickname ?? '',
            avatarUrl: user?.avatarUrl ?? '',
            vipType: user?.vipType ?? 0,
            platform: sourceId,
          }
        } catch (error) { throw foliaError(error, sourceId) }
      }
    }
  if (hasMethod(auth, 'logout')) {
      source.logout = async () => {
        try { await auth.logout(); state.forgetAccount(); return true } catch (error) { throw foliaError(error, sourceId) }
      }
    }
    // 上游 auth@1.signInRanOut：平台说「没人登录」之后，把它那一次问过的那份凭据清掉
    // （网易云只在 cookie 没被换过时才删，避免误删扫码刚写下的新值）。
    // 不是每个平台都有——波点就没有；没有就不挂，调用方按可选处理，这一步不算失败。
    if (hasMethod(auth, 'signInRanOut')) {
      source.signInRanOut = async () => {
        try {
          await auth.signInRanOut()
          state.forgetAccount()
          return true
        } catch (error) { throw foliaError(error, sourceId) }
      }
    }
    source.forgetTokens = () => true
}
