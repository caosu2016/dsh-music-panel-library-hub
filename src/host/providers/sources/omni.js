/**
 * The single facade for every source.
 *
 * Routes call this, never an adapter and never a protocol module. It does three
 * things and nothing else: resolve the source, refuse capabilities the source does
 * not declare, and normalise whatever it throws into a `MusicError` tagged with
 * the source id.
 *
 * @module dsh-music-panel/sources/omni
 */

import { allowedBy } from '../../services/core/contract.js'
import { MusicError, toMusicError } from '../../services/core/errors.js'
import { resolveAudioQuality } from './quality.js'

/**
 * 诊断日志接线。埋点放在 `dispatch` 上，因为它是所有音源调用的唯一咽喉：
 * 加一个音源方法不需要再去别处补日志，失败也不会在某个分支里悄悄消失。
 * 没接线时全部是空操作（单测与旧装配不受影响）。
 */
let diagnostics = null

/** @param {{ info: Function, warn: Function, error: Function } | null} log */
export function setOmniDiagnostics(log) {
  diagnostics = log !== null && typeof log === 'object' ? log : null
}

/**
 * 成功也要记，但只记值得查的那几种：一次成功的搜索页没人会回头看，
 * 一次成功的取流是「这首歌到底有没有拿到地址」的直接证据。
 */
const LOGGED_SUCCESS = new Set(['stream'])

/** 调用参数里能安全留下的一点点上下文（歌 id、音质），别把整个 session 写进日志。 */
function argsSummary(args) {
  const out = {}
  args.slice(0, 3).forEach((value, index) => {
    if (typeof value === 'string') out['arg' + index] = value.slice(0, 120)
    else if (typeof value === 'number') out['arg' + index] = value
    else if (value !== null && typeof value === 'object' && typeof value.quality === 'string') out.quality = value.quality
  })
  return out
}

/**
 * @param {ReturnType<import('./registry.js').createRegistry>} registry
 */
