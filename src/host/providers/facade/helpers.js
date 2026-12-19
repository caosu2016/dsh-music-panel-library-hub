/**
 * providers facade 的共享 DTO 映射。
 */
import * as ND from '../navidrome.js'

export function navidromeConfig(session) {
  const s = session !== null && typeof session === 'object' ? session : {}
  return {
    server: String(s.server ?? ''),
    username: String(s.username ?? ''),
    salt: String(s.salt ?? ''),
    token: String(s.token ?? ''),
    // Only present when the user opted into the native complete-library list.
    password: String(s.password ?? ''),
    nativeSongs: s.nativeSongs === true,
  }
}

/**
 * A queue row with the full entity surface the client reads. Navidrome songs
 * already carry these fields; the row is rebuilt so the shape does not depend on
 * which platform produced it.
 */
export function shape(provider, song) {
  const durationSec = Number(song.durationSec) || Number(song.interval) || 0
  return {
    provider,
    id: String(song.id ?? ''),
    title: song.title || song.name || '',
    artist: Array.isArray(song.artists) ? song.artists.join(' / ') : String(song.artist || ''),
    album: song.album || '',
    albumId: String(song.albumId || song.album_id || ''),
    durationSec,
    coverUrl: song.cover || song.coverUrl || '',
    qualityHint: '',

    // ── Full entity, so no provider field is silently dropped ────────────
    durationMs: Number(song.durationMs) || durationSec * 1000,
    fee: 0,
    artistsDetail: null,
    albumDetail: null,
    aliases: [],
    translatedNames: [],
    publishTime: 0,
    popularity: 0,
    songType: 0,
    mvId: '',
    isVideo: false,
    copyright: 0,
    resourceState: null,
    noCopyright: null,
    privilegeDetail: null,
    availableQualities: [],
    variant: null,
    fileId: 0,
  }
}
