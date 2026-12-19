/**
 * Folia providerLoginSession 的 auth 端口：把本插件的音源对象接到 Folia 的登录会话。
 * 插件不做状态判断，只做 source 方法 → Folia 登录状态的字段翻译。
 */

export function createSourceAuthPort(options) {
  const omni = options.omni
  const getSession = options.getSession
  const ttlMsBySource = new Map()

  function capabilitiesOf(sourceId) {
    try { return omni.capabilities(sourceId) ?? {} } catch { return {} }
  }

  return {
    // Folia 的 QQ 桌面后端自己 resolveQrLoginMethodId（qqmusic）；把插件通用的
    // `loginMethods: ['qr']` 当成 Folia 的通道 id 会变成非法 `qr` 通道，因此不暴露选择项。
    async resolveLoginMethods() { return [] },

    async startLogin(sourceId, methodId) {
      const started = await omni.loginStart(sourceId, { session: await getSession(sourceId) }, methodId || '')
      const expiresAt = Number(started?.expiresAt) || 0
      ttlMsBySource.set(sourceId, expiresAt > 0 ? Math.max(0, expiresAt - Date.now()) : null)
      const image = String(started?.imageDataUrl || started?.url || '')
      return { key: String(started?.key ?? ''), imageUrl: image }
    },

    async checkLogin(sourceId, key) {
      const result = await omni.loginStatus(sourceId, key, '')
      const status = String(result?.status ?? 'failed')
      if (status === 'success') return { state: 'confirmed' }
      if (status === 'waiting' || status === 'scanned' || status === 'expired') return { state: status }
      return {
        state: 'error',
        message: String(result?.message ?? ''),
        ...(result?.case ? { failure: { case: String(result.case) } } : {}),
        ...(result?.transient === true ? { transient: true } : {}),
      }
    },

    // 关窗/刷新时的 release 是 fire-and-forget：平台可能已经让这个 key 过期。
    async cancelLogin(sourceId, key) {
      try { await omni.cancelLogin(sourceId, key) } catch { /* already gone */ }
    },
    confirmsLoginInBrowser: () => false,
    opensLoginPageItself: () => false,
    async openLoginPage() { throw Object.assign(new Error('该平台没有浏览器登录'), { code: 'unavailable' }) },
    getLoginTtlMs(sourceId) { return ttlMsBySource.get(sourceId) ?? null },
    getLoginTexts: () => null,
    getLoginLocalService: () => null,
    async getLoginDiagnostics() { return [] },
    canRunLoginSelfCheck: () => false,
    async runLoginSelfCheck() { return null },
    getProviderCapabilities(sourceId) { return { auth: capabilitiesOf(sourceId).auth === true } },
    checksAfterLogin: () => false,
    async checkAfterLogin() { return null },
    hasSetup: () => false,
    async getSetup() { return null },
    async runSetupAction() { throw Object.assign(new Error('该平台没有设置步骤'), { code: 'unavailable' }) },
    dropRequestLimits: () => {},
  }
}
