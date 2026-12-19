/**
 * 在线歌曲信息与歌词：取词、最佳匹配、记录读写与导入。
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
import { resolveOnlineLyric } from '../../../app/online-lyric-resolver.js'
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

export async function handleLyricsRoutes(ctx, req, res, route) {
  const { REQUIRED_DEPS, lyricRecords, mediaCache, cacheWriter, onlineFailureOf, resolveStreamInfo, serveCachedAudio, isOnlineSource, supportsQrLogin, localServiceStatus, restartLocalService, recentReports, allowPlaybackReport, loginStore, login, lyricMatchIo, ioOverride, fetchLyricSource, payloadHasWords, findMatchedLyric, settings, providerStore, accountStore, accountReads, kugouSessions, profileState, vipInfoState, vipState, invalidateProviderCaches } = ctx
  const { url, pathname, method, params } = route
    if (pathname === '/online/info' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const id = (params.get('id') || '').trim()
      if (!isOnlineSource(provider) || id === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / id')
      }
      try {
        const cached = mediaCache === undefined ? null : await mediaCache.lookup(provider, id)
        if (cached === null) {
          return ok(res, 200, { ok: true, cached: false })
        }
        const meta = await readTrackMeta(cached.file)
        const info = {
          codec: meta.codec || '',
          sampleRate: meta.sampleRate || 0,
          bitrate: meta.bitrate || 0,
          durationSec: meta.durationSec || 0,
          size: cached.size,
          quality: cached.quality,
        }
        return ok(res, 200, { ok: true, cached: true, info })
      } catch (error) {
        return err(
          res,
          502,
          'INFO_FAILED',
          error instanceof Error ? error.message : '在线音频信息读取失败',
        )
      }
    }

    if (pathname === '/online/lyric' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const id = (params.get('id') || '').trim()
      if (!isOnlineSource(provider) || id === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / id')
      }
      try {
        // Folia's `resolveOnlineLyrics`: the song's own record wins over anything the
        // platform would answer now — an imported lyric, a matched override, an
        // "instrumental" verdict, then the platform lyric cached by the last play.
        // 解析顺序（记录 > 导入 > 匹配 > 缓存 > 平台）在 app/online-lyric-resolver.js。
        return ok(res, 200, await resolveOnlineLyric(
          { lyricRecords, providerStore, omni, fetchLyricSource, payloadHasWords, onlineLyricKey },
          { provider, id },
        ))
      } catch (error) {
        return err(
          res,
          502,
          'LYRIC_FAILED',
          error instanceof Error ? error.message : '在线歌词获取失败',
        )
      }
    }

    // Folia's `autoUseBestLyric`: the platform's own lyric is on screen, line-level,
    // and another source may have the same song word-by-word. Asked after the lyric is
    // shown (never in front of playback), and cached per track so a replay does not
    // search again.
    if (pathname === '/online/best-lyric' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const id = (params.get('id') || '').trim()
      if (!isOnlineSource(provider) || id === '') return err(res, 400, 'BAD_REQUEST', '缺少 provider / id')
      // Without a title there is nothing to search for, so the answer says nothing about
      // this track: it must not be cached (a miss cached here would hide the real answer
      // for a day once the client had the metadata).
      const matchable = (params.get('title') || '').trim() !== ''
      try {
        const matched = await findMatchedLyric(provider, id, params)
        const match =
          matched === null
            ? null
            : {
                source: matched.source,
                id: String(matched.id ?? ''),
                score: Number(matched.score) || 0,
                wordLevel: matched.wordLevel === true,
                isPureMusic: matched.isPureMusic === true,
                lrc:
                  typeof matched.lrc === 'string' && matched.lrc !== ''
                    ? matched.lrc
                    : matched.lyrics.map((line) => lrcTime(line.t) + String(line.text ?? '')).join('\n'),
                translation: matched.translation || '',
                romaji: matched.romaji || '',
                lines: matched.lyrics,
                raw: matched.raw ?? null,
              }
        // With `persist`, the upgrade is remembered the way Folia stores
        // `onlineOverrideLyrics`: next play reads it from the song's record, not the network.
        // A match from the song's own platform is not an override — its lyric is cached by
        // /online/lyric already, so only another source is written here.
        const persist = params.get('persist') === '1'
          && matchable
          && match !== null
          && match.source !== provider
          // A line-level answer must not be remembered when word timing was asked for.
          && (params.get('requireWordLevel') !== '1' || match.wordLevel === true)
        if (persist) {
          const lyricKey = onlineLyricKey(provider, id)
          await lyricRecords.writePayload(lyricKey, {
            text: match.lrc,
            formatHint: '',
            translation: match.translation,
            romaji: match.romaji,
            lines: match.lines,
            wordLevel: match.wordLevel,
            raw: match.raw,
          })
          await lyricRecords.patch(lyricKey, {
            source: 'online',
            matched: {
              source: match.source,
              id: match.id,
              wordLevel: match.wordLevel,
              isPureMusic: match.isPureMusic,
              at: Date.now(),
            },
            autoMatched: { at: Date.now(), pure: false },
          })
        }
        return ok(res, 200, { ok: true, match, persisted: persist })
      } catch (error) {
        return err(res, 502, 'BEST_LYRIC_FAILED', error instanceof Error ? error.message : '逐字歌词检索失败')
      }
    }

    // Folia's OnlineLyricsState: "use the platform's lyric", "use the imported one",
    // or "this song is instrumental". One record per song, like the local one.
    if (pathname === '/online/lyric-state' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const id = (params.get('id') || '').trim()
      if (!isOnlineSource(provider) || id === '') return err(res, 400, 'BAD_REQUEST', '缺少 provider / id')
      const record = await lyricRecords.get(onlineLyricKey(provider, id))
      return ok(res, 200, {
        ok: true,
        source: record?.source ?? null,
        imported: record?.imported?.name ?? '',
        pureMusic: record?.pureMusic === true,
      })
    }

    if (pathname === '/online/lyric-choice' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const provider = String(body?.provider ?? '').trim()
      const id = String(body?.id ?? '').trim()
      if (!isOnlineSource(provider) || id === '') return err(res, 400, 'BAD_REQUEST', '缺少 provider / id')
      const lyricKey = onlineLyricKey(provider, id)
      const requested = body?.source === null || body?.source === undefined || body?.source === 'auto'
        ? null
        : String(body.source)
      if (requested !== null && requested !== 'online' && requested !== 'imported') {
        return err(res, 400, 'BAD_SOURCE', '未知的歌词来源')
      }
      if (requested === 'imported') {
        const payload = await lyricRecords.readPayload(lyricKey)
        if (payload === null) return err(res, 400, 'NO_IMPORTED', '还没有导入歌词')
      }
      if (body?.pureMusic === true) {
        await lyricRecords.clearPayload?.(lyricKey)
        await lyricRecords.patch(lyricKey, {
          pureMusic: true,
          markedPureMusic: true,
          source: 'online',
          matched: null,
        })
      } else {
        await lyricRecords.patch(lyricKey, {
          source: requested,
          ...(requested === null ? {} : { pureMusic: false, markedPureMusic: false }),
        })
      }
      return ok(res, 200, { ok: true, source: requested, pureMusic: body?.pureMusic === true })
    }

    if (pathname === '/online/lyric-import' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const provider = String(body?.provider ?? '').trim()
      const id = String(body?.id ?? '').trim()
      if (!isOnlineSource(provider) || id === '') return err(res, 400, 'BAD_REQUEST', '缺少 provider / id')
      const text = typeof body?.text === 'string' ? body.text : ''
      if (text.trim() === '') return err(res, 400, 'EMPTY', '歌词为空')
      const lyricKey = onlineLyricKey(provider, id)
      const payload = await lyricRecords.writePayload(lyricKey, {
        text,
        formatHint: typeof body?.formatHint === 'string' ? body.formatHint : '',
      })
      if (payload === null) return err(res, 400, 'EMPTY', '歌词为空')
      await lyricRecords.patch(lyricKey, {
        source: 'imported',
        imported: { name: typeof body?.name === 'string' ? body.name : '', at: Date.now() },
        pureMusic: false,
        markedPureMusic: false,
      })
      return ok(res, 200, { ok: true, source: 'imported' })
    }

    // The platform's own ReplayGain. Folia reads it for Navidrome only; the Chinese
    // platforms carry none, so the balance falls back to its own readings there.
  return false
}
