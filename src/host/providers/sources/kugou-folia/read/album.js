/**
 * 专辑曲目与歌手专辑。
 */

import { MusicError } from '../../../../services/core/errors.js'
import { SOURCE_ID, kugouDefinition, kugouError } from '../instance.js'
import { albumCardOf, artistCardOf, playlistCardOf, searchPageOf, songOf, songsPageOf } from '../dto.js'
import { collectionOf, rememberCollection, rememberCollections, rememberSong } from '../cache.js'
import { SEARCH_PAGE_SIZE, SEARCH_ONE_SHOT_SIZE, COLLECTION_PAGE_SIZE, ALBUM_TRACK_PAGE_SIZE, ALBUM_TRACK_MAX_PAGES, ARTIST_PAGE_SIZE, ARTIST_PAGE_SIZE_MAX, ARTIST_ALBUM_SIZE, CLOUD_PAGE_SIZE, LISTENING_RANK_SIZE, capabilities, songsOf, toSongsPage, toSearchPage, accountIdOf, sameArtist, resolveArtistId, nameSearchPage } from './helpers.js'

export async function albumTrackSongs(albumId, collection) {
  const catalog = capabilities('catalog@1')
  const songs = []
  let offset = 0
  for (let read = 0; read < ALBUM_TRACK_MAX_PAGES; read += 1) {
    let page = null
    try {
      page = await catalog.getAlbumTracks(albumId, ALBUM_TRACK_PAGE_SIZE, offset, collection)
    } catch (error) {
      throw kugouError(error)
    }
    songs.push(...(Array.isArray(page?.items) ? page.items : []))
    if (page?.hasMore !== true) break
    const next = Number(page?.nextOffset)
    if (!Number.isFinite(next) || next <= offset) break
    offset = next
  }
  return songs
}

/** 名字退回：上游没有按名字读专辑的接口，借它的歌曲搜索，再按专辑名相等筛。 */
export async function searchAlbumByName(albumName, artistName) {
  const query = [String(artistName ?? '').trim(), String(albumName ?? '').trim()]
    .filter((part) => part !== '')
    .join(' ')
  if (query === '') return []
  let page = null
  try {
    page = await capabilities('search@1').searchSongs(query, SEARCH_ONE_SHOT_SIZE, 0)
  } catch (error) {
    throw kugouError(error)
  }
  const target = String(albumName).trim().toLowerCase()
  const rows = Array.isArray(page?.items) ? page.items : []
  return rows.filter((song) => String(song?.album?.name ?? '').trim().toLowerCase() === target)
}

/**
 * 一张专辑的曲目。
 *
 * 上游按 id 读：catalog@1.getAlbumDetail 取详情、getAlbumTracks 一页 30 地翻。门面这一项没有分页，
 * 所以一次读完整张。id 为空或读不出时按 hint 里的专辑名借搜索兜一次（路由允许酷狗只带名字，
 * 见 online.js 的 /online/album）；这样也保住了旧缓存里没有专辑 id 的行。
 */
export async function albumSongs(provider, id, cookie = '', session = {}, hint = {}) {
  const albumId = String(id ?? '').trim()
  const albumName = String(hint?.album || hint?.name || '').trim()
  const artistName = String(hint?.artist ?? '').trim()
  if (albumId === '' && albumName === '') {
    throw new MusicError('缺少专辑信息', { code: 'unavailable', sourceId: SOURCE_ID })
  }

  let collection = null
  let songs = []
  if (albumId !== '') {
    try {
      const detail = await capabilities('catalog@1').getAlbumDetail(albumId, collectionOf(albumId, 'album'))
      if (detail !== null && detail !== undefined) collection = rememberCollection(detail)
      songs = await albumTrackSongs(albumId, collection)
    } catch (error) {
      // 带名字来的：上游读不出这张专辑就按名字再搜一次；没名字就没退路，如实报错。
      if (albumName === '') throw kugouError(error)
      songs = []
    }
  }
  if (songs.length === 0 && albumName !== '') {
    songs = await searchAlbumByName(albumName, artistName)
  }

  const album = collection === null ? null : albumCardOf(collection)
  const rows = songsOf(songs)
  if (album === null && rows.length === 0) {
    throw new MusicError('未找到该专辑曲目', { code: 'unavailable', sourceId: SOURCE_ID })
  }
  return {
    id: albumId || (album === null ? '' : album.id),
    name: (album === null ? '' : album.name) || albumName || String(rows[0]?.album ?? ''),
    cover: (album === null ? '' : album.cover) || String(rows[0]?.coverUrl ?? ''),
    artist: (album === null ? '' : album.artist) || artistName || String(rows[0]?.artist ?? ''),
    songs: rows,
  }
}

/** 一位歌手的专辑：上游 artist_detail 给名字与头像，artist_albums 一页 50 张。 */
export async function artistAlbums(provider, id, cookie = '', session = {}) {
  const artistId = String(id ?? '').trim()
  if (artistId === '') return { artist: null, albums: [] }
  const catalog = capabilities('catalog@1')
  let detail = null
  let answer = null
  try {
    detail = await catalog.getArtistDetail(artistId)
    answer = await catalog.getArtistAlbums(artistId, ARTIST_ALBUM_SIZE, 0)
  } catch (error) {
    throw kugouError(error)
  }
  const items = Array.isArray(answer?.items) ? answer.items : []
  rememberCollections(items)
  return {
    artist: detail === null || detail === undefined ? null : artistCardOf(detail),
    albums: items.map(albumCardOf).filter((album) => album.id !== ''),
  }
}

