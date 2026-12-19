/**
 * 歌曲详情、每日推荐、私人 FM、云盘、听歌排行与历史。
 */

import { MusicError } from '../../../../services/core/errors.js'
import { SOURCE_ID, kugouDefinition, kugouError } from '../instance.js'
import { albumCardOf, artistCardOf, playlistCardOf, searchPageOf, songOf, songsPageOf } from '../dto.js'
import { collectionOf, rememberCollection, rememberCollections, rememberSong } from '../cache.js'
import { SEARCH_PAGE_SIZE, SEARCH_ONE_SHOT_SIZE, COLLECTION_PAGE_SIZE, ALBUM_TRACK_PAGE_SIZE, ALBUM_TRACK_MAX_PAGES, ARTIST_PAGE_SIZE, ARTIST_PAGE_SIZE_MAX, ARTIST_ALBUM_SIZE, CLOUD_PAGE_SIZE, LISTENING_RANK_SIZE, capabilities, songsOf, toSongsPage, toSearchPage, accountIdOf, sameArtist, resolveArtistId, nameSearchPage } from './helpers.js'

export function songs() {
  return []
}

/**
 * 单曲详情（Folia songs@1.getSong）：门面的 /online/song-detail。
 * 上游只实现 getSong 一项，所以能力表里的 songDetail 就按这一族在不在算。
 */
export async function songDetail(provider, id) {
  const songs = capabilities('songs@1')
  if (typeof songs.getSong !== 'function') {
    throw new MusicError('酷狗音源不支持单曲详情', { code: 'unavailable', sourceId: SOURCE_ID })
  }
  const wanted = String(id === null || id === undefined ? '' : id)
  let answered = null
  try {
    answered = await songs.getSong(wanted)
  } catch (error) { throw kugouError(error) }
  if (!answered) return null
  rememberSong(answered)
  return songOf(answered)
}

/** 只有 Navidrome 有原生全库列表；这里照门面的形状答空。 */
export function nativeSongs() {
  return { songs: [], total: 0, offset: 0 }
}

/** 上游没有全站歌手列表。 */
export function artists() {
  return []
}

/** 上游没有全站专辑列表。 */
export function albums() {
  return []
}

/** 日推：上游 everyday_recommend，一次给整表。 */
export async function dailySongs(provider, cookie = '', session = {}) {
  let songs = null
  try {
    songs = await capabilities('recommendations@1').getDailySongs()
  } catch (error) {
    throw kugouError(error)
  }
  return songsOf(songs)
}

/**
 * 推荐歌单：上游给的是概念版自己的 6 张卡（id 形如 kugou-card-*），不是网页歌单。
 * 卡对象要记进缓存：点进卡时 catalog 读的是卡内歌曲，靠它的 data 侧车（virtualRecommendation / cardId）。
 */
export async function recommendedCollections(provider, cookie = '', session = {}, limit = 30) {
  let collections = null
  try {
    collections = await capabilities('recommendations@1').getRecommendedCollections(limit)
  } catch (error) {
    throw kugouError(error)
  }
  const rows = Array.isArray(collections) ? collections : []
  rememberCollections(rows)
  return rows.map(playlistCardOf).filter((card) => card.id !== '')
}

/** 私人 FM：上游 personal_fm，一次给整表。 */
export async function personalFm(provider, cookie = '', session = {}) {
  let songs = null
  try {
    songs = await capabilities('recommendations@1').getPersonalFm()
  } catch (error) {
    throw kugouError(error)
  }
  return songsOf(songs)
}

/**
 * 云盘：门面按页要（路由按每页 100 条判断 hasMore），上游 user_cloud 按 offset 读。
 * 云盘是账号的集合（上游 library@1.getCloudCollection 只在有账号时给出它）：未登录就没有这个集合，
 * 直接答空表，不去问 user_cloud——那一路只会带着 auth-required 回来。
 */
export async function cloudSongs(provider, cookie = '', session = {}, page = 1) {
  if (accountIdOf(session) === 0) return []
  const target = Math.max(1, Number(page) || 1)
  const offset = (target - 1) * CLOUD_PAGE_SIZE
  let answer = null
  try {
    answer = await capabilities('catalog@1').getCloudTracks(CLOUD_PAGE_SIZE, offset)
  } catch (error) {
    throw kugouError(error)
  }
  return songsOf(answer?.items)
}

/** 听歌排行：上游一次给全表（data.lists），这里整表取出，每行带上 listen_count。 */
export async function listeningRank(provider, range, cookie = '', session = {}) {
  const span = range === 'all' ? 'all' : 'week'
  let answer = null
  try {
    answer = await capabilities('catalog@1').getListeningRankTracks(span, LISTENING_RANK_SIZE, 0)
  } catch (error) {
    throw kugouError(error)
  }
  const rows = Array.isArray(answer?.items) ? answer.items : []
  for (const song of rows) rememberSong(song)
  return rows
    .map((song) => ({ ...songOf(song), listenCount: Number(song?.row?.listenCount) || 0 }))
    .filter((song) => song.id !== '')
}

/** 日推历史：上游 everyday_history 的 mode=list，交回的是一串日期。 */
export async function historyDates(provider, cookie = '') {
  let dates = null
  try {
    dates = await capabilities('recommendations@1').getHistoryDates()
  } catch (error) {
    throw kugouError(error)
  }
  const rows = Array.isArray(dates) ? dates : []
  return rows.map((date) => String(date ?? '').trim()).filter((date) => date !== '')
}

/**
 * 某一天的日推：门面只有日期，上游按日期自己反查 history_name 再读歌（getHistorySongs 收字符串就走这条路）。
 * 上游把条目也放在 recommendations@1 里；门面的 historySongs 只收日期，所以这里传字符串。
 */
export async function historySongs(provider, cookie = '', date = '') {
  const day = String(date ?? '').trim()
  if (day === '') return []
  let songs = null
  try {
    songs = await capabilities('recommendations@1').getHistorySongs(day)
  } catch (error) {
    throw kugouError(error)
  }
  return songsOf(songs)
}

