/**
 * 音源的注册表查询与「后端在不在」：谁是在线源、谁支持扫码登录、要不要重启本地服务。
 *
 * 这些判断被 8 个在线子路由共用，收成一个工厂，只依赖注册表（omni）与酷狗状态。
 */
import { isKugou } from '../../../providers/ids.js'
import { kugouServiceStatus, restartKugouService } from '../../../providers/sources/kugou-folia/status.js'

/**
 * @param {{omni: {summaries: () => Array<{id: string, kind?: string, capabilities?: object}>}}} deps
 */
export function createServiceStatus(deps) {
  /** 可寻址的在线源来自注册表，绝不写死清单。 */
  function isOnlineSource(id) {
    return deps.omni.summaries().some((source) => source.id === id && source.kind === 'online')
  }

  /** 扫码登录是音源的能力，不是平台名。 */
  function supportsQrLogin(id) {
    const source = deps.omni.summaries().find((entry) => entry.id === id)
    return source !== undefined && source.capabilities !== undefined && source.capabilities.loginQr === true
  }

  /**
   * 音源后端的状态。
   *
   * 移植源都跑在 Host 进程里（酷狗的 bundle 直接跑，网易云的工作线程随主入口启动，QQ 的
   * 内嵌服务在第一次问 status 时启动），所以没有独立服务要探活或重启：答案就是酷狗那一份
   * 「一直在跑」。没注册的平台则根本没有后端。
   */
  async function localServiceStatus(provider) {
    if (isKugou(provider)) {
      const status = await kugouServiceStatus(provider)
      return {
        available: true,
        failed: status.running !== true && status.error !== null,
        error: status.error ?? null,
        restarting: false,
      }
    }
    if (!isOnlineSource(provider)) return { available: false, failed: false, error: null, restarting: false }
    return { available: true, failed: false, error: null, restarting: false }
  }

  async function restartLocalService(provider) {
    if (isKugou(provider)) return await restartKugouService(provider)
    // 进程内音源没有可重启的东西：原样回答同一份状态。
    return await localServiceStatus(provider)
  }

  return { isOnlineSource, supportsQrLogin, localServiceStatus, restartLocalService }
}
