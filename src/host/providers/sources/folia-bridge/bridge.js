/**
 * 一个 Folia 音源定义 → 本插件的在线源对象（四个平台共用）。
 *
 * 上游定义的能力族是「有什么就实现什么」；这里逐族接成本插件的 source 契约，缺的方法不出现，
 * 能力表也就跟着是 false（声明与实现同源，不会出现「声明了但没有入口」）。
 * 平台差异只留在三处：sourceId、质量档、以及各平台自己的 DTO 字段名（已在上游归一化过）。
 *
 * @module dsh-music-panel/sources/folia-bridge/bridge
 */
import { capabilities as buildCapabilities } from '../../../services/core/contract.js'
import { MusicError } from '../../../services/core/errors.js'
import { albumCardOf, artistCardOf, exploreItemsPageOf, explorePageOf, playlistCardOf, playlistRowOf, searchPageOf, songOf, songsOf, songsPageOf } from './dto.js'
import { foliaError, hasMethod } from './errors.js'
import { declaredCapabilities } from './capabilities.js'
import { applyAuthFamily } from './families/auth.js'
import { applyDiscoveryFamily } from './families/discovery.js'
import { applyLibraryFamily } from './families/library.js'
import { applyPlaybackFamily } from './families/playback.js'
import { applySongsFamily } from './families/songs.js'
import { applySearchFamily } from './families/search.js'
import { PAGE_SIZE } from './state.js'
import { createBridgeState } from './state.js'
import { resolveSourceLyrics } from '../../../services/lyrics/folia-lyrics-source.js'

const unavailable = (sourceId, what) => {
  throw new MusicError('这个音源不支持 ' + what, { code: 'unavailable', sourceId })
}

/** FoliaText → 当前语言的字符串（上游的 label 可能已经是字符串）。 */
const textOfValue = (texts, value) => {
  if (value === null || value === undefined) return ''
  try {
    return texts ? texts.resolveText(value) : (typeof value === 'string' ? value : '')
  } catch {
    return typeof value === 'string' ? value : ''
  }
}

/** Folia 的 getPersonalFmCatalog → 面板认的 FM 目录（模式 / 场景 / 分类）。 */
const fmCatalogOf = (value, texts) => {
  const answer = value && typeof value === 'object' ? value : {}
  const listOf = (entries) => (Array.isArray(entries) ? entries : [])
  return {
    name: textOfValue(texts, answer.name),
    modes: listOf(answer.modes).filter((mode) => mode && typeof mode === 'object').map((mode) => ({
      id: String(mode.id ?? ''),
      label: textOfValue(texts, mode.label),
      keywords: listOf(mode.keywords).map((keyword) => textOfValue(texts, keyword)).filter(Boolean),
    })),
    scenes: listOf(answer.scenes).filter((scene) => scene && typeof scene === 'object').map((scene) => ({
      id: String(scene.id ?? ''),
      category: String(scene.category ?? ''),
      label: textOfValue(texts, scene.label),
      keywords: listOf(scene.keywords).map((keyword) => textOfValue(texts, keyword)).filter(Boolean),
    })),
    categories: listOf(answer.categories).filter((category) => category && typeof category === 'object').map((category) => ({
      id: String(category.id ?? ''),
      label: textOfValue(texts, category.label),
    })),
  }
}

