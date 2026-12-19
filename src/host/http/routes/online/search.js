/**
 * 在线搜索、歌手曲目与取流信息。
 */
import { createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { fail, readJson, sendJson } from '../../http.js'
import { isAllowedCoverUrl } from '../../url-safety.js'
import { readTrackMeta } from '../../../services/media/meta.js'
import { createCacheWriter } from '../../../services/media/cache-writer.js'
import { omni } from '../../../providers/sources/index.js'
import { resolveLegacyStream } from '../../../providers/index.js'
import * as ND from '../../../providers/navidrome.js'
import { createFoliaLoginBridge } from '../../../providers/login/folia-session.js'
import { createSourceAuthPort } from '../../../providers/login/source-auth.js'
import { loginFailureOf } from '../../../services/core/login-failure.js'
import { kugouServiceStatus, refreshKugouAccount, restartKugouService } from '../../../providers/sources/kugou-folia/status.js'
import { createAmllClient } from '../../../services/lyrics/amll.js'
import { pickBestLyricCandidate } from '../../../services/lyrics/lyrics-match.js'
import { classifyOnlineFailure } from '../../../services/playback/online-failure.js'
import { buildLyricSourceOrder, isLyricSource } from '../../../services/lyrics/lyrics-sources.js'
import { recommendPodcasts, searchPodcasts, channelPrograms, podcastProgram } from '../../../services/online/netease-podcasts.js'
import {
  buildLyricSearchQuery,
  findBestLyrics,
  linesFromLrc,
  lrcTime,
} from '../../../services/lyrics/lyrics-match-runner.js'
import {
  ONLINE_QUALITY_LADDER, ONLINE_REFERERS, ONLINE_UA, cdnFailureMessage, nextLowerOnlineQuality, onlineAudioMime, onlineLyricKey, onlineReferer, onlineSongId, peekFirstChunk, rangeStartOf, replayGainHeaders, retriableCdnStatus, sniffAudioMime, sniffFileAudioMime, writeUpstreamBody,
} from './stream.js'

function ok(res, ...args) { sendJson(res, ...args); return true }
function err(res, ...args) { fail(res, ...args); return true }

export async function handleSearchRoutes(ctx, req, res, route) {
  const { REQUIRED_DEPS, lyricRecords, mediaCache, cacheWriter, onlineFailureOf, resolveStreamInfo, serveCachedAudio, isOnlineSource, supportsQrLogin, localServiceStatus, restartLocalService, recentReports, allowPlaybackReport, loginStore, login, lyricMatchIo, ioOverride, fetchLyricSource, payloadHasWords, findMatchedLyric, settings, providerStore, accountStore, accountReads, kugouSessions, profileState, vipInfoState, vipState, invalidateProviderCaches } = ctx
  const { url, pathname, method, params } = route
    if (pathname === '/online/search' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const query = (params.get('q') || '').trim()
      const kind = (params.get('kind') || 'song').trim()
      if (!isOnlineSource(provider)) {
        return err(res, 400, 'BAD_PROVIDER', '未知平台')
      }
      if (query === '') return err(res, 400, 'NO_QUERY', '缺少搜索词')
      if (kind !== 'song' && kind !== 'album' && kind !== 'playlist') {
        return err(res, 400, 'BAD_KIND', '未知搜索种类')
      }
      try {
        var page = Math.max(1, Number(params.get('page')) || 1)
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        // Navidrome carries its server + token in the session rather than a
        // cookie, so search needs it too — without this the provider resolves
        // an empty server and every Navidrome search fails.
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        if (kind !== 'song') {
          const paged = await omni.searchCollections(provider, kind, query, { cookie, session }, page)
          return ok(res, 200, {
            ok: true,
            provider,
            query,
            kind,
            collections: paged.items,
            total: paged.total,
            page: paged.page,
            hasMore: paged.hasMore,
          })
        }
        const paged = await omni.searchPage(provider, query, { cookie, session }, page)
        return ok(res, 200, {
          ok: true,
          provider,
          query,
          kind: 'song',
          results: paged.results,
          total: paged.total,
          page: paged.page,
          hasMore: paged.hasMore === true,
        })
      } catch (error) {
        return err(
          res,
          502,
          'SEARCH_FAILED',
          error instanceof Error ? error.message : '在线搜索失败',
        )
      }
    }

    if (pathname === '/online/artist-songs' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const artist = (params.get('artist') || '').trim()
      const artistId = (params.get('artistId') || '').trim()
      const page = {
        limit: Math.max(1, Math.min(500, Number(params.get('limit')) || 200)),
        offset: Math.max(0, Number(params.get('offset')) || 0),
      }
      if (!isOnlineSource(provider)) {
        return err(res, 400, 'BAD_PROVIDER', '未知平台')
      }
      if (artist === '') return err(res, 400, 'NO_ARTIST', '缺少歌手名')
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const result = await omni.artistSongs(provider, artist, { cookie, session, artistId, page })
        // Sources that still answer one array (Bodian, Qishui) are one-shot lists.
        const songs = Array.isArray(result) ? result : (result && Array.isArray(result.songs) ? result.songs : [])
        const total = Array.isArray(result) ? songs.length : Number(result && result.total) || songs.length
        const hasMore = Array.isArray(result) ? false : result.hasMore === true
        const nextOffset = Array.isArray(result)
          ? page.offset + songs.length
          : Number(result.nextOffset) || page.offset + songs.length
        return ok(res, 200, { ok: true, provider, artist, songs, total, hasMore, nextOffset })
      } catch (error) {
        return err(
          res,
          502,
          'ARTIST_FAILED',
          error instanceof Error ? error.message : '歌手歌曲获取失败',
        )
      }
    }

    // 播放前问一次：这一首歌在这个账号上会拿到整曲还是试听片段，或者根本拿不到。
    // 客户端的提示与「停/跳过」按 Folia 的规则在真正出声之前决定。
    if (pathname === '/online/stream-info' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const id = (params.get('id') || '').trim()
      if (!isOnlineSource(provider) || id === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / id')
      }
      const config = await settings.read()
      const requestedQuality = (params.get('quality') || '').trim()
      const quality = ['standard', 'high', 'lossless', 'hires'].includes(requestedQuality)
        ? requestedQuality
        : config.onlineQuality || 'standard'
      try {
        const stream = await resolveStreamInfo(provider, id, quality)
        return ok(res, 200, {
          ok: true,
          preview: stream !== null && stream.preview === true,
          // Folia 的 omni 记着试听片段在整首歌里的起点；客户端把它加进歌词时钟。
          clipStartMs: stream !== null && Number(stream.clipStartMs) > 0 ? Math.round(stream.clipStartMs) : 0,
          quality: stream !== null && typeof stream.quality === 'string' ? stream.quality : quality,
        })
      } catch (error) {
        const failure = onlineFailureOf(provider, error)
        return ok(res, 200, {
          ok: false,
          case: failure.case,
          message: error instanceof Error ? error.message : '在线播放失败',
          code: typeof error?.code === 'string' ? error.code : '',
          status: Number(error?.status) || 0,
          retryAfterMs: Number(error?.retryAfterMs) || 0,
        })
      }
    }

  return false
}
