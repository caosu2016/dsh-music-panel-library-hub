/**
 * 播放与歌词：取流、歌词、副歌区间、歌手别名。
 *
 * 取流要整首歌的侧车（fullSongOf 按 id 找回），
 * 歌词交回的是上游原始文本 + 格式，解析走移植的 Folia 宿主步骤。
 */
import { hasMethod, foliaError } from '../errors.js'
import { resolveSourceLyrics } from '../../../../services/lyrics/folia-lyrics-source.js'

export function applyPlaybackFamily(source, ctx) {
  const { declared, playback, lyrics, sourceId, fullSongOf } = ctx

  if (declared.playback) {
    source.stream = async (id, ctx, quality = 'high') => {
      try {
        const answered = await playback.getAudioSource(fullSongOf({ id }), quality)
        if (!answered || typeof answered.url !== 'string' || answered.url === '') {
          return { url: '', quality: '', replayGain: null }
        }
        // 实际拿到的档位由音源回报（QQ / 酷狗报降档后的 resolvedQuality，网易云回显请求档）；
        // 界面照它显示「当前音质」。宿主 omni 已经把请求档位夹到了平台声明的档位（quality.js）。
        return {
          url: answered.url,
          quality: answered.quality ?? quality,
          replayGain: answered.replayGain ?? null,
          ...(answered.preview === true ? { preview: true } : {}),
          // Folia 宿主记下试听片段在整首歌里的起点（omni.ts 的 audioSourceLevels），客户端据此
          // 把歌词时钟加上这个偏移；音源没说就是 0。
          ...(answered.preview === true && Number.isFinite(answered.clipStartMs) && answered.clipStartMs > 0
            ? { clipStartMs: answered.clipStartMs }
            : {}),
        }
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (declared.lyrics) {
    // 上游 lyrics@1 交回的是 { main: { format, text }, wordByWord: { format, text } }（原始文本 + 格式）。
    // 解析走移植的 Folia 宿主步骤（mods/folium/lyricsSource.ts），这里只换成插件源对象的形状。
    source.lyric = async (id) => {
      try {
        const answered = await lyrics.getLyrics(fullSongOf({ id }))
        const resolved = await resolveSourceLyrics(answered, sourceId)
        return {
          lrc: resolved.lrc,
          lines: resolved.lines,
          wordLevel: resolved.wordLevel,
          ...(resolved.pureMusic === true ? { pureMusic: true } : {}),
          raw: { ...(resolved.raw || {}) },
          translation: resolved.translation || '',
          romaji: resolved.romaji || '',
        }
      } catch (error) { throw foliaError(error, sourceId) }
    }
  }
  if (hasMethod(lyrics, 'getChorusRanges')) {
    source.chorus = async (id) => {
      try { return await lyrics.getChorusRanges(String(id)) } catch { return null }
    }
  }
  if (hasMethod(lyrics, 'getAlternateArtistName')) {
    source.alternateArtistName = async (ctx, song) => {
      try { return String((await lyrics.getAlternateArtistName(fullSongOf(song))) ?? '') } catch { return '' }
    }
  }
}
