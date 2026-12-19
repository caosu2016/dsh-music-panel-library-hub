/**
 * 搜索、歌手页与歌单/专辑搜索。
 */

import { MusicError } from '../../../../services/core/errors.js'
import { SOURCE_ID, kugouDefinition, kugouError } from '../instance.js'
import { albumCardOf, artistCardOf, playlistCardOf, searchPageOf, songOf, songsPageOf } from '../dto.js'
import { collectionOf, rememberCollection, rememberCollections, rememberSong } from '../cache.js'
import { SEARCH_PAGE_SIZE, SEARCH_ONE_SHOT_SIZE, COLLECTION_PAGE_SIZE, ALBUM_TRACK_PAGE_SIZE, ALBUM_TRACK_MAX_PAGES, ARTIST_PAGE_SIZE, ARTIST_PAGE_SIZE_MAX, ARTIST_ALBUM_SIZE, CLOUD_PAGE_SIZE, LISTENING_RANK_SIZE, capabilities, songsOf, toSongsPage, toSearchPage, accountIdOf, sameArtist, resolveArtistId, nameSearchPage } from './helpers.js'

export async function search(provider, query, cookie = '', session = {}) {
  const text = String(query ?? '').trim()
  if (text === '') return []
  let page = null
  try {
    page = await capabilities('search@1').searchSongs(text, SEARCH_ONE_SHOT_SIZE, 0)
  } catch (error) {
    throw kugouError(error)
  }
  return songsOf(page?.items)
}

/**
 * 真分页的搜索：第 page 页 → 上游的 offset；hasMore 与 nextOffset 都由上游答复定。
 * 未登录时上游自己会退回匿名搜索（search@1 的 access 是 account，但内部有这条退路），这里不另写。
 */
export async function searchPage(provider, query, cookie = '', session = {}, page = 1) {
  const target = Math.max(1, Number(page) || 1)
  const text = String(query ?? '').trim()
  if (text === '') return { results: [], total: 0, page: target, hasMore: false }
  const offset = (target - 1) * SEARCH_PAGE_SIZE
  let answer = null
  try {
    answer = await capabilities('search@1').searchSongs(text, SEARCH_PAGE_SIZE, offset)
  } catch (error) {
    throw kugouError(error)
  }
  return toSearchPage(answer, target)
}

/** 专辑搜索：上游 search 的 type=album。 */
export async function searchAlbums(provider, query, cookie = '', session = {}, page = 1) {
  const target = Math.max(1, Number(page) || 1)
  const text = String(query ?? '').trim()
  if (text === '') return { items: [], total: 0, page: target }
  const offset = (target - 1) * COLLECTION_PAGE_SIZE
  let answer = null
  try {
    answer = await capabilities('search@1').searchAlbums(text, COLLECTION_PAGE_SIZE, offset)
  } catch (error) {
    throw kugouError(error)
  }
  const items = Array.isArray(answer?.items) ? answer.items : []
  rememberCollections(items)
  return {
    items: items.map(albumCardOf).filter((album) => album.id !== ''),
    total: Number(answer?.total) || 0,
    page: target,
  }
}

/** 歌单搜索：上游 search 的 type=special（创建者只有一个昵称，上游已放进 creator）。 */
export async function searchPlaylists(provider, query, cookie = '', session = {}, page = 1) {
  const target = Math.max(1, Number(page) || 1)
  const text = String(query ?? '').trim()
  if (text === '') return { items: [], total: 0, page: target }
  const offset = (target - 1) * COLLECTION_PAGE_SIZE
  let answer = null
  try {
    answer = await capabilities('search@1').searchPlaylists(text, COLLECTION_PAGE_SIZE, offset)
  } catch (error) {
    throw kugouError(error)
  }
  const items = Array.isArray(answer?.items) ? answer.items : []
  rememberCollections(items)
  return {
    items: items.map(playlistCardOf).filter((card) => card.id !== ''),
    total: Number(answer?.total) || 0,
    page: target,
  }
}

/**
 * 一位歌手的歌，按页。
 *
 * 上游只认歌手 id（artist_audios）；门面允许只带名字，那就先反查 id，再照上游分页。
 * 反查不到时退回「搜名字再按歌手筛」的一次性结果。
 */
export async function artistSongs(provider, artist, cookie = '', session = {}, artistId = '', page = {}) {
  const name = String(artist ?? '').trim()
  const offset = Math.max(0, Number(page?.offset) || 0)
  const limit = Math.min(ARTIST_PAGE_SIZE_MAX, Math.max(1, Number(page?.limit) || ARTIST_PAGE_SIZE))
  const empty = { songs: [], total: 0, hasMore: false, nextOffset: offset }
  let id = String(artistId ?? '').trim()
  if (id === '' && name === '') return empty
  if (id === '' || /^kugou-artist-/.test(id)) {
    id = await resolveArtistId(name)
  }
  if (id !== '') {
    let answer = null
    try {
      answer = await capabilities('catalog@1').getArtistSongs(id, limit, offset)
    } catch (error) {
      // 只带 id 没有名字时没有退路，如实报错；有名字就再把名字那条路走一遍。
      if (name === '') throw kugouError(error)
      answer = null
    }
    if (answer !== null) {
      const result = toSongsPage(answer, offset)
      if (result.songs.length > 0 || result.total > 0) return result
    }
  }
  if (name === '') return empty
  return nameSearchPage(name, offset, limit)
}

/**
 * 把一张专辑的曲目按上游的页读完（页宽 30 是上游 getAlbumTracks 的上限）。
 * 上游说没有下一页就停；游标没往前走（同一页又答一次）也停，避免空转。
 */
