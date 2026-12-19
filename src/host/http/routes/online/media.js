/**
 * ReplayGain、副歌位置、播客、码率、上报与可播性检查。
 */
import { createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { fail, readJson, sendJson } from '../../http.js'
import { isAllowedCoverUrl } from '../../url-safety.js'
import { handleLoginRoutes } from './login.js'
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

export async function handleMediaRoutes(ctx, req, res, route) {
  const { REQUIRED_DEPS, lyricRecords, mediaCache, cacheWriter, onlineFailureOf, resolveStreamInfo, serveCachedAudio, isOnlineSource, supportsQrLogin, localServiceStatus, restartLocalService, recentReports, allowPlaybackReport, loginStore, login, lyricMatchIo, ioOverride, fetchLyricSource, payloadHasWords, findMatchedLyric, settings, providerStore, accountStore, accountReads, kugouSessions, profileState, vipInfoState, vipState, invalidateProviderCaches } = ctx
  const { url, pathname, method, params } = route
    if (pathname === '/online/replaygain' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const id = (params.get('id') || '').trim()
      if (provider !== 'navidrome') {
        // A cached copy keeps the provider's gain; a miss has no platform data.
        const cached = mediaCache === undefined ? null : await mediaCache.lookup(provider, id)
        const cachedGain = cached && cached.replayGain ? cached.replayGain : null
        return ok(res, 200, {
          ok: true,
          trackGain: cachedGain ? cachedGain.trackGain ?? null : null,
          albumGain: cachedGain ? cachedGain.albumGain ?? null : null,
          trackPeak: cachedGain ? cachedGain.trackPeak ?? null : null,
          albumPeak: cachedGain ? cachedGain.albumPeak ?? null : null,
        })
      }
      if (id === '') return err(res, 400, 'BAD_REQUEST', '缺少 id')
      try {
        const session = providerStore === undefined ? {} : await providerStore.session('navidrome')
        // The session keeps the token + salt made at login (see /online/navidrome/login).
        const config = {
          server: session.server,
          username: session.username,
          token: session.token,
          salt: session.salt,
        }
        const gain = await ND.songGain(config, id)
        return ok(res, 200, {
          ok: true,
          trackGain: gain.trackGain,
          albumGain: gain.albumGain,
          trackPeak: gain.trackPeak,
          albumPeak: gain.albumPeak,
        })
      } catch (error) {
        return ok(res, 200, { ok: true, trackGain: null, albumGain: null })
      }
    }

    if (pathname === '/online/chorus' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const id = (params.get('id') || '').trim()
      if (!isOnlineSource(provider) || id === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / id')
      }
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const chorus = await omni.chorus(provider, id, { cookie })
        return ok(res, 200, { ok: true, chorus })
      } catch (error) {
        return err(res, 502, 'CHORUS_FAILED', error instanceof Error ? error.message : '副歌信息获取失败')
      }
    }

    // NetEase podcasts/radio: a plugin-side read model over the embedded API.
    // Guest can browse recommendations and free programs; the stored cookie is passed
    // through so a signed-in account can resolve paid/VIP programs as far as it is allowed.
    if (pathname === '/online/podcasts' && method === 'GET') {
      const provider = (params.get('provider') || 'netease').trim()
      if (provider !== 'netease') return err(res, 400, 'BAD_PROVIDER', '播客目前只支持网易云')
      const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
      try {
        const mode = (params.get('mode') || 'recommend').trim()
        async function read(useCookie) {
          if (mode === 'search') {
            return searchPodcasts(
              useCookie,
              params.get('q') || '',
              Number(params.get('limit')) || 20,
              Number(params.get('offset')) || 0,
            )
          }
          return { channels: await recommendPodcasts(useCookie, Number(params.get('limit')) || 30) }
        }
        let result
        try { result = await read(cookie) } catch (error) {
          // A stale signed-in cookie must not make public podcast browsing fail; retry the
          // public read as a guest. Paid programmes still require the account later.
          if (cookie === '') throw error
          result = await read('')
        }
        return ok(res, 200, { ok: true, ...result })
      } catch (error) {
        return err(res, 502, 'PODCAST_FAILED', error instanceof Error ? error.message : '播客读取失败')
      }
    }

    if (pathname === '/online/podcasts/programs' && method === 'GET') {
      const provider = (params.get('provider') || 'netease').trim()
      if (provider !== 'netease') return err(res, 400, 'BAD_PROVIDER', '播客目前只支持网易云')
      const id = (params.get('id') || '').trim()
      if (id === '') return err(res, 400, 'BAD_REQUEST', '缺少播客 id')
      const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
      try {
        let result
        try { result = await channelPrograms(cookie, id, Number(params.get('limit')) || 30, Number(params.get('offset')) || 0) } catch (error) {
          if (cookie === '') throw error
          result = await channelPrograms('', id, Number(params.get('limit')) || 30, Number(params.get('offset')) || 0)
        }
        return ok(res, 200, { ok: true, ...result })
      } catch (error) {
        return err(res, 502, 'PODCAST_FAILED', error instanceof Error ? error.message : '播客节目读取失败')
      }
    }

    if (pathname === '/online/podcasts/program' && method === 'GET') {
      const provider = (params.get('provider') || 'netease').trim()
      if (provider !== 'netease') return err(res, 400, 'BAD_PROVIDER', '播客目前只支持网易云')
      const id = (params.get('id') || '').trim()
      if (id === '') return err(res, 400, 'BAD_REQUEST', '缺少节目 id')
      const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
      try {
        let program
        try { program = await podcastProgram(cookie, id) } catch (error) {
          if (cookie === '') throw error
          program = await podcastProgram('', id)
        }
        if (program === null) return err(res, 404, 'NOT_FOUND', '没有这个节目')
        return ok(res, 200, { ok: true, program })
      } catch (error) {
        return err(res, 502, 'PODCAST_FAILED', error instanceof Error ? error.message : '播客节目读取失败')
      }
    }

    if (pathname === '/online/quality' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const id = (params.get('id') || '').trim()
      if (!isOnlineSource(provider) || id === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / id')
      }
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const config = await settings.read()
        const stream = await omni.stream(provider, id, { cookie, session }, config.onlineQuality || 'standard')
        return ok(res, 200, { ok: true, quality: stream.quality || '', playable: stream.url !== '' })
      } catch {
        // The badge is cosmetic: never surface a hard error here.
        return ok(res, 200, { ok: true, quality: '', playable: false })
      }
    }

    if (pathname === '/online/report-playback' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const provider = String(body?.provider || '')
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      const playedSeconds = Math.max(0, Number(body?.playedSeconds) || 0)
      if (playedSeconds < 30) return ok(res, 200, { ok: true, reported: false })
      if (omni.capabilities(provider)?.playbackReports !== true) {
        return ok(res, 200, { ok: true, reported: false })
      }
      if (!allowPlaybackReport()) return ok(res, 200, { ok: true, reported: false })
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        await omni.reportPlayback(provider, {
          id: String(body?.id || ''),
          title: String(body?.title || ''),
          artist: String(body?.artist || ''),
        }, {
          playedSeconds,
          totalSeconds: Number(body?.totalSeconds) || 0,
          quality: String(body?.quality || 'standard'),
        }, { cookie, session })
        return ok(res, 200, { ok: true, reported: true })
      } catch (error) {
        return err(res, 502, 'PLAYBACK_REPORT_FAILED', error instanceof Error ? error.message : '播放上报失败')
      }
    }

    if (pathname === '/online/check-playable' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const provider = String(body?.provider || '')
      const ids = Array.isArray(body?.ids)
        ? body.ids
            .map((value) => String(value))
            .filter((value) => value !== '')
            .slice(0, 60)
        : []
      if (!isOnlineSource(provider) || ids.length === 0) {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / ids')
      }
      const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
      const session = providerStore === undefined ? {} : await providerStore.session(provider)
      const config = await settings.read()
      const quality = config.onlineQuality || 'standard'
      const playable = {}
      // Small concurrency window: fast enough for a history sweep without
      // hammering the provider.
      for (let index = 0; index < ids.length; index += 6) {
        const slice = ids.slice(index, index + 6)
        await Promise.all(
          slice.map(async (id) => {
            try {
              const stream = await omni.stream(provider, id, { cookie, session }, quality)
              playable[id] = stream.url !== ''
            } catch {
              playable[id] = false
            }
          }),
        )
      }
      return ok(res, 200, { ok: true, playable })
    }

    if (await handleLoginRoutes({ isOnlineSource, supportsQrLogin, localServiceStatus, restartLocalService, login, providerStore, accountStore, accountReads }, req, res, { url, pathname, method, params })) return
  return false
}
