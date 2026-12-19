/**
 * Subsonic DTO → 插件形状：歌曲、专辑、歌手与 ReplayGain。
 */


export function artistsOf(item) {
  const list = Array.isArray(item.artists) ? item.artists : []
  const names = list
    .map((artist) => (artist !== null && typeof artist === 'object' ? String(artist.name ?? '') : ''))
    .filter((name) => name !== '')
  if (names.length > 0) return names.join(' / ')
  return typeof item.artist === 'string' ? item.artist : ''
}

export function songOf(item) {
  if (item === null || typeof item !== 'object') return null
  const id = String(item.id ?? '')
  if (id === '') return null
  return {
    provider: 'navidrome',
    id,
    title: String(item.title ?? ''),
    artist: artistsOf(item),
    album: String(item.album ?? ''),
    // Subsonic's search3 and getAlbum both report albumId, so the panel can use
    // its shared album route (`/online/album?id=…`) exactly as it does for the
    // Chinese platforms instead of a Navidrome-only browse path.
    albumId: String(item.albumId ?? ''),
    albumArtist: String(item.albumArtist ?? item.displayAlbumArtist ?? item.artist ?? ''),
    durationSec: Number(item.duration) || 0,
    // Covers need the stored token, so the browser asks the Host proxy by id.
    // coverUrl stays empty: the generic /online/cover route would reject a
    // self-hosted host.
    coverUrl: '',
    coverArtId: String(item.coverArt ?? ''),
    // OpenSubsonic reports ReplayGain per song; Folia treats it as the song's tag
    // gain (with its +4 dB target offset applied by the balance rules).
    replayGain: replayGainOf(item),
    qualityHint: '',
  }
}

/**
 * Search songs by free text.
 *
 * `search3.view` is the current form (ID3); `search2.view`/`search.view` are the
 * legacy fallbacks for servers older than 1.8. Navidrome 0.64 supports search3.
 */

export function numberOrNull(value) {
  if (value === undefined || value === null || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** OpenSubsonic `replayGain` blob → the two gains the balance understands. */
export function replayGainOf(item) {
  const raw = item === null || typeof item !== 'object' ? null : item.replayGain
  if (raw === null || typeof raw !== 'object') return null
  const trackGain = numberOrNull(raw.trackGain)
  const albumGain = numberOrNull(raw.albumGain)
  if (trackGain === null && albumGain === null) return null
  return {
    trackGain,
    albumGain,
    trackPeak: numberOrNull(raw.trackPeak),
    albumPeak: numberOrNull(raw.albumPeak),
  }
}

/**
 * The full song payload for one id: OpenSubsonic only sends ReplayGain here, so the
 * playing track's gain is read on demand rather than with every list.
 *
 * @returns {Promise<{ trackGain: number | null, albumGain: number | null }>}
 */

export function songFromNative(item) {
  if (item === null || typeof item !== 'object') return null
  const id = String(item.id ?? '')
  if (id === '') return null
  const hasCover = item.hasCoverArt === true || String(item.coverArtId ?? '') !== ''
  return {
    provider: 'navidrome',
    id,
    title: String(item.title ?? ''),
    artist: String(item.artist ?? ''),
    album: String(item.album ?? ''),
    // The native API reports albumId too, so paged rows also open the shared
    // album view.
    albumId: String(item.albumId ?? ''),
    albumArtist: String(item.albumArtist ?? item.artist ?? ''),
    durationSec: Math.round(Number(item.duration) || 0),
    coverUrl: '',
    // Navidrome serves a song's cover under `mf-<songId>`, the same id the
    // Subsonic layer reports, so the existing proxy keeps working.
    coverArtId: hasCover ? 'mf-' + id : item.albumId ? 'al-' + String(item.albumId) : '',
    qualityHint: '',
  }
}

/** Native sort fields, keyed by the panel's preference names. */

export function albumOf(item) {
  if (item === null || typeof item !== 'object') return null
  const id = String(item.id ?? '')
  if (id === '') return null
  return {
    provider: 'navidrome',
    id,
    name: String(item.name ?? ''),
    artist: String(item.artist ?? ''),
    artistId: String(item.artistId ?? ''),
    songCount: Number(item.songCount) || 0,
    year: Number(item.year) || 0,
    coverArtId: String(item.coverArt ?? ''),
  }
}

export function artistOf(item) {
  if (item === null || typeof item !== 'object') return null
  const id = String(item.id ?? '')
  if (id === '') return null
  return {
    provider: 'navidrome',
    id,
    name: String(item.name ?? ''),
    albumCount: Number(item.albumCount) || 0,
    coverArtId: String(item.coverArt ?? ''),
  }
}

/**
 * Every artist, flattened from getArtists' alphabetical index groups.
 *
 * This feeds the header card only: opening one lists that artist's albums,
 * whose rows go through the shared album view, so no artist-detail endpoint is
 * needed.
 */
