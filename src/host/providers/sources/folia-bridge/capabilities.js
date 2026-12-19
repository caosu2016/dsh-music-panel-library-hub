/**
 * Folia 能力族 → 本插件的能力声明表。
 *
 * 这张表是「声明与实现同源」的唯一出处：
 * 上游定义里有哪个方法，这里对应项才为 true，缺方法的入口根本不会挂到 source 上。
 * 纯函数：只读能力族对象，不碰网络、不碰状态，因此可以单测。
 */
import { hasMethod } from './errors.js'

/**
 * @param {Record<string, any>} caps Folia 定义的 capabilities（`search@1` 这样的键）
 * @returns {Record<string, boolean>} 本插件的能力声明
 */
export function declaredCapabilities(caps) {
  const families = caps !== null && typeof caps === 'object' ? caps : {}
  const search = families['search@1']
  const songsFamily = families['songs@1']
  const playback = families['playback.audio@1']
  const lyrics = families['lyrics@1']
  const auth = families['auth@1']
  const library = families['library@1']
  const catalog = families['catalog@1']
  const recommendations = families['recommendations@1']
  const exploreCaps = families['explore@1']
  const mutations = families['mutations@1']
  const reports = families['reports@1']

  return {
    search: hasMethod(search, 'searchSongs'),
    searchAlbums: hasMethod(search, 'searchAlbums'),
    searchPlaylists: hasMethod(search, 'searchPlaylists'),
    playback: hasMethod(playback, 'getAudioSource'),
    lyrics: hasMethod(lyrics, 'getLyrics'),
    userPlaylists: hasMethod(library, 'getUserPlaylists'),
    playlistSongs: hasMethod(catalog, 'getPlaylistTracks'),
    likes: hasMethod(library, 'getLikedSongIds'),
    likeWrite: hasMethod(mutations, 'likeSong'),
    playlistAdd: hasMethod(mutations, 'updatePlaylistTracks'),
    artists: hasMethod(catalog, 'getArtistDetail') || hasMethod(catalog, 'getArtistSongs'),
    albums: hasMethod(catalog, 'getAlbumDetail') || hasMethod(catalog, 'getAlbumTracks'),
    qualityLevels: true,
    vip: hasMethod(auth, 'getLoginStatus'),
    loginQr: hasMethod(auth, 'startLogin') && hasMethod(auth, 'checkLogin'),
    auth: hasMethod(auth, 'getLoginStatus'),
    userLibrary: hasMethod(library, 'getUserPlaylists'),
    recommendations: hasMethod(recommendations, 'getDailySongs') || hasMethod(recommendations, 'getPersonalFm'),
    // 探索页：上游的 explore@1（网易云/QQ/汽水有，酷狗/波点没有）。
    explore: hasMethod(exploreCaps, 'getFeed'),
    wordByWordLyrics: hasMethod(lyrics, 'getLyrics'),
    userAlbums: hasMethod(library, 'getUserAlbums'),
    mutations: hasMethod(mutations, 'likeSong') || hasMethod(mutations, 'updatePlaylistTracks'),
    playlistTrackMutations: hasMethod(mutations, 'updatePlaylistTracks'),
    playlistSubscription: hasMethod(catalog, 'getSubscriptionStatus') || hasMethod(mutations, 'subscribePlaylist'),
    userCloud: hasMethod(catalog, 'getCloudTracks'),
    listeningRank: hasMethod(catalog, 'getListeningRankTracks'),
    historyRecommendations: hasMethod(recommendations, 'getHistoryDates') && hasMethod(recommendations, 'getHistorySongs'),
    // 听歌上报：只有实现了 report 的平台才声明（网易云有，酷狗/波点/汽水都没有）。
    playbackReports: hasMethod(reports, 'report'),
    // Folia 的 deriveFoliumSourceCapabilities 里剩下的几项：歌曲族（详情/可用性/替换/原页面）、
    // FM 模式目录、日推风格、推荐偏好。声明与实现同源：方法在哪一项才为 true。
    songDetail: Boolean(songsFamily),
    personalFmModes: recommendations?.personalFmModes === true,
    dailyStyleRecommendations: hasMethod(recommendations, 'getDailyStyleGroups'),
    recommendationPreferences: hasMethod(recommendations, 'getRecommendationPreferences')
      && hasMethod(recommendations, 'saveRecommendationPreferences'),
  }
}
