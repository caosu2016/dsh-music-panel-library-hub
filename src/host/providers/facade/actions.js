/**
 * 分页歌单、红心、收藏、订阅、VIP 与账号资料。
 */
import { isKugou } from '../ids.js'
import * as ND from '../navidrome.js'
import { kugouFacade } from '../sources/kugou-folia/dispatch.js'
import { navidromeConfig, shape } from './helpers.js'

function pageBounds(page) {
  return {
    limit: Math.max(1, Math.min(200, parseInt(page?.limit, 10) || 100)),
    offset: Math.max(0, parseInt(page?.offset, 10) || 0),
  }
}

/** One queue song: normalise once so every row has the same shape. */
function shapeQueueSong(provider, song) {
  return shape(provider, song)
}

function shapePlaylistSongs(provider, rows) {
  return (Array.isArray(rows) ? rows : []).map((song) => shapeQueueSong(provider, song))
}

/**
 * One page of a playlist. Folia's catalogue contract is page-shaped; providers
 * with a native paged read return it directly, the rest are adapted from the
 * legacy full read.
 */
export async function playlistSongsPage(provider, id, cookie = '', session = {}, page = {}) {
  if (isKugou(provider)) return kugouFacade('playlistSongsPage', arguments)
  const { limit, offset } = pageBounds(page)
  if (provider === 'navidrome') {
    const result = await ND.playlistSongsPage(navidromeConfig(session), id, limit, offset)
    return {
      name: result.name || '',
      cover: result.cover || '',
      trackCount: Number(result.trackCount) || 0,
      songs: shapePlaylistSongs(provider, result.songs),
      hasMore: result.hasMore === true,
      nextOffset: Number(result.nextOffset) || offset,
    }
  }
  const full = await playlistSongs(provider, id, cookie, session)
  const songs = full.songs.slice(offset, offset + limit)
  return {
    name: full.name || '',
    cover: full.cover || '',
    trackCount: full.trackCount || full.songs.length,
    songs,
    hasMore: offset + songs.length < full.songs.length,
    nextOffset: offset + songs.length,
  }
}

// =====================================================================
// Cloud writes: like one song / add it to one of the account's playlists.
// These reuse the provider modules' verified write endpoints, so the Host
// routes only pass provider + id.
// =====================================================================

export async function onlineLiked(provider, id, cookie = '', session = {}) {
  if (isKugou(provider)) return kugouFacade('onlineLiked', arguments)
  const target = String(id || '')
  if (target === '') return false
  if (provider === 'navidrome') {
    // Subsonic has no per-song status call; the starred list is the source of
    // truth. The player bar asks once per track, so one extra request is fine.
    const starred = await ND.starredIds(navidromeConfig(session))
    return starred.includes(target)
  }
  return false
}

export async function setOnlineLiked(provider, song, on, cookie = '', session = {}) {
  if (isKugou(provider)) return kugouFacade('setOnlineLiked', arguments)
  const id = String((song && song.id) || '')
  if (id === '') throw new Error('缺少歌曲 id')
  if (provider === 'navidrome') return ND.setStarred(navidromeConfig(session), id, on === true)
  throw new Error('该平台不支持喜欢写入')
}

export async function addOnlineSongToPlaylist(provider, song, playlistId, cookie = '', session = {}) {
  if (isKugou(provider)) return kugouFacade('addOnlineSongToPlaylist', arguments)
  const id = String((song && song.id) || '')
  if (id === '') throw new Error('缺少歌曲 id')
  if (provider === 'navidrome') return ND.addSongToPlaylist(navidromeConfig(session), playlistId, id)
  throw new Error('该平台不支持加入歌单')
}

/** All liked track keys for one provider, shaped like client track.path. */
export async function onlineLikedIds(provider, cookie = '', session = {}) {
  if (isKugou(provider)) return kugouFacade('onlineLikedIds', arguments)
  // Navidrome has no "liked" playlist: favorites are the starred set itself.
  if (provider === 'navidrome') {
    const starred = await ND.starredIds(navidromeConfig(session))
    return starred.map((songId) => 'online:navidrome:' + songId)
  }
  return []
}

/**
 * One account's listening ranking, newest first (KuGou only through this facade;
 * NetEase and QQ answer from their ported sources).
 *
 * @param {'kugou'|'kugouLite'} provider
 * @param {'week'|'all'} range
 * @returns {Promise<object[]>}
 */
export async function listeningRank(provider, range, cookie = '', session = {}) {
  if (isKugou(provider)) return kugouFacade('listeningRank', arguments)
  throw new Error('该平台没有听歌排行')
}

/** Remove one song from an owned playlist; each platform has its own write route. */
export async function removeOnlineSongFromPlaylist(provider, song, playlistId, cookie = '', session = {}) {
  if (isKugou(provider)) return kugouFacade('removeOnlineSongFromPlaylist', arguments)
  throw new Error('该平台不支持从歌单移除歌曲')
}

/** Folia's collection subscription status (KuGou through this facade). */
export async function subscriptionStatus(provider, type, id, cookie = '') {
  if (isKugou(provider)) return kugouFacade('subscriptionStatus', arguments)
  return false
}

/** Subscribe/unsubscribe an album or playlist. */
export async function subscribeCollection(provider, type, id, subscribed, cookie = '') {
  if (isKugou(provider)) return kugouFacade('subscribeCollection', arguments)
  throw new Error('该平台不支持订阅')
}

export async function providerVip(provider, cookie = '', session = {}) {
  if (isKugou(provider)) return kugouFacade('providerVip', arguments)
  if (provider === 'navidrome') {
    // A self-hosted library has no paid tier: everything the account can see
    // is playable, so there is nothing to gate.
    return false
  }
  return null
}

/** VIP flag plus the best available expiry string ('' when the platform does not expose it). */
export async function providerVipInfo(provider, cookie = '', session = {}) {
  if (isKugou(provider)) return kugouFacade('providerVipInfo', arguments)
  return { vip: false, expiresAt: '' }
}

/** Public account profile for settings (nickname + avatar URL; never cookies). */
/** 平台自己的失败说法（只对移植源有意义；其它平台没有这条规则时回 null）。 */
export function providerDescribeFailure(provider, operation, error) {
  if (isKugou(provider)) return kugouFacade('describeFailure', [operation, error])
  return null
}

/**
 * 平台说「没人登录」之后清掉它自己那份凭据（Folia 的 auth@1.signInRanOut）。
 * 只有移植源有这一步；其余老适配器什么都不做，返回 false 让调用方知道没这一步。
 */
export async function signInRanOut(provider) {
  if (isKugou(provider)) return kugouFacade('signInRanOut', arguments)
  return false
}

export async function providerProfile(provider, cookie = '', session = {}) {
  if (isKugou(provider)) return kugouFacade('providerProfile', arguments)
  if (provider === 'navidrome') {
    const cfg = navidromeConfig(session)
    return cfg.username === '' ? null : { nickname: cfg.username, avatarUrl: '' }
  }
  return null
}