export function createOmni(registry) {
  /**
   * Folia 的 omni 在问音源之前先把偏好夹到音源声明的档位（omni.ts audioQualityFor）。
   * 宿主所有取流入口都过这一处，于是偏好、缓存档位、失败提示说的是同一档。
   */
  function qualityFor(sourceId, preference) {
    const source = registry.get(sourceId)
    if (source === null) return preference
    return resolveAudioQuality(preference, source.qualityLevels)
  }

  async function dispatch(sourceId, method, args) {
    const source = registry.get(sourceId)
    if (source === null) {
      throw new MusicError(`source is not registered: ${sourceId}`, { code: 'unavailable', sourceId })
    }
    const fn = source[method]
    if (typeof fn !== 'function') {
      throw new MusicError(`${source.displayName ?? sourceId} does not support ${method}`, {
        code: 'unavailable',
        sourceId,
      })
    }
    if (source.capabilities !== undefined && !allowedBy(source.capabilities, method)) {
      throw new MusicError(`${source.displayName ?? sourceId} does not support ${method}`, {
        code: 'unavailable',
        sourceId,
      })
    }
    const context = argsSummary(args)
    try {
      const result = await fn.apply(source, args)
      if (diagnostics !== null && LOGGED_SUCCESS.has(method)) {
        diagnostics.info('音源取流成功', {
          source: sourceId,
          method,
          ...context,
          quality: result !== null && typeof result === 'object' ? result.quality : undefined,
          preview: result !== null && typeof result === 'object' && result.preview === true,
          hasUrl: result !== null && typeof result === 'object' && typeof result.url === 'string' && result.url !== '',
        })
      }
      return result
    } catch (error) {
      const failure = toMusicError(error, sourceId)
      if (diagnostics !== null) diagnostics.error('音源调用失败：' + method, failure, { source: sourceId, method, ...context })
      throw failure
    }
  }

  const route = (method) => (sourceId, ...args) => dispatch(sourceId, method, args)

  return {
    /** Capability + identity list for the settings page. */
    summaries: () => registry.summaries(),
    capabilities: (sourceId) => registry.require(sourceId).capabilities ?? {},
    qualityLevels: (sourceId) => {
      const levels = registry.require(sourceId).qualityLevels
      return Array.isArray(levels) ? levels.slice() : []
    },
    loginMethods: (sourceId) => {
      const methods = registry.require(sourceId).loginMethods
      return Array.isArray(methods) ? methods.slice() : []
    },
    availability: (sourceId) => registry.require(sourceId).availability?.() ?? { configured: true },
    /** 平台自己的失败说法；没有这条规则的源回 null（Folia 的 describeFailure）。 */
    describeFailure(sourceId, operation, error) {
      const source = registry.get(sourceId)
      return typeof source?.describeFailure === 'function' ? source.describeFailure(operation, error) : null
    },

    // ── catalogue / search ────────────────────────────────────────────────
    search: route('search'),

    /**
     * Paged search with a fallback: sources that only implement `search` are
     * adapted, so the route does not have to know which shape a platform chose.
     */
    async searchPage(sourceId, query, ctx, page) {
      const source = registry.get(sourceId)
      if (source === null) {
        throw new MusicError(`source is not registered: ${sourceId}`, { code: 'unavailable', sourceId })
      }
      if (typeof source.searchPage === 'function') {
        return dispatch(sourceId, 'searchPage', [query, ctx, page])
      }
      const result = await dispatch(sourceId, 'search', [query, page ?? 1, ctx])
      const songs = Array.isArray(result?.songs) ? result.songs : []
      return {
        results: songs,
        total: Number(result?.total) || songs.length,
        page: Number(result?.page) || page || 1,
        hasMore: Boolean(result?.hasMore),
      }
    },

    /**
     * The search kinds a source actually implements, in Folia's order:
     * songs everywhere, albums/playlists only where the provider has a search
     * endpoint and the matching capability.
     */
    searchKinds(sourceId) {
      const source = registry.get(sourceId)
      if (source === null) return []
      const caps = source.capabilities || {}
      const kinds = []
      if (caps.search === true) kinds.push('song')
      if (caps.searchAlbums === true && typeof source.searchAlbums === 'function') kinds.push('album')
      if (caps.searchPlaylists === true && typeof source.searchPlaylists === 'function') kinds.push('playlist')
      return kinds
    },

    /** Albums or playlists from one provider; an empty page where the kind is unsupported. */
    async searchCollections(sourceId, kind, query, ctx, page) {
      const target = Math.max(1, Number(page) || 1)
      if (kind !== 'album' && kind !== 'playlist') {
        return { items: [], total: 0, page: target, hasMore: false }
      }
      if (!this.searchKinds(sourceId).includes(kind)) {
        return { items: [], total: 0, page: target, hasMore: false }
      }
      const result = await dispatch(sourceId, kind === 'album' ? 'searchAlbums' : 'searchPlaylists', [query, ctx, target])
      const items = Array.isArray(result?.items) ? result.items : []
      const total = Number(result?.total) || items.length
      const pageNumber = Number(result?.page) || target
      return { items, total, page: pageNumber, hasMore: pageNumber * 30 < total }
    },

    artistSongs: route('artistSongs'),
    albumSongs: route('albumSongs'),
    artists: route('artists'),
    albums: route('albums'),
    artistAlbums: route('artistAlbums'),
    songs: route('songs'),
    nativeSongs: route('nativeSongs'),

    // ── playlists / likes ─────────────────────────────────────────────────
    myPlaylists: route('myPlaylists'),
    playlistSongs: route('playlistSongs'),
    /**
     * A page from the provider's catalogue. Sources that still only implement the
     * legacy full read are adapted here, so callers always get the page shape.
     */
    async playlistSongsPage(sourceId, id, ctx, page) {
      const source = registry.get(sourceId)
      if (source === null) {
        throw new MusicError(`source is not registered: ${sourceId}`, { code: 'unavailable', sourceId })
      }
      if (typeof source.playlistSongsPage === 'function') {
        return dispatch(sourceId, 'playlistSongsPage', [id, ctx, page])
      }
      const full = await dispatch(sourceId, 'playlistSongs', [id, ctx])
      const songs = Array.isArray(full?.songs) ? full.songs : []
      const limit = Math.max(1, Math.min(200, Number(page?.limit) || 100))
      const offset = Math.max(0, Number(page?.offset) || 0)
      const slice = songs.slice(offset, offset + limit)
      return {
        name: full?.name || '',
        cover: full?.cover || '',
        trackCount: Number(full?.trackCount) || songs.length,
        songs: slice,
        hasMore: offset + slice.length < songs.length,
        nextOffset: offset + slice.length,
      }
    },
    liked: route('liked'),
    likedIds: route('likedIds'),
    setLiked: route('setLiked'),
    addToPlaylist: route('addToPlaylist'),
  removeFromPlaylist: route('removeFromPlaylist'),
  subscriptionStatus: route('subscriptionStatus'),
  subscribeCollection: route('subscribeCollection'),

  // ── recommendations / cloud ──────────────────────────────────────────
  dailySongs: route('dailySongs'),
  recommendedCollections: route('recommendedCollections'),
  personalFm: route('personalFm'),
  exploreFeed: route('exploreFeed'),
  exploreSectionItems: route('exploreSectionItems'),
  historyDates: route('historyDates'),
  historySongs: route('historySongs'),
  cloudSongs: route('cloudSongs'),
  cloudCollection: route('cloudCollection'),
  listeningRankCollections: route('listeningRankCollections'),
  myAlbums: route('myAlbums'),
  songDetail: route('songDetail'),
  songAvailability: route('songAvailability'),
  songReplacement: route('songReplacement'),
  songPageUrl: route('songPageUrl'),
  songCatalogRefs: route('songCatalogRefs'),
  fmCatalog: route('fmCatalog'),
  historyEntries: route('historyEntries'),
  dislikeSong: route('dislikeSong'),
  dailyStyleGroups: route('dailyStyleGroups'),
  dailyStyleSongs: route('dailyStyleSongs'),
  setDailyStyle: route('setDailyStyle'),
  recommendationPreferences: route('recommendationPreferences'),
  saveRecommendationPreferences: route('saveRecommendationPreferences'),
  createPlaylist: route('createPlaylist'),
  alternateArtistName: route('alternateArtistName'),

    // ── playback / lyrics ─────────────────────────────────────────────────
    /** The level a preference means to this source (Folia's omni.resolveAudioQuality). */
    qualityFor,
    stream(sourceId, id, ctx, quality) {
      // An omitted quality keeps the provider's own default.
      return dispatch(sourceId, 'stream', [id, ctx, quality === undefined ? undefined : qualityFor(sourceId, quality)])
    },
    lyric: route('lyric'),
    listeningRank: route('listeningRank'),
    reportPlayback: route('reportPlayback'),
    /**
     * Optional capability: a source without a chorus endpoint answers `null`
     * instead of failing, so the route stays 200 and the client just has no hook.
     */
    async chorus(sourceId, id, ctx) {
      const source = registry.get(sourceId)
      if (source === null) {
        throw new MusicError(`source is not registered: ${sourceId}`, { code: 'unavailable', sourceId })
      }
      if (typeof source.chorus !== 'function') return null
      return dispatch(sourceId, 'chorus', [id, ctx])
    },

    /**
     * The platform's other name for a song, or another spelling of its artist: used by the
     * lyric search only when nothing matched (Folia's lyric aliases). Optional, never throws.
     */
    async lyricSearchAlias(sourceId, id) {
      const source = registry.get(sourceId)
      if (source === null || typeof source.lyricSearchAlias !== 'function') return null
      try {
        return await source.lyricSearchAlias(id)
      } catch (error) {
        return null
      }
    },

    async alternateArtistName(sourceId, id) {
      const source = registry.get(sourceId)
      if (source === null || typeof source.alternateArtistName !== 'function') return null
      try {
        return await source.alternateArtistName(id)
      } catch (error) {
        return null
      }
    },

    // ── account ───────────────────────────────────────────────────────────
    vip: route('vip'),
    vipInfo: route('vipInfo'),
    profile: route('profile'),
    loginStart: route('loginStart'),
    loginStatus: route('loginStatus'),

    /**
     * 平台说「没人登录」之后清掉它自己那份凭据（Folia 的 auth@1.signInRanOut）。
     * 不是每个源都有：没有就安静地什么都不做，不走 dispatch（那不是一次失败调用）。
     */
    async signInRanOut(sourceId) {
      const source = registry.get(sourceId)
      if (source === null || typeof source.signInRanOut !== 'function') return false
      try {
        await source.signInRanOut()
        return true
      } catch {
        return false
      }
    },
    cancelLogin: route('cancelLogin'),
    logout: route('logout'),
    forgetTokens: route('forgetTokens'),
    createDevice: route('createDevice'),

    /** Synchronous helper: does this platform paywall the track? */
    requiresVip(sourceId, mediaId) {
      const source = registry.get(sourceId)
      if (source === null || typeof source.requiresVip !== 'function') return false
      try {
        return Boolean(source.requiresVip(mediaId))
      } catch {
        return false
      }
    },
  }
}
