/**
 * 发现页：推荐、私人 FM、探索、历史与偏好。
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

export async function handleDiscoverRoutes(ctx, req, res, route) {
  const { REQUIRED_DEPS, lyricRecords, mediaCache, cacheWriter, onlineFailureOf, resolveStreamInfo, serveCachedAudio, isOnlineSource, supportsQrLogin, localServiceStatus, restartLocalService, recentReports, allowPlaybackReport, loginStore, login, lyricMatchIo, ioOverride, fetchLyricSource, payloadHasWords, findMatchedLyric, settings, providerStore, accountStore, accountReads, kugouSessions, profileState, vipInfoState, vipState, invalidateProviderCaches } = ctx
  const { url, pathname, method, params } = route
    if (pathname === '/online/discover' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      try {
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const caps = omni.capabilities(provider)
        if (caps.recommendations !== true) return ok(res, 200, { ok: true, provider, songs: [], playlists: [] })
        // Folia 的 getHomeFeed：FM / 每日推荐 / 推荐歌单三块各自成败，一块失败只让那一块为空，
        // 结果标 partial；三块都失败才算整次失败。
        const settled = await Promise.allSettled([
          omni.personalFm(provider, { cookie, session }, {}),
          omni.dailySongs(provider, { cookie, session }),
          omni.recommendedCollections(provider, { cookie, session }, 30),
        ])
        const failures = settled.filter((result) => result.status === 'rejected')
        if (failures.length === settled.length) throw failures[0].reason
        const valueOf = (result) => (result.status === 'fulfilled' ? result.value : [])
        const [personalFm, songs, playlists] = settled.map(valueOf)
        return ok(res, 200, {
          ok: true,
          provider,
          personalFm,
          songs,
          playlists,
          ...(failures.length > 0 ? { partial: true } : {}),
        })
      } catch (error) {
        return err(res, 502, 'DISCOVER_FAILED', error instanceof Error ? error.message : '推荐获取失败')
      }
    }

    if (pathname === '/online/personal-fm' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      try {
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        // 电台卡（QQ 猜你喜欢）要带自己的 station/mode/scene；普通私人 FM 不带，仍是上游默认。
        const launch = {}
        for (const key of ['station', 'mode', 'scene']) {
          const value = (params.get(key) || '').trim().slice(0, 64)
          if (value !== '') launch[key] = value
        }
        const songs = await omni.personalFm(provider, { cookie, session }, launch)
        return ok(res, 200, { ok: true, provider, songs })
      } catch (error) {
        return err(res, 502, 'FM_FAILED', error instanceof Error ? error.message : '私人 FM 获取失败')
      }
    }

    // 探索页：Folia 的 explore feed。POST 带 listened（本机记下的最近播放），GET 只带游标
    // （继续读下一栏 / 换一批）。栏目的形状、游标语义、换一批规则都由上游 provider 决定。
    if (pathname === '/online/explore' && (method === 'GET' || method === 'POST')) {
      let body = null
      if (method === 'POST') {
        try {
          body = await readJson(req)
        } catch {
          return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
        }
      }
      const provider = String((method === 'POST' ? body?.provider : params.get('provider')) ?? '').trim()
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      try {
        const caps = omni.capabilities(provider)
        if (caps.explore !== true) {
          return ok(res, 200, { ok: true, provider, sections: [], refreshReadsAnew: false })
        }
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const cursor = String((method === 'POST' ? body?.cursor : params.get('cursor')) ?? '').trim()
        // Folia 每页最多把 30 首「在这里听过的歌」交给平台；这里再兜一层上限。
        const listened = method === 'POST' && Array.isArray(body?.listened) ? body.listened.slice(0, 50) : []
        const page = await omni.exploreFeed(provider, { cookie, session }, cursor, listened)
        return ok(res, 200, { ok: true, provider, ...page })
      } catch (error) {
        return err(res, 502, 'EXPLORE_FAILED', error instanceof Error ? error.message : '探索页获取失败')
      }
    }

    // 某一栏的「更多」：游标来自该栏的 moreCursor，由上游自己的读取状态解释。
    if (pathname === '/online/explore/items' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      try {
        const caps = omni.capabilities(provider)
        if (caps.explore !== true) return ok(res, 200, { ok: true, provider, items: [] })
        const cursor = (params.get('cursor') || '').trim()
        if (cursor === '') return err(res, 400, 'BAD_CURSOR', '缺少游标')
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const page = await omni.exploreSectionItems(provider, { cookie, session }, cursor)
        return ok(res, 200, { ok: true, provider, ...page })
      } catch (error) {
        return err(res, 502, 'EXPLORE_FAILED', error instanceof Error ? error.message : '探索页栏目获取失败')
      }
    }

    // Folia 的 songs@1：单曲详情（面板的行刷新、详情卡用）。
    if (pathname === '/online/song-detail' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const id = (params.get('id') || '').trim()
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      if (id === '') return err(res, 400, 'BAD_ID', '缺少歌曲 id')
      try {
        const caps = omni.capabilities(provider)
        if (caps.songDetail !== true) return ok(res, 200, { ok: true, provider, song: null })
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const song = await omni.songDetail(provider, { cookie, session }, id)
        return ok(res, 200, { ok: true, provider, song })
      } catch (error) {
        return err(res, 502, 'SONG_DETAIL_FAILED', error instanceof Error ? error.message : '单曲详情获取失败')
      }
    }

    // Folia 的 library@1.getUserAlbums：收藏的专辑（收藏专辑页）。
    if (pathname === '/online/user-albums' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      try {
        const caps = omni.capabilities(provider)
        if (caps.userAlbums !== true) return ok(res, 200, { ok: true, provider, items: [], total: 0, hasMore: false, nextOffset: 0 })
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const page = await omni.myAlbums(provider, { cookie, session }, {
          limit: Number(params.get('limit')) || 50,
          offset: Number(params.get('offset')) || 0,
        })
        return ok(res, 200, { ok: true, provider, ...page })
      } catch (error) {
        return err(res, 502, 'USER_ALBUMS_FAILED', error instanceof Error ? error.message : '收藏专辑获取失败')
      }
    }

    // Folia 的 recommendations@1.getPersonalFmCatalog：FM 的模式 / 场景 / 分类目录。
    if (pathname === '/online/fm-catalog' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      try {
        const caps = omni.capabilities(provider)
        if (caps.personalFmModes !== true) return ok(res, 200, { ok: true, provider, name: '', modes: [], scenes: [], categories: [] })
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const catalog = await omni.fmCatalog(provider, { cookie, session }, (params.get('station') || '').trim())
        return ok(res, 200, { ok: true, provider, ...catalog })
      } catch (error) {
        return err(res, 502, 'FM_CATALOG_FAILED', error instanceof Error ? error.message : 'FM 目录获取失败')
      }
    }

    // Folia 的 recommendations@1.getHistoryEntries：日推历史日期（带文案）。
    if (pathname === '/online/history-entries' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      try {
        const caps = omni.capabilities(provider)
        if (caps.historyRecommendations !== true) return ok(res, 200, { ok: true, provider, entries: [] })
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const entries = await omni.historyEntries(provider, { cookie, session })
        return ok(res, 200, { ok: true, provider, entries })
      } catch (error) {
        return err(res, 502, 'HISTORY_ENTRIES_FAILED', error instanceof Error ? error.message : '日推历史获取失败')
      }
    }

    // Folia 的 recommendations@1.dislikeSong：不喜欢（日推/电台里换掉一首）。
    if (pathname === '/online/dislike' && method === 'POST') {
      let body = null
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const provider = String(body?.provider ?? '').trim()
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      try {
        const caps = omni.capabilities(provider)
        if (caps.recommendations !== true) return ok(res, 200, { ok: true, provider, result: null })
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const result = await omni.dislikeSong(provider, { cookie, session }, body?.song ?? body ?? {})
        return ok(res, 200, { ok: true, provider, result })
      } catch (error) {
        return err(res, 502, 'DISLIKE_FAILED', error instanceof Error ? error.message : '不喜欢失败')
      }
    }

    // Folia 的 recommendations@1 日推风格：GET 读风格组与当前风格歌曲，POST 设风格。
    if (pathname === '/online/daily-style' && (method === 'GET' || method === 'POST')) {
      let body = null
      if (method === 'POST') {
        try {
          body = await readJson(req)
        } catch {
          return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
        }
      }
      const provider = String((method === 'POST' ? body?.provider : params.get('provider')) ?? '').trim()
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      try {
        const caps = omni.capabilities(provider)
        if (caps.dailyStyleRecommendations !== true) {
          return ok(res, 200, { ok: true, provider, groups: [], songs: [], selection: null })
        }
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        if (method === 'POST') {
          await omni.setDailyStyle(provider, { cookie, session }, body?.selection ?? {})
          return ok(res, 200, { ok: true, provider, saved: true })
        }
        const [groups, picked] = await Promise.all([
          omni.dailyStyleGroups(provider, { cookie, session }),
          omni.dailyStyleSongs(provider, { cookie, session }),
        ])
        return ok(res, 200, { ok: true, provider, groups, ...picked })
      } catch (error) {
        return err(res, 502, 'DAILY_STYLE_FAILED', error instanceof Error ? error.message : '日推风格获取失败')
      }
    }

    // Folia 的 recommendations@1 推荐偏好（QQ 的「音乐偏好」）。
    if (pathname === '/online/preferences' && (method === 'GET' || method === 'POST')) {
      let body = null
      if (method === 'POST') {
        try {
          body = await readJson(req)
        } catch {
          return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
        }
      }
      const provider = String((method === 'POST' ? body?.provider : params.get('provider')) ?? '').trim()
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      try {
        const caps = omni.capabilities(provider)
        if (caps.recommendationPreferences !== true) {
          return ok(res, 200, { ok: true, provider, preferences: null })
        }
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        if (method === 'POST') {
          const saved = await omni.saveRecommendationPreferences(provider, { cookie, session }, body?.entry ?? '', body?.preferences ?? {})
          // QQ 交回 { confirmed }：确认存上才算 saved，没确认让客户端提示稍后再试。
          const confirmed = saved === true || Boolean(saved && saved.confirmed === true)
          return ok(res, 200, { ok: true, provider, saved: confirmed })
        }
        const preferences = await omni.recommendationPreferences(provider, { cookie, session }, (params.get('entry') || '').trim())
        return ok(res, 200, { ok: true, provider, preferences })
      } catch (error) {
        return err(res, 502, 'PREFERENCES_FAILED', error instanceof Error ? error.message : '推荐偏好获取失败')
      }
    }
  return false
}
