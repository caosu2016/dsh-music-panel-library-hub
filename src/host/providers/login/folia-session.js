/**
 * 登录桥：Folia 的 providerLoginSession 原样承担状态机/轮询/TTL/取消；
 * 这里只把它的快照翻译成插件 /online/login 路由原有的协议。
 */
import { createProviderLoginSession } from '../../vendor/login-folia/session.bundle.mjs'

function phaseStatus(phase) {
  if (phase === 'error' || phase === 'expired') return 'error'
  if (phase === 'confirmed' || phase === 'account') return 'authenticated'
  if (phase === 'waiting' || phase === 'scanned' || phase === 'loading' || phase === 'code') return 'pending'
  return 'unknown'
}

function failureMessage(snapshot) {
  const failure = snapshot?.failure
  if (failure === null || failure === undefined) return snapshot?.phase === 'expired' ? '二维码已过期' : '登录没有成功'
  return String(failure.facts?.message || failure.facts?.code || failure.case?.id || '登录没有成功')
}

export function createFoliaLoginBridge(options) {
  const store = options.store ?? { save: async () => {}, clear: async () => {} }
  const onConfirmed = options.onConfirmed ?? (async () => true)
  const session = createProviderLoginSession({
    auth: options.auth,
    clock: {
      now: () => Date.now(),
      setTimeout: (callback, ms) => setTimeout(callback, ms),
      clearTimeout: (handle) => clearTimeout(handle),
    },
    diagnostics: options.diagnostics ?? {},
    log: options.log ?? (() => {}),
    onConfirmed,
  })

  function mapSnapshot(provider) {
    const snapshot = session.getSnapshot()
    const phase = String(snapshot?.phase ?? 'idle')
    const codeImage = String(snapshot?.codeImage ?? '')
    const isUrl = /^https?:/i.test(codeImage)
    const status = phaseStatus(phase)
    return {
      sourceId: String(snapshot?.providerId ?? provider ?? ''),
      sessionId: Number(snapshot?.sessionId) || 0,
      key: String(Number(snapshot?.sessionId) || 0),
      status,
      phase,
      detail: phase === 'scanned' ? 'scanned' : phase,
      imageDataUrl: isUrl ? '' : codeImage,
      url: isUrl ? codeImage : '',
      expiresAt: 0,
      message: status === 'error' ? failureMessage(snapshot) : '',
      failure: snapshot?.failure ?? null,
      transient: false,
      methods: [],
      selectedMethodId: String(snapshot?.methodId ?? ''),
      texts: null,
    }
  }

  return {
    snapshot(provider) { return mapSnapshot(provider) },
    sessionOf(provider) {
      const snapshot = session.getSnapshot()
      if (!snapshot || snapshot.providerId === null) return null
      const phase = String(snapshot.phase ?? 'idle')
      const codeImage = String(snapshot.codeImage ?? '')
      return {
        sessionId: Number(snapshot.sessionId) || 0,
        providerId: String(snapshot.providerId ?? provider ?? ''),
        phase: phase === 'loading' ? 'none' : phase,
        methods: [],
        selectedMethodId: String(snapshot.methodId ?? ''),
        codeImage,
        codeKey: '',
        expiresAt: 0,
        failure: snapshot.failure ?? null,
        transient: false,
        inBrowser: false,
        canReopenLoginPage: false,
        localService: null,
        selfCheck: snapshot.selfCheck ?? null,
        checksAfterLogin: false,
        texts: null,
      }
    },
    async start(provider, kind) {
      const ticket = session.start(provider, kind || undefined)
      await ticket.settled
      return mapSnapshot(provider)
    },
    async poll(provider) {
      return mapSnapshot(provider)
    },
    async cancel(provider, key) {
      const current = String(Number(session.getSnapshot()?.sessionId) || 0)
      const wanted = typeof key === 'string' && key !== '' ? key : ''
      if (wanted !== '' && wanted !== current) return
      session.stop()
    },
    async logout(provider) {
      session.stop()
      if (typeof options.logout === 'function') {
        try { await options.logout(provider) } catch { /* best effort */ }
      }
      await store.clear(provider)
    },
  }
}