export function createFoliaSource(options) {
  const { definition, sourceId, texts } = options
  const caps = definition?.capabilities ?? {}
  const search = caps['search@1']
  const songsFamily = caps['songs@1']
  const playback = caps['playback.audio@1']
  const lyrics = caps['lyrics@1']
  const auth = caps['auth@1']
  const library = caps['library@1']
  const catalog = caps['catalog@1']
  const recommendations = caps['recommendations@1']
  const exploreCaps = caps['explore@1']
  const mutations = caps['mutations@1']
  const reports = caps['reports@1']
  const canAddToPlaylist = mutations && hasMethod(mutations, 'canAddToPlaylist')
    ? mutations.canAddToPlaylist.bind(mutations)
    : null

  // 集合 / 账号 / 侧车 / 翻页兜底在 folia-bridge/state.js。
  const state = createBridgeState({ sourceId })
  const { rememberCollection, collectionOf, foliaSongOf, fullSongOf, rememberAccount, allPages } = state

  // 能力声明表在 folia-bridge/capabilities.js（纯函数，声明与实现同源）。
  const declared = declaredCapabilities(caps)

  const source = {
    id: sourceId,
    kind: 'online',
    // 标记：登录态在这个移植源自己的存储里，不在旧 sessions.json 里（/online/providers 据此核对）。
    folia: true,
    displayName: options.displayName ?? definition?.displayName ?? sourceId,
    capabilities: buildCapabilities(declared),
    qualityLevels: Array.isArray(options.qualityLevels) ? options.qualityLevels.slice() : ['original'],
    loginMethods: declared.loginQr ? ['qr'] : [],
    availability: () => (typeof definition?.getAvailability === 'function' ? definition.getAvailability() : { configured: true }),
    requiresAccount: false,
    requiresVip: () => null,
  }

  /**
   * 当前登录账号的 id。桥只在「本进程问过一次登录态」之后才知道它：冷启动后第一次点
   * 「我的歌单 / 我喜欢的音乐」拿到的是空串，直接按 undefined 交给上游，得到的是
   * `Invalid NetEase id: undefined` 这种看不懂的协议错。
   *
   * 上游的 route 层会替调用方把「自己」填进 selfParam；这里补上同一步：问一次登录态，
   * 顺手把 id 记进桥状态。
   *
   * 三种结果：知道 id 就给；这个源有登录概念但当前没人登录 → 抛 auth-required（界面该走
   * 「请重新登录」，不是一个协议错误）；这个源根本没有登录能力 → 回空串，交给上游自己处理，
   * 不替它决定。
   */
  async function currentAccountId() {
    const known = state.getAccountId()
    if (typeof known === 'string' && known !== '') return known
    if (typeof source.profile !== 'function') return ''
    let profile = null
    try { profile = await source.profile() } catch { profile = null }
    const id = profile !== null && profile !== undefined ? String(profile.accountId ?? '') : ''
    if (id !== '') return id
    throw new MusicError('需要先登录 ' + sourceId + ' 账号', { code: 'auth-required', sourceId })
  }

  // ── 搜索与目录 ─────────────────────────────────────────────────────────
  applySearchFamily(source, { declared, search, catalog, sourceId, texts, PAGE_SIZE, allPages, rememberCollection })
  // 各能力族共用的一包东西：能力对象、桥状态、共用件。族文件按需解构，不传整个闭包。
  const familyCtx = {
    declared,
    state,
    sourceId,
    texts,
    PAGE_SIZE,
    allPages,
    rememberCollection,
    collectionOf,
    foliaSongOf,
    fullSongOf,
    rememberAccount,
    currentAccountId,
    canAddToPlaylist,
    families: { search, songs: songsFamily, playback, lyrics, auth, library, catalog, recommendations, explore: exploreCaps, mutations, reports },
  }

  // ── 歌单与喜欢 ─────────────────────────────────────────────────────────
  applyLibraryFamily(source, familyCtx)

  // ── 歌曲族（Folia songs@1）：详情 / 可用性 / 替换 / 原页面 / 曲库引用 ──────
  applySongsFamily(source, familyCtx)

  // ── 推荐 / 云盘 / 排行 / 探索页 ──────────────────────────────────────
  applyDiscoveryFamily(source, familyCtx)
  // ── 播放与歌词 ─────────────────────────────────────────────────────────
  applyPlaybackFamily(source, { declared, playback, lyrics, sourceId, fullSongOf })

  // ── 登录与账号 ─────────────────────────────────────────────────────────
  applyAuthFamily(source, familyCtx)

  // 平台自己的失败说法（Folia 音源定义的 describeFailure）：宿主据此分情况提示。
  if (typeof definition.describeFailure === 'function') {
    source.describeFailure = (operation, error) => {
      try { return definition.describeFailure(operation, error) ?? null } catch { return null }
    }
  }

  return source
}

export { PAGE_SIZE } from './state.js'
