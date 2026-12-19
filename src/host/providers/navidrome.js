/**
 * Navidrome / Subsonic provider（按职责拆在 navidrome/*.js，这里保留导出面）。
 *
 * 认证、DTO 映射、原生 JWT 与查询 API 各自独立；路径与导出名保持不变。
 */

export { makeToken, credentialsFromPassword, normalizeServer, authQuery, ping } from './navidrome/auth.js';
export { artistsOf, songOf, replayGainOf, albumOf, artistOf } from './navidrome/shapes.js';
export { forgetNativeToken, forgetAllNativeTokens } from './navidrome/native.js';
export { search, searchAlbums, songGain, resolveStream, coverArtUrl, songs, nativeSongs, artists, albums, artistAlbums, albumSongs, setStarred, starredIds, addSongToPlaylist, myPlaylists, playlistSongs, playlistSongsPage, lyric } from './navidrome/api.js';
