/**
 * 推荐 / 云盘 / 排行与探索页（Folia 的 recommendations@1、catalog@1、explore@1）。
 *
 * 两块都属「发现」：一个按平台的推荐位取，
 * 一个按上游游标分栏读；游标语义由上游自己的读取状态解释，这里只转发。
 */
import { hasMethod, foliaError } from '../errors.js'
import { exploreItemsPageOf, explorePageOf, playlistCardOf, songsOf } from '../dto.js'

export function applyDiscoveryFamily(source, ctx) {
  const { declared, sourceId, texts, PAGE_SIZE, allPages, rememberCollection, fullSongOf, currentAccountId, families } = ctx
  const { recommendations, explore: exploreCaps, catalog, library, mutations, reports } = families

  // Folia 的 getPersonalFmCatalog → 面板认的 FM 目录（模式 / 场景 / 分类）。
  const textOfValue = (dicts, value) => {
    if (value === null || value === undefined) return ''
    try {
      return dicts ? dicts.resolveText(value) : (typeof value === 'string' ? value : '')
    } catch {
      return typeof value === 'string' ? value : ''
    }
  }
  const fmCatalogOf = (value, dicts) => {
    const answer = value && typeof value === 'object' ? value : {}
    const listOf = (entries) => (Array.isArray(entries) ? entries : [])
    return {
      name: textOfValue(dicts, answer.name),
      modes: listOf(answer.modes).filter((mode) => mode && typeof mode === 'object').map((mode) => ({
        id: String(mode.id ?? ''),
        label: textOfValue(dicts, mode.label),
        keywords: listOf(mode.keywords).map((keyword) => textOfValue(dicts, keyword)).filter(Boolean),
      })),
      scenes: listOf(answer.scenes).filter((scene) => scene && typeof scene === 'object').map((scene) => ({
        id: String(scene.id ?? ''),
        category: String(scene.category ?? ''),
        label: textOfValue(dicts, scene.label),
        keywords: listOf(scene.keywords).map((keyword) => textOfValue(dicts, keyword)).filter(Boolean),
      })),
      categories: listOf(answer.categories).filter((category) => category && typeof category === 'object').map((category) => ({
        id: String(category.id ?? ''),
        label: textOfValue(dicts, category.label),
      })),
    }
  }

  if (hasMethod(recommendations, 'getDailySongs')) {
    source.dailySongs = async () => {
      try { return songsOf(await recommendations.getDailySongs(), sourceId, texts) } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (hasMethod(recommendations, 'getRecommendedCollections')) {
    source.recommendedCollections = async (ctx, limit = 30) => {
      try {
        const list = await recommendations.getRecommendedCollections(limit)
        for (const item of list ?? []) rememberCollection(item)
        return (list ?? []).map((item) => playlistCardOf(item, sourceId, texts))
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (hasMethod(recommendations, 'getPersonalFm')) {
    // 上游的电台卡（QQ 猜你喜欢）带 station；直接把 launch 原样交给 getPersonalFm，
    // 不带参数时仍是各平台自己的默认私人 FM。
    source.personalFm = async (ctx, launch = {}) => {
      try { return songsOf(await recommendations.getPersonalFm(launch ?? {}), sourceId, texts) } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (declared.historyRecommendations) {
    source.historyDates = async () => {
      try {
        const dates = await recommendations.getHistoryDates()
        return (Array.isArray(dates) ? dates : []).map((date) => String(date ?? '').trim()).filter(Boolean)
      } catch (error) { throw foliaError(error, sourceId) }
    }
    source.historySongs = async (ctx, date) => {
      const wanted = String(date ?? '').trim()
      if (wanted === '') return []
      try {
        const answered = await recommendations.getHistorySongs(wanted)
        return songsOf(answered?.items ?? answered, sourceId, texts)
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }

  if (hasMethod(recommendations, 'getPersonalFmCatalog')) {
    source.fmCatalog = async (ctx, station = '') => {
      try {
        const raw = await recommendations.getPersonalFmCatalog(station === '' ? undefined : String(station))
        return fmCatalogOf(raw, texts)
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (hasMethod(recommendations, 'getHistoryEntries')) {
    source.historyEntries = async () => {
      try {
        const entries = await recommendations.getHistoryEntries()
        return (Array.isArray(entries) ? entries : []).map((entry) => ({
          id: String(entry?.id ?? ''),
          label: textOfValue(texts, entry?.label),
        }))
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (hasMethod(recommendations, 'dislikeSong')) {
    source.dislikeSong = async (ctx, song) => {
      try { return await recommendations.dislikeSong(fullSongOf(song)) } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (hasMethod(recommendations, 'getDailyStyleGroups')) {
    source.dailyStyleGroups = async (ctx) => {
      try {
        const groups = await recommendations.getDailyStyleGroups()
        return (Array.isArray(groups) ? groups : []).map((group) => ({
          id: String(group?.id ?? ''),
          name: textOfValue(texts, group?.name ?? group?.label),
          tags: (Array.isArray(group?.tags) ? group.tags : []).map((tag) => ({
            id: String(tag?.id ?? ''),
            name: textOfValue(texts, tag?.name),
          })),
        }))
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (hasMethod(recommendations, 'getDailyStyleSongs')) {
    source.dailyStyleSongs = async (ctx) => {
      try {
        const answered = await recommendations.getDailyStyleSongs()
        return {
          songs: songsOf(answered?.songs, sourceId, texts),
          selection: answered?.selection && typeof answered.selection === 'object' ? answered.selection : null,
        }
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (hasMethod(recommendations, 'setDailyStyle')) {
    source.setDailyStyle = async (ctx, selection) => {
      try {
        await recommendations.setDailyStyle(selection ?? {})
        return true
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (hasMethod(recommendations, 'getRecommendationPreferences')) {
    source.recommendationPreferences = async (ctx, entry) => {
      try { return await recommendations.getRecommendationPreferences(entry) } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (hasMethod(recommendations, 'saveRecommendationPreferences')) {
    source.saveRecommendationPreferences = async (ctx, entry, preferences) => {
      // Folia 的 provider 只把「改动项」交给音源（QQ 的 saveQqRecommendationPreferences(changes)），
      // entry 只是宿主的入口标记，不进请求。
      try { return await recommendations.saveRecommendationPreferences(preferences) } catch (error) { throw foliaError(error, sourceId) }
    }
  }

  // ── 探索页（Folia 的 explore@1：按游标分栏读，游标由上游自己的读取状态解释） ──
  if (declared.explore) {
    source.exploreFeed = async (ctx, cursor = '', listened = []) => {
      try {
        const page = await exploreCaps.getFeed(
          typeof cursor === 'string' && cursor !== '' ? cursor : undefined,
          Array.isArray(listened) ? listened : [],
        )
        return explorePageOf(page, sourceId, texts)
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (declared.explore && hasMethod(exploreCaps, 'getSectionItems')) {
    source.exploreSectionItems = async (ctx, cursor = '') => {
      try {
        return exploreItemsPageOf(await exploreCaps.getSectionItems(String(cursor ?? '')), sourceId, texts)
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (declared.userCloud) {
    source.cloudSongs = async (ctx, page = 1) => {
      const pageNumber = Math.max(1, Number(page) || 1)
      try {
        const answered = await catalog.getCloudTracks(PAGE_SIZE, (pageNumber - 1) * PAGE_SIZE)
        return songsOf(answered?.items, sourceId, texts).map((song) => ({ ...song, variant: 'cloud' }))
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (hasMethod(library, 'getCloudCollection')) {
    source.cloudCollection = async () => {
      try {
        const answered = await library.getCloudCollection()
        return answered ? playlistCardOf(answered, sourceId, texts) : null
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (hasMethod(library, 'getListeningRankCollections')) {
    source.listeningRankCollections = async () => {
      try {
        return (await library.getListeningRankCollections() ?? []).map((item) => playlistCardOf(item, sourceId, texts))
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (declared.listeningRank) {
    source.listeningRank = async (range) => {
      try {
        // 上游按 collection.creator.id 认「这是谁的排行」；不传就抛「这条排行没点名用户」。
        const userId = await currentAccountId()
        const answered = await catalog.getListeningRankTracks(
          range === 'week' ? 'week' : 'all',
          500,
          0,
          { id: 'listeningRank', type: 'playlist', name: '', data: {}, ...(userId === '' ? {} : { creator: { id: userId } }) },
        )
        return songsOf(answered?.items, sourceId, texts).map((song) => ({
          ...song,
          listenCount: Number(song.popularity) || 0,
        }))
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }

  if (declared.playbackReports) {
    // 上游的 reports@1：canReport 先判「这首歌值不值得报」（云盘、非数字 id 不报），report 真正上报。
    source.reportPlayback = async (song, report) => {
      const target = fullSongOf(song)
      try {
        if (hasMethod(reports, 'canReport') && reports.canReport(target) !== true) return false
        await reports.report(target, report)
        return true
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }

}
