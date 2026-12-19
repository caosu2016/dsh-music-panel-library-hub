/**
 * 酷狗读取层的共享工具：能力映射、分页包装与歌手解析。
 */

import { MusicError } from '../../../../services/core/errors.js'
import { SOURCE_ID, kugouDefinition, kugouError } from '../instance.js'
import { albumCardOf, artistCardOf, playlistCardOf, searchPageOf, songOf, songsPageOf } from '../dto.js'
import { collectionOf, rememberCollection, rememberCollections, rememberSong } from '../cache.js'

export const SEARCH_PAGE_SIZE = 30
// 一次性搜索取上游的单请求上限 100（上游匿名搜索的 pagesize 也只收 1..100）。
export const SEARCH_ONE_SHOT_SIZE = 100
// 专辑 / 歌单搜索：上游按页号翻（page * pagesize 推下一页），页宽照旧 30。
export const COLLECTION_PAGE_SIZE = 30
// 上游 getAlbumTracks 把页宽夹到 30。
export const ALBUM_TRACK_PAGE_SIZE = 30
// 把一张专辑读完的守卫，不是业务上限：只防上游一直答「还有下一页」。
export const ALBUM_TRACK_MAX_PAGES = 100
// 歌手页的页宽：门面原来按 60 取，最多 100。
export const ARTIST_PAGE_SIZE = 60
export const ARTIST_PAGE_SIZE_MAX = 100
// 歌手的专辑：门面这一项没有分页，一次取 50 张。
export const ARTIST_ALBUM_SIZE = 50
// 云盘一页 100：路由 /online/cloud 就是按 100 条判断 hasMore 的。
export const CLOUD_PAGE_SIZE = 100
// 排行上游一次给全表（data.lists），取一个大于它上限的行数当整表。
export const LISTENING_RANK_SIZE = 500

/** 上游的能力族：每次现取，实例换了也拿到新的那份。 */
export function capabilities(family) {
  const definition = kugouDefinition()
  const found = definition !== null && typeof definition === 'object' ? definition.capabilities?.[family] : undefined
  if (found === undefined || found === null) {
    throw new MusicError('酷狗音源没有 ' + family + ' 能力', { code: 'unavailable', sourceId: SOURCE_ID })
  }
  return found
}

/** 上游的歌 → 门面的行，并把完整对象记进缓存（data 侧车后面要用）。 */
export function songsOf(list) {
  const rows = Array.isArray(list) ? list : []
  for (const song of rows) rememberSong(song)
  return rows.map(songOf).filter((song) => song.id !== '')
}

/** 上游的一页歌 → 门面的 { songs, total, hasMore, nextOffset }；游标原样用上游的。 */
export function toSongsPage(page, offset) {
  const rows = Array.isArray(page?.items) ? page.items : []
  for (const song of rows) rememberSong(song)
  return songsPageOf(page, offset)
}

/** 上游的一页歌 → 门面的 { results, total, page, hasMore }。 */
export function toSearchPage(page, pageNumber) {
  const rows = Array.isArray(page?.items) ? page.items : []
  for (const song of rows) rememberSong(song)
  return searchPageOf(page, pageNumber)
}

/** 门面拿得到的账号记号：登录桥把 userid 写进会话，未登录是 0。 */
export function accountIdOf(session) {
  return Number(session?.userid) || 0
}

/** 「A / B」这种多歌手字段里有没有这个人（名字回退只用它筛，不参与分页）。 */
export function sameArtist(actual, wanted) {
  const target = String(wanted ?? '').trim().toLowerCase()
  const text = String(actual ?? '').trim().toLowerCase()
  if (target === '' || text === '') return false
  if (text === target || text.includes(target)) return true
  const parts = text.split(/\s*[/,&、]\s*/)
  return target.split(/\s*[/,&、]\s*/).some((part) => part !== '' && parts.includes(part))
}

/**
 * 名字 → 酷狗的 author_id。
 *
 * 上游的歌手页只认 id（catalog@1.getArtistSongs），门面的行允许只带名字（旧缓存行）。这里借一次搜索，
 * 从歌手的 ref 不是 false（酷狗真有这个 id）的条目里取一个。反查是尽力而为的一步：它失败不让页面失败，
 * 真正的读法在下一条路里，那里的错才报给用户。
 */
export async function resolveArtistId(name) {
  const wanted = String(name ?? '').trim().toLowerCase()
  if (wanted === '') return ''
  let page = null
  try {
    page = await capabilities('search@1').searchSongs(String(name).trim(), SEARCH_ONE_SHOT_SIZE, 0)
  } catch {
    return ''
  }
  const rows = Array.isArray(page?.items) ? page.items : []
  for (const song of rows) {
    for (const artist of Array.isArray(song?.artists) ? song.artists : []) {
      // 没有酷狗 id 的歌手，上游发的是 kugou-artist-* 假 id 并标 ref:false：那种开不了歌手页。
      if (artist?.ref === false) continue
      const id = String(artist?.id ?? '').trim()
      if (id === '') continue
      if (String(artist?.name ?? '').trim().toLowerCase() === wanted) return id
    }
  }
  return ''
}

/**
 * 没有歌手 id 时的退回：用搜索的第一页，按歌手名筛完再切片。
 * 这是一次性读法（上游没有按名字分页的歌手接口），第二页起会读不到东西。
 */
export async function nameSearchPage(name, offset, limit) {
  let page = null
  try {
    page = await capabilities('search@1').searchSongs(name, SEARCH_ONE_SHOT_SIZE, 0)
  } catch (error) {
    throw kugouError(error)
  }
  const songs = songsOf(page?.items).filter((song) => sameArtist(song.artist, name))
  const windowed = songs.slice(offset, offset + limit)
  return {
    songs: windowed,
    total: songs.length,
    hasMore: offset + windowed.length < songs.length,
    nextOffset: offset + windowed.length,
  }
}

/** 一次搜索（不带页码）：取上游第一页的最大页宽，交回门面的歌曲行。 */
