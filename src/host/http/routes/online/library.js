/**
 * 在线媒体库：歌曲/歌手/专辑/歌单与收藏。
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

export async function handleLibraryRoutes(ctx, req, res, route) {
  const { REQUIRED_DEPS, lyricRecords, mediaCache, cacheWriter, onlineFailureOf, resolveStreamInfo, serveCachedAudio, isOnlineSource, supportsQrLogin, localServiceStatus, restartLocalService, recentReports, allowPlaybackReport, loginStore, login, lyricMatchIo, ioOverride, fetchLyricSource, payloadHasWords, findMatchedLyric, settings, providerStore, accountStore, accountReads, kugouSessions, profileState, vipInfoState, vipState, invalidateProviderCaches } = ctx
  const { url, pathname, method, params } = route
    if (pathname === '/online/cloud' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      if (!isOnlineSource(provider)) return err(res, 400, 'BAD_PROVIDER', '未知平台')
      try {
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const page = Math.max(1, Number(params.get('page')) || 1)
        const songs = await omni.cloudSongs(provider, { cookie, session }, page)
        const pageSize = provider === 'netease' ? 200 : 100
        return ok(res, 200, { ok: true, provider, page, songs, hasMore: songs.length >= pageSize })
      } catch (error) {
        return err(res, 502, 'CLOUD_FAILED', error instanceof Error ? error.message : '云盘获取失败')
      }
    }

    if (pathname === '/online/songs' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      if (!isOnlineSource(provider)) {
        return err(res, 400, 'BAD_PROVIDER', '未知平台')
      }
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const size = Number(params.get('size')) || 200
        const offset = Math.max(Number(params.get('offset')) || 0, 0)
        if (provider === 'navidrome' && session.nativeSongs === true && session.password) {
          const page = await omni.nativeSongs(provider, { session }, {
            offset,
            limit: size,
            sort: params.get('sort') || '',
            order: params.get('order') || 'asc',
          })
          return ok(res, 200, {
            ok: true,
            provider,
            native: true,
            songs: page.songs,
            total: page.total,
            offset: page.offset,
          })
        }
        const songs = await omni.songs(provider, { cookie, session }, size)
        return ok(res, 200, { ok: true, provider, native: false, songs, total: songs.length, offset: 0 })
      } catch (error) {
        return err(res, 502, 'SONGS_FAILED', error instanceof Error ? error.message : '歌曲列表获取失败')
      }
    }

    // Artist and album cards for a self-hosted library. These are lists
    // only: a row opens the shared /online/album view above, so there is no
    // provider-specific album detail path.
    if (pathname === '/online/artists' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      if (!isOnlineSource(provider)) {
        return err(res, 400, 'BAD_PROVIDER', '未知平台')
      }
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const artists = await omni.artists(provider, { cookie, session })
        return ok(res, 200, { ok: true, provider, artists })
      } catch (error) {
        return err(res, 502, 'ARTISTS_FAILED', error instanceof Error ? error.message : '歌手列表获取失败')
      }
    }

    if (pathname === '/online/albums' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      if (!isOnlineSource(provider)) {
        return err(res, 400, 'BAD_PROVIDER', '未知平台')
      }
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const size = Number(params.get('size')) || 200
        const albums = await omni.albums(provider, { cookie, session }, size)
        return ok(res, 200, { ok: true, provider, albums })
      } catch (error) {
        return err(res, 502, 'ALBUMS_FAILED', error instanceof Error ? error.message : '专辑列表获取失败')
      }
    }

    if (pathname === '/online/artist' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const id = (params.get('id') || '').trim()
      if (!isOnlineSource(provider) || id === '') {
        return err(res, 400, 'BAD_PROVIDER', '未知平台')
      }
      try {
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const result = await omni.artistAlbums(provider, id, { cookie, session })
        return ok(res, 200, { ok: true, provider, artist: result.artist, albums: result.albums })
      } catch (error) {
        return err(res, 502, 'ARTIST_FAILED', error instanceof Error ? error.message : '歌手专辑获取失败')
      }
    }

    if (pathname === '/online/my-playlists' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      if (!isOnlineSource(provider)) {
        return err(res, 400, 'BAD_PROVIDER', '未知平台')
      }
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const playlists = await omni.myPlaylists(provider, { cookie, session })
        // Folia lists the account's listening ranking among its collections.
        // The Host has no i18n, so the cards carry the Chinese names the rest of
        // this Host surface already speaks.
        if (omni.capabilities(provider)?.listeningRank === true) {
          const profile = await profileState(provider)
          const accountId = String(profile?.accountId || 'self')
          for (const range of ['week', 'all']) {
            try {
              const songs = await omni.listeningRank(provider, range, { cookie, session })
              if (!Array.isArray(songs) || songs.length === 0) continue
              playlists.unshift({
                id: `listening-rank-${range}-${accountId}`,
                name: range === 'week' ? '最近一周' : (provider === 'qq' ? '年度排行' : '所有时间'),
                cover: songs.find((song) => song.coverUrl)?.coverUrl || '',
                trackCount: songs.length,
                type: 'listening',
                listeningRank: range,
                isOwned: false,
                // A ranking is the platform's play counts, not a playlist this account
                // can write into: the picker must not offer it as a target.
                addable: false,
                creator: profile?.nickname || '',
              })
            } catch {
              // A missing route or an unreadable ranking only omits the card.
            }
          }
        }
        return ok(res, 200, { ok: true, provider, playlists })
      } catch (error) {
        return err(
          res,
          502,
          'PLAYLISTS_FAILED',
          error instanceof Error ? error.message : '歌单获取失败',
        )
      }
    }

    if (pathname === '/online/album' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const id = (params.get('id') || '').trim()
      if (!isOnlineSource(provider)) {
        return err(res, 400, 'BAD_PROVIDER', '未知平台')
      }
      // The Chinese platforms may send only a name and let albumSongs fall
      // back to an album-name search, so an empty id stays valid for them.
      // Navidrome addresses albums purely by id and has no such fallback.
      if (provider === 'navidrome' && id === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少专辑 id')
      }
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const result = await omni.albumSongs(provider, id, { cookie, session }, {
          name: params.get('name') || '',
          album: params.get('album') || '',
          artist: params.get('artist') || '',
        })
        return ok(res, 200, { ok: true, provider, ...result })
      } catch (error) {
        return err(
          res,
          502,
          'ALBUM_FAILED',
          error instanceof Error ? error.message : '专辑获取失败',
        )
      }
    }

    if (pathname === '/online/playlist-songs' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const id = (params.get('id') || '').trim()
      if (!isOnlineSource(provider) || id === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / id')
      }
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        if (id.startsWith('listening-rank-')) {
          const range = id.split('-')[2] === 'all' ? 'all' : 'week'
          const songs = await omni.listeningRank(provider, range, { cookie, session })
          return ok(res, 200, {
            ok: true,
            provider,
            name: range === 'week' ? '最近一周' : (provider === 'qq' ? '年度排行' : '所有时间'),
            cover: songs.find((song) => song.coverUrl)?.coverUrl || '',
            trackCount: songs.length,
            songs,
          })
        }
        const limit = params.get('limit')
        const offset = params.get('offset')
        const result = await omni.playlistSongsPage(provider, id, { cookie, session }, {
          limit: limit === null ? 100 : Number(limit),
          offset: offset === null ? 0 : Number(offset),
        })
        return ok(res, 200, {
          ok: true,
          provider,
          name: result.name,
          cover: result.cover,
          trackCount: result.trackCount,
          songs: result.songs,
          hasMore: result.hasMore === true,
          nextOffset: result.nextOffset,
        })
      } catch (error) {
        return err(
          res,
          502,
          'PLAYLIST_SONGS_FAILED',
          error instanceof Error ? error.message : '歌单歌曲获取失败',
        )
      }
    }

    if (pathname === '/online/liked' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const id = (params.get('id') || '').trim()
      if (!isOnlineSource(provider) || id === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / id')
      }
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const liked = await omni.liked(provider, id, { cookie, session })
        return ok(res, 200, { ok: true, liked })
      } catch (error) {
        return err(res, 502, 'LIKE_STATE_FAILED', error instanceof Error ? error.message : '喜欢状态查询失败')
      }
    }

    if (pathname === '/online/liked-ids' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      if (!isOnlineSource(provider)) {
        return err(res, 400, 'BAD_PROVIDER', '未知平台')
      }
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        const ids = await omni.likedIds(provider, { cookie, session })
        return ok(res, 200, { ok: true, ids })
      } catch (error) {
        return err(res, 502, 'LIKE_LIST_FAILED', error instanceof Error ? error.message : '喜欢列表读取失败')
      }
    }

    if (pathname === '/online/like' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const provider = String(body?.provider || '')
      const rawSong = body?.song && typeof body.song === 'object' ? body.song : null
      const songId = onlineSongId(rawSong)
      if (!isOnlineSource(provider) || rawSong === null || songId === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / song')
      }
      const song = { ...rawSong, id: songId }
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        await omni.setLiked(provider, song, body?.on === true, { cookie, session })
        return ok(res, 200, { ok: true, liked: body?.on === true })
      } catch (error) {
        return err(res, 502, 'LIKE_FAILED', error instanceof Error ? error.message : '喜欢操作失败')
      }
    }

    if (pathname === '/online/playlist-add' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const provider = String(body?.provider || '')
      const playlistId = String(body?.playlistId || '')
      const rawSong = body?.song && typeof body.song === 'object' ? body.song : null
      const songId = String(rawSong?.id || rawSong?.onlineId || '')
      if (!isOnlineSource(provider) || playlistId === '' || rawSong === null || songId === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / playlistId / song')
      }
      const song = { ...rawSong, id: songId }
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        await omni.addToPlaylist(provider, song, playlistId, { cookie, session })
        return ok(res, 200, { ok: true })
      } catch (error) {
        return err(res, 502, 'PLAYLIST_ADD_FAILED', error instanceof Error ? error.message : '加入歌单失败')
      }
    }

    if (pathname === '/online/subscription' && method === 'GET') {
      const provider = (params.get('provider') || '').trim()
      const type = (params.get('type') || '').trim()
      const id = (params.get('id') || '').trim()
      if (!isOnlineSource(provider) || (type !== 'album' && type !== 'playlist') || id === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / type / id')
      }
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const subscribed = await omni.subscriptionStatus(provider, type, id, { cookie })
        return ok(res, 200, { ok: true, subscribed })
      } catch (error) {
        return err(res, 502, 'SUBSCRIPTION_FAILED', error instanceof Error ? error.message : '订阅状态获取失败')
      }
    }

    if (pathname === '/online/subscription' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const provider = String(body?.provider || '')
      const type = String(body?.type || '')
      const id = String(body?.id || '')
      const subscribed = body?.subscribed === true
      if (!isOnlineSource(provider) || (type !== 'album' && type !== 'playlist') || id === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / type / id')
      }
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        await omni.subscribeCollection(provider, type, id, subscribed, { cookie })
        return ok(res, 200, { ok: true, subscribed })
      } catch (error) {
        return err(res, 502, 'SUBSCRIPTION_FAILED', error instanceof Error ? error.message : '订阅操作失败')
      }
    }

    if (pathname === '/online/playlist-remove' && method === 'POST') {
      let body
      try {
        body = await readJson(req)
      } catch {
        return err(res, 400, 'BAD_JSON', '请求体不是合法 JSON')
      }
      const provider = String(body?.provider || '')
      const playlistId = String(body?.playlistId || '')
      const rawSong = body?.song && typeof body.song === 'object' ? body.song : null
      const songId = String(rawSong?.id || rawSong?.onlineId || '')
      if (!isOnlineSource(provider) || playlistId === '' || rawSong === null || songId === '') {
        return err(res, 400, 'BAD_REQUEST', '缺少 provider / playlistId / song')
      }
      try {
        const cookie = providerStore === undefined ? '' : await providerStore.cookie(provider)
        const session = providerStore === undefined ? {} : await providerStore.session(provider)
        await omni.removeFromPlaylist(provider, { ...rawSong, id: songId }, playlistId, { cookie, session })
        return ok(res, 200, { ok: true })
      } catch (error) {
        return err(res, 502, 'PLAYLIST_REMOVE_FAILED', error instanceof Error ? error.message : '从歌单移除失败')
      }
    }

    // Self-hosted covers cannot go through /online/cover: that route only
    // allows the public provider CDNs, and a Navidrome server is by design a
    // private or user-owned host. This route builds the authenticated
    // getCoverArt URL from the stored session, so the caller supplies only an
    // id and can never point the proxy at an arbitrary host.
  return false
}
