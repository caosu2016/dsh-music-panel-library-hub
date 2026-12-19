/**
 * 搜索与目录：搜索（单页/分页）、歌手、专辑。
 *
 * 每族一个 apply(source, ctx)：只有声明过的
 * 能力才会往 source 上挂方法，没声明的入口根本不出现——这条约定和原实现完全一致。
 */
import { hasMethod, foliaError } from '../errors.js'
import { albumCardOf, artistCardOf, playlistCardOf, searchPageOf, songsOf } from '../dto.js'

export function applySearchFamily(source, ctx) {
  const { declared, search, catalog, sourceId, texts, PAGE_SIZE, allPages, rememberCollection } = ctx

  if (declared.search) {
    source.search = async (query) => {
      const text = String(query ?? '').trim()
      if (text === '') return []
      try {
        const page = await search.searchSongs(text, PAGE_SIZE, 0)
        return songsOf(page?.items, sourceId, texts)
      } catch (error) { throw foliaError(error, sourceId) }
    }
    source.searchPage = async (query, ctx, page = 1) => {
      const text = String(query ?? '').trim()
      const pageNumber = Math.max(1, Number(page) || 1)
      if (text === '') return { results: [], total: 0, page: pageNumber, hasMore: false }
      try {
        const answered = await search.searchSongs(text, PAGE_SIZE, (pageNumber - 1) * PAGE_SIZE)
        return searchPageOf(answered, pageNumber, sourceId, texts)
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (declared.searchAlbums) {
    source.searchAlbums = async (query, ctx, page = 1) => {
      const pageNumber = Math.max(1, Number(page) || 1)
      try {
        const answered = await search.searchAlbums(String(query ?? ''), PAGE_SIZE, (pageNumber - 1) * PAGE_SIZE)
        return { items: (answered?.items ?? []).map((item) => albumCardOf(item, sourceId, texts)), total: Number(answered?.total) || 0, page: pageNumber }
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (declared.searchPlaylists) {
    source.searchPlaylists = async (query, ctx, page = 1) => {
      const pageNumber = Math.max(1, Number(page) || 1)
      try {
        const answered = await search.searchPlaylists(String(query ?? ''), PAGE_SIZE, (pageNumber - 1) * PAGE_SIZE)
        return { items: (answered?.items ?? []).map((item) => playlistCardOf(item, sourceId, texts)), total: Number(answered?.total) || 0, page: pageNumber }
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  source.songs = () => []
  source.nativeSongs = () => ({ songs: [], total: 0, offset: 0 })
  source.artists = () => []
  source.albums = () => []

  if (hasMethod(catalog, 'getArtistSongs')) {
    source.artistSongs = async (artist, ctx = {}) => {
      try {
        // 歌手的全部歌曲一次读齐，按路由的页形状交出去（{songs,total,hasMore,nextOffset}）：
        // 上游给的是 FoliumSourceSong，必须先过 DTO，否则客户端拿到的是上游字段名。
        const answered = await allPages((limit, offset) => catalog.getArtistSongs(ctx.artistId || String(artist ?? ''), limit, offset))
        const songs = songsOf(answered.items, sourceId, texts)
        return {
          songs,
          total: Number(answered.total) || songs.length,
          hasMore: false,
          nextOffset: songs.length,
        }
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (hasMethod(catalog, 'getArtistAlbums')) {
    source.artistAlbums = async (id) => {
      try {
        const [artist, albums] = await Promise.all([
          hasMethod(catalog, 'getArtistDetail') ? catalog.getArtistDetail(String(id)) : null,
          allPages((limit, offset) => catalog.getArtistAlbums(String(id), limit, offset)),
        ])
        return {
          artist: artist ? artistCardOf(artist, sourceId, texts) : { id: String(id), name: '', source: sourceId, type: 'artist', cover: '' },
          albums: (albums.items ?? []).map((item) => albumCardOf(item, sourceId, texts)),
        }
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (hasMethod(catalog, 'getAlbumTracks')) {
    source.albumSongs = async (id, ctx, hint = {}) => {
      try {
        const album = hasMethod(catalog, 'getAlbumDetail') ? rememberCollection(await catalog.getAlbumDetail(String(id))) : null
        const answered = await allPages((limit, offset) => catalog.getAlbumTracks(String(id), limit, offset, album ?? undefined))
        return {
          id: String(id),
          name: album?.name ? texts.resolveText(album.name) : String(hint.name ?? ''),
          cover: String(album?.coverUrl ?? ''),
          artist: Array.isArray(album?.artists) ? album.artists.map((entry) => entry.name).join(' / ') : String(hint.artist ?? ''),
          songs: songsOf(answered.items, sourceId, texts),
        }
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }

}
