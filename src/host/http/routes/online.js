/**
 * The `/online/*` HTTP surface.
 *
 * Moved verbatim out of `lib/routes.js` so online work no longer touches the
 * local-library routes. Each branch still ends with a bare `return`: the caller
 * has already been answered, so `handle` only reports whether it matched.
 *
 * Everything online-specific lives here: the upstream user agent, per-provider
 * referers, and the wire-shape helper the client relies on.
 *
 * @module dsh-music-panel/routes/online
 */

import { createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { fail, readJson, sendJson } from '../http.js'
import { isAllowedCoverUrl } from '../url-safety.js'
import { readTrackMeta } from '../../services/media/meta.js'
import { createCacheWriter } from '../../services/media/cache-writer.js'
import { omni } from '../../providers/sources/index.js'
import { resolveLegacyStream } from '../../providers/index.js'
import * as ND from '../../providers/navidrome.js'
import { createFoliaLoginBridge } from '../../providers/login/folia-session.js'
import { createSourceAuthPort } from '../../providers/login/source-auth.js'
import { loginFailureOf } from '../../services/core/login-failure.js'
import { refreshKugouAccount } from '../../providers/sources/kugou-folia/status.js'
import { createServiceStatus } from './online/service-status.js'
import { createStreamUrlCache } from './online/stream-cache.js'
import { createReportGate } from './online/report-gate.js'
import { createAmllClient } from '../../services/lyrics/amll.js'
import { pickBestLyricCandidate } from '../../services/lyrics/lyrics-match.js'
import { classifyOnlineFailure } from '../../services/playback/online-failure.js'
import { buildLyricSourceOrder, isLyricSource } from '../../services/lyrics/lyrics-sources.js'
import { recommendPodcasts, searchPodcasts, channelPrograms, podcastProgram } from '../../services/online/netease-podcasts.js'
import {
  buildLyricSearchQuery,
  findBestLyrics,
  linesFromLrc,
  lrcTime,
} from '../../services/lyrics/lyrics-match-runner.js'
import { handleSearchRoutes } from './online/search.js'
import { handleStreamingRoutes } from './online/streaming.js'
import { handleLyricsRoutes } from './online/lyrics.js'
import { handleMediaRoutes } from './online/media.js'
import { handleDiscoverRoutes } from './online/discover.js'
import { handleLibraryRoutes } from './online/library.js'
import { handleCoversRoutes } from './online/covers.js'
import { handleCacheRoutes } from './online/cache.js'
import {
  ONLINE_QUALITY_LADDER, ONLINE_REFERERS, ONLINE_UA, cdnFailureMessage, nextLowerOnlineQuality, onlineAudioMime, onlineLyricKey, onlineReferer, onlineSongId, peekFirstChunk, rangeStartOf, replayGainHeaders, retriableCdnStatus, sniffAudioMime, sniffFileAudioMime, writeUpstreamBody,
} from './online/stream.js'


/**
 * @param {{
 *   providerStore: object,
 *   kugouSessions: object,
 *   lyricState?: object,
 *   profileState: (provider: string) => Promise<object | null>,
 *   vipInfoState: (provider: string) => Promise<{ vip: unknown, expiresAt: string }>,
 *   vipState: (provider: string) => Promise<unknown>,
 *   invalidateProviderCaches: (provider: string) => void,
 * }} deps
 */
export function createOnlineRoutes(deps) {
  // These are used without guards inside the handlers; a missing one used to fail
  // silently as a 502 at request time instead of loudly at wiring time.
  const REQUIRED_DEPS = ['settings', 'profileState', 'vipInfoState', 'vipState', 'invalidateProviderCaches']
  for (const key of REQUIRED_DEPS) {
    if (deps[key] === undefined) throw new Error(`createOnlineRoutes is missing dependency: ${key}`)
  }

  const { settings, providerStore, accountStore, accountReads, kugouSessions, profileState, vipInfoState, vipState, invalidateProviderCaches } =
    deps
  // 诊断日志（可选）：失败分类是「为什么这首放不了」的结论，落一行在这里最省事。
  const diag = deps.diag ?? null
  const onlineLog = diag !== null && typeof diag.child === 'function' ? diag.child('Music:Online') : null
  // The per-song lyric record shared with local files. Optional so a test can drive the
  // routes without one; nothing is remembered then.
  const lyricRecords = deps.lyricState ?? {
    get: async () => null,
    readPayload: async () => null,
    writePayload: async () => null,
    patch: async () => null,
    clearPayload: async () => {},
  }
  // Folia's media cache: written only after a full play, read before the provider is asked.
  const mediaCache = deps.mediaCache
  const cacheWriter = mediaCache === undefined
    ? null
    : createCacheWriter({
        mediaCache,
        omni,
        providerStore,
        isAllowedCoverUrl,
        userAgent: ONLINE_UA,
        refererFor: onlineReferer,
      })

  // CDN 地址缓存（几分钟、按歌按音质）：读写与过期判断都在 online/stream-cache.js。
  const streamCache = createStreamUrlCache()

  /**
   * 一次取流失败按 Folia 的 failure case 分类：先问音源自己的 describeFailure（平台状态码的意思只有它知道），
   * 再按共用规则（错误码 / HTTP 状态 / 限流）落到一种情况。
   */
  function onlineFailureOf(provider, error) {
    let detail = null
    try {
      detail = typeof omni.describeFailure === 'function'
        ? omni.describeFailure(provider, 'audio', error?.cause ?? error)
        : null
    } catch {
      detail = null
    }
    const failure = classifyOnlineFailure({
      detail,
      errorCode: typeof error?.code === 'string' ? error.code : '',
      status: Number(error?.status) || 0,
      retryAfterMs: Number(error?.retryAfterMs) || 0,
    })
    // case 是界面标题与「停 / 跳过」的依据，也是 agent 定位的入口：一次失败一行，别只回给前端。
    onlineLog?.error('在线请求失败', error, {
      provider,
      case: failure.case,
      code: typeof error?.code === 'string' ? error.code : '',
      status: Number(error?.status) || 0,
    })
    return failure
  }

  /** 解决一次取流（不转发字节），供「播放前问一次」的 /online/stream-info 使用。 */
  async function resolveStreamInfo(provider, id, quality) {
    const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
    const session = providerStore === undefined ? {} : await providerStore.session(provider)
    // The same level the stream route asks at: the preferred one, clamped to the levels the
    // source lists (Folia's omni.resolveAudioQuality).
    const level = omni.qualityFor(provider, quality)
    const cached = streamCache.get(provider, id, level)
    if (cached !== null) return cached
    const stream = await omni.stream(provider, id, { cookie, session }, level)
    streamCache.remember(provider, id, level, stream)
    return stream
  }

  /**
   * Serve one song from Folia's media cache. A copy of another quality is passed over unless
   * `anyQuality` is set (the "no URL at all" fallback). Returns false when nothing is served.
   */
  async function serveCachedAudio(req, res, provider, id, options = {}) {
    if (mediaCache === undefined) return false
    if (cacheWriter !== null && cacheWriter.isDistrusted(provider, id)) return false
    const quality = typeof options.quality === 'string' && options.quality !== '' ? options.quality : ''
    const cached = await mediaCache.lookup(provider, id)
    if (cached === null) return false
    if (options.anyQuality !== true && cached.quality !== '' && quality !== '' && cached.quality !== quality) {
      return false
    }
    void mediaCache.touch(provider, id)
    if (cacheWriter !== null) cacheWriter.noteStream(provider, id, { preview: false })
    const rangeHeader = req.headers.range
    const cachedMime = await sniffFileAudioMime(cached.file)
    const baseHeaders = {
      'content-type': cachedMime || cached.mime,
      'accept-ranges': 'bytes',
      'cache-control': 'public, max-age=604800',
      // A cached lossless copy is as large as the stream it came from, and the desktop
      // shell strips content-length on the way to the renderer. The custom header is the
      // one a player can still size a file by (see streaming.js for the same reason).
      'x-music-total-bytes': String(cached.size),
    }
    // The level the copy really is, so the player shows what plays rather than what was asked.
    if (typeof cached.quality === 'string' && cached.quality !== '') baseHeaders['x-music-quality'] = cached.quality
    if (options.anyQuality === true) baseHeaders['x-music-cache-fallback'] = '1'
    Object.assign(baseHeaders, replayGainHeaders(cached.replayGain))
    if (typeof rangeHeader === 'string' && rangeHeader !== '') {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
      let start = 0
      let end = cached.size - 1
      if (match !== null) {
        if (match[1] !== '') start = Number.parseInt(match[1], 10)
        if (match[2] !== '') end = Number.parseInt(match[2], 10)
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= cached.size) {
        res.writeHead(416, { 'content-range': 'bytes */' + cached.size })
        res.end()
        return true
      }
      end = Math.min(end, cached.size - 1)
      const length = end - start + 1
      res.writeHead(206, {
        ...baseHeaders,
        'content-length': length,
        'content-range': 'bytes ' + start + '-' + end + '/' + cached.size,
      })
      if (req.method === 'HEAD') {
        res.end()
        return true
      }
      createReadStream(cached.file, { start, end }).pipe(res)
      return true
    }
    res.writeHead(200, { ...baseHeaders, 'content-length': cached.size })
    if (req.method === 'HEAD') {
      res.end()
      return true
    }
    createReadStream(cached.file).pipe(res)
    return true
  }

  // 注册表查询（谁是在线源 / 谁支持扫码）与后端状态在 online/service-status.js。
  const serviceStatus = createServiceStatus({ omni })
  const { isOnlineSource, supportsQrLogin, localServiceStatus, restartLocalService } = serviceStatus

  // 播放上报的限流闸在 online/report-gate.js（两道：每小时 60 次、两次至少 5 秒）。
  const reportGate = createReportGate()
  const recentReports = reportGate.stamps
  const allowPlaybackReport = reportGate.allow

  // QR sign-in goes through the shared state machine; persistence still writes the
  // legacy provider store, so the rest of the plugin keeps reading one source.
  // The adapter is resolved from the registry at start time: platforms registered
  // after the routes were built (Bodian) are still found.
  const loginStore = {
    save: async (id, credentials, user) => {
      if (providerStore !== undefined) {
        await providerStore.setLogin(id, {
          ...credentials,
          ...(user !== null && user.nickname !== '' ? { nickname: user.nickname } : {}),
        })
      }
      invalidateProviderCaches(id)
      // A sign-in is the best moment to read the account; the client does not
      // wait for it, and the snapshot is shown on the next providers read.
      if (accountReads !== undefined) void accountReads.read(id, 'sign-in')
    },
    clear: async (id) => {
      if (providerStore !== undefined) await providerStore.clear(id)
      if (accountReads !== undefined) await accountReads.signOut(id)
      invalidateProviderCaches(id)
    },
  }
  // Folia 的会话控制器负责开始/轮询/TTL/取消；插件只提供音源 auth 端口和落盘。
  const login = createFoliaLoginBridge({
    auth: createSourceAuthPort({
      omni,
      getSession: async (id) => (providerStore === undefined ? {} : await providerStore.session(id)),
    }),
    store: loginStore,
    onConfirmed: async ({ providerId }) => {
      let user = null
      try { user = await omni.profile(providerId) } catch { user = null }
      await loginStore.save(providerId, {}, user)
      return true
    },
    logout: async (id) => {
      if (typeof omni.logout === 'function') await omni.logout(id)
    },
    log: () => {},
  })

  /**
   * The I/O `findBestLyrics` runs on. Production reads the source registry and the AMLL
   * client; `deps.lyricMatchIo` replaces any of the three callbacks so the route can be
   * driven without the network (each one is Folia's own query/fetch question).
   */
  const lyricMatchIo =
    deps.lyricMatchIo !== undefined && deps.lyricMatchIo !== null && typeof deps.lyricMatchIo === 'object'
      ? deps.lyricMatchIo
      : null
  function ioOverride(name) {
    if (lyricMatchIo === null || typeof lyricMatchIo[name] !== 'function') return null
    return lyricMatchIo[name]
  }

  /**
   * Fetch one source's lyric in the shape the match runner and the payload repair
   * share. The provider's own cookie/session is used; without one, Kugou/KRC would
   * silently fall back to line-level LRC.
   */
  async function fetchLyricSource(sourceId, sourceSongId) {
    const override = ioOverride('fetchLyric')
    if (override !== null) return await override(sourceId, sourceSongId)
    const cookie = providerStore === undefined ? '' : await providerStore.cookie(sourceId)
    const session = providerStore === undefined ? {} : await providerStore.session(sourceId)
    const got = await omni.lyric(sourceId, sourceSongId, { cookie, session })
    if (got === null) return null
    const lines = Array.isArray(got.lines) && got.lines.length > 0 ? got.lines : linesFromLrc(got.lrc)
    if (lines.length === 0) return null
    return {
      lines,
      lrc: got.lrc || '',
      translation: got.translation || '',
      romaji: got.romaji || '',
      ...(got.raw ? { raw: got.raw } : {}),
    }
  }

  /** True when a cached payload really carries word timings, not just line text. */
  function payloadHasWords(payload) {
    return payload !== null
      && typeof payload === 'object'
      && Array.isArray(payload.lines)
      && payload.lines.some((line) => line && Array.isArray(line.words) && line.words.length > 0)
  }

  /**
   * The best lyric another source has for this track, in Folia's auto-match order:
   * the listener's preferred source first, then the registry order; a word-level match
   * outranks every line-level one. Shared by "the platform has none" and the
   * `/online/best-lyric` upgrade, so both ask the same question the same way.
   *
   * AMLL keeps its lyrics under NetEase / QQ song ids. For a track of one of those two
   * the id is in hand; any other platform's track asks NetEase first, exactly as Folia's
   * matcher does, and only when the pick reaches the AMLL step.
   */
  async function findMatchedLyric(provider, id, params) {
    const title = (params.get('title') || '').trim()
    if (title === '') return null
    const wantedTrack = {
      title,
      artist: (params.get('artist') || '').trim(),
      album: (params.get('album') || '').trim(),
      durationMs: Number(params.get('duration')) > 0 ? Number(params.get('duration')) * 1000 : 0,
    }
    const preferred = String(params.get('preferred') || '').trim() || undefined
    // Folia's `keepProviderWordTiming` asks the preferred source alone for word timing.
    const only = String(params.get('only') || '').trim()
    const searchOverride = ioOverride('search')
    const fetchAmllOverride = ioOverride('fetchAmll')
    // The AMLL client is only built when nothing injects it: a test that injects all three
    // must not construct (or ever call) the real one.
    const amll = fetchAmllOverride === null ? createAmllClient() : null
    const search = searchOverride ?? (async (sourceId, query, limit) => {
      const paged = await omni.searchPage(sourceId, query, {}, 1)
      return (Array.isArray(paged.results) ? paged.results : []).slice(0, limit).map((song) => ({
        id: song.id,
        title: song.title,
        artist: song.artist,
        album: song.album,
        coverUrl: song.coverUrl || song.cover || '',
        durationMs: Number(song.durationMs) || (Number(song.durationSec) || 0) * 1000,
      }))
    })
    try {
      return await findBestLyrics(wantedTrack, {
        // Folia keeps the song's own platform in the order: a word-level own lyric can win.
        order: only !== '' && isLyricSource(only)
          ? [only]
          : buildLyricSourceOrder(preferred).map((source) => source.id),
        search,
        fetchLyric: fetchLyricSource,
        fetchAmll: fetchAmllOverride ?? ((platform, musicId) => amll.fetchLyrics(platform, musicId)),
        // A song its own platform lists under another name (the original title beside a
        // translated one), or an artist the sources spell differently: one more pass when
        // the first found no word-level lyric (Folia's lyric aliases).
        searchAlias: async () => await omni.lyricSearchAlias(provider, id),
        alternateArtist: async () => await omni.alternateArtistName(provider, id),
        resolveAmllIds: async () => {
          if (provider === 'netease') return { neteaseId: id }
          if (provider === 'qq') return { qqId: id }
          const query = buildLyricSearchQuery(wantedTrack)
          if (query === '') return {}
          try {
            const songs = await search('netease', query, 10)
            const best = pickBestLyricCandidate(wantedTrack, songs)
            return best === null ? {} : { neteaseId: String(best.candidate.id) }
          } catch {
            return {}
          }
        },
      })
    } catch (error) {
      return null
    }
  }

  const onlineCtx = { getHandle: function () { return handle }, REQUIRED_DEPS, lyricRecords, mediaCache, cacheWriter, streamCache, onlineFailureOf, resolveStreamInfo, serveCachedAudio, isOnlineSource, supportsQrLogin, localServiceStatus, restartLocalService, recentReports, allowPlaybackReport, loginStore, login, lyricMatchIo, ioOverride, fetchLyricSource, payloadHasWords, findMatchedLyric, settings, providerStore, accountStore, accountReads, kugouSessions, profileState, vipInfoState, vipState, invalidateProviderCaches }

  const handle = async function handle(req, res, ctx) {
    const { url, pathname, method, params } = ctx

      if (await handleSearchRoutes(onlineCtx, req, res, { url, pathname, method, params })) return
      if (await handleStreamingRoutes(onlineCtx, req, res, { url, pathname, method, params })) return
      if (await handleLyricsRoutes(onlineCtx, req, res, { url, pathname, method, params })) return
      if (await handleMediaRoutes(onlineCtx, req, res, { url, pathname, method, params })) return
      if (await handleDiscoverRoutes(onlineCtx, req, res, { url, pathname, method, params })) return
      if (await handleLibraryRoutes(onlineCtx, req, res, { url, pathname, method, params })) return
      if (await handleCoversRoutes(onlineCtx, req, res, { url, pathname, method, params })) return
      if (await handleCacheRoutes(onlineCtx, req, res, { url, pathname, method, params })) return


    // Nothing matched: answer here instead of letting the caller write twice.
    // 前提是真的还没答过：某个子路由写完响应却返回 false 时，这里再写一次就是
    // ERR_HTTP_HEADERS_SENT（曾经一条连接刷几百行）。留一行 warn 好找出那个子路由。
    if (res.headersSent === true || res.writableEnded === true) {
      diag?.child?.('Music:Http')?.warn?.('子路由已写响应却没有声明处理', { url: String(req.url ?? ''), pathname })
      return
    }
    fail(res, 404, 'NOT_FOUND', '接口不存在')
  }
  return handle
}

export { onlineSongId, onlineLyricKey, nextLowerOnlineQuality } from './online/stream.js';
import { handleLoginRoutes } from './online/login.js'
