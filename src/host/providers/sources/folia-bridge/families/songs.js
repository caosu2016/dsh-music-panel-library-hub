/**
 * 歌曲族（Folia songs@1）：详情、可用性、替换、原页面、曲库引用。
 *
 * 可用性判断保持同步（上游画行时就会问），
 * 其余按需异步；一条方法都没有时整族不会往 source 上挂任何东西。
 */
import { hasMethod, foliaError } from '../errors.js'
import { songOf } from '../dto.js'

export function applySongsFamily(source, ctx) {
  const { sourceId, texts, fullSongOf, families } = ctx
  const { songs: songsFamily, catalog } = families

  // FoliaText → 当前语言的字符串（上游的 label 可能已经是字符串）。
  const textOfValue = (dicts, value) => {
    if (value === null || value === undefined) return ''
    try {
      return dicts ? dicts.resolveText(value) : (typeof value === 'string' ? value : '')
    } catch {
      return typeof value === 'string' ? value : ''
    }
  }

  if (hasMethod(songsFamily, 'getSong')) {
    source.songDetail = async (ctx, id) => {
      try {
        const answered = await songsFamily.getSong(String(id ?? ''))
        return answered ? songOf(answered, sourceId, texts) : null
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (hasMethod(songsFamily, 'getAvailability')) {
    // Folia 的 getAvailability 是同步的（画行时问）；这里原样保持同步。
    source.songAvailability = (ctx, song) => {
      try { return songsFamily.getAvailability(fullSongOf(song)) ?? null } catch { return null }
    }
  }
  if (hasMethod(songsFamily, 'getReplacement')) {
    source.songReplacement = async (ctx, song) => {
      try {
        const answered = await songsFamily.getReplacement(fullSongOf(song))
        if (!answered || !answered.song) return null
        return { song: songOf(answered.song, sourceId, texts), label: textOfValue(texts, answered.label) }
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (hasMethod(songsFamily, 'getPageUrl')) {
    source.songPageUrl = (ctx, song) => {
      try { return String(songsFamily.getPageUrl(fullSongOf(song)) ?? '') } catch { return '' }
    }
  }
  if (hasMethod(catalog, 'resolveSongCatalogRefs')) {
    source.songCatalogRefs = async (ctx, song) => {
      try {
        return songOf(await catalog.resolveSongCatalogRefs(fullSongOf(song)), sourceId, texts)
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
}
