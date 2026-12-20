package com.breezeshaw.musiclibrary

import android.app.Application
import android.content.ComponentName
import android.net.ConnectivityManager
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.MoreExecutors
import com.breezeshaw.musiclibrary.data.PcPreferences
import com.breezeshaw.musiclibrary.data.PcPlaylist
import com.breezeshaw.musiclibrary.data.BigPlaylist
import com.breezeshaw.musiclibrary.data.BigPlaylistSong
import com.breezeshaw.musiclibrary.data.BigPlaylistSummary
import com.breezeshaw.musiclibrary.data.PcSync
import com.breezeshaw.musiclibrary.data.PcSyncWorker
import com.breezeshaw.musiclibrary.data.PcTrack
import com.breezeshaw.musiclibrary.data.OnlinePlaylistDetail
import com.breezeshaw.musiclibrary.data.OnlinePlaylistSummary
import com.breezeshaw.musiclibrary.data.OnlineSong
import com.breezeshaw.musiclibrary.data.AppUpdateInfo
import com.breezeshaw.musiclibrary.data.NeteaseClient
import com.breezeshaw.musiclibrary.data.NeteaseAuthClient
import com.breezeshaw.musiclibrary.data.NeteaseSessionStore
import com.breezeshaw.musiclibrary.data.QqMusicClient
import com.breezeshaw.musiclibrary.data.QqSessionStore
import com.breezeshaw.musiclibrary.data.QqStream
import com.breezeshaw.musiclibrary.data.normalizePcServer
import com.breezeshaw.musiclibrary.data.Track
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

data class LibraryUiState(
    val tracks: List<Track> = emptyList(),
    val pcTracks: List<PcTrack> = emptyList(),
    val pcPlaylists: List<PcPlaylist> = emptyList(),
    val pcServer: String = "",
    val pcConfigured: Boolean = false,
    val pcBusy: Boolean = false,
    val pcError: String? = null,
    val pcMessage: String? = null,
    val pcLastSync: Long = 0L,
    val pcDownloading: Set<String> = emptySet(),
    val pcBulkRunning: Boolean = false,
    val pcStarUpdating: Set<String> = emptySet(),
    val pcPlaylistBusy: Boolean = false,
    val uploadingLocal: Set<Long> = emptySet(),
    val localMessage: String? = null,
    val onlinePlaylists: List<OnlinePlaylistSummary> = emptyList(),
    val onlinePlaylistsLoaded: Boolean = false,
    val onlinePlaylistsLoading: Boolean = false,
    val onlineDetail: OnlinePlaylistDetail? = null,
    val onlineDetailLoading: Boolean = false,
    val onlineError: String? = null,
    val onlineImporting: Boolean = false,
    val onlineImportMessage: String? = null,
    val bigPlaylists: List<BigPlaylistSummary> = emptyList(),
    val bigPlaylistsLoaded: Boolean = false,
    val bigPlaylistLoading: Boolean = false,
    val bigPlaylistDetailLoading: Boolean = false,
    val bigPlaylistDetail: BigPlaylist? = null,
    val bigPlaylistBusy: Boolean = false,
    val bigPlaylistError: String? = null,
    val bigPlaylistMessage: String? = null,
    val neteaseLoggedIn: Boolean = false,
    val neteaseLoginVisible: Boolean = false,
    val neteaseLoginQrUrl: String? = null,
    val neteaseLoginStatus: String? = null,
    val qqLoggedIn: Boolean = false,
    val updateInfo: AppUpdateInfo? = null,
    val updateChecking: Boolean = false,
    val updateDownloading: Boolean = false,
    val updateReadyPath: String? = null,
    val updateMessage: String? = null,
    val updateError: String? = null,
    val isScanning: Boolean = false,
    val error: String? = null,
    val nowPlaying: PlaybackItem? = null,
    val isPlaying: Boolean = false,
)

data class PlaybackItem(
    val key: String,
    val title: String,
    val artist: String,
    val uri: String,
)

class MainViewModel(application: Application) : AndroidViewModel(application) {
    private val repository = (application as MusicLibraryApplication).repository
    private val _uiState = MutableStateFlow(LibraryUiState())
    val uiState: StateFlow<LibraryUiState> = _uiState.asStateFlow()
    private val app = application
    private var neteaseLoginJob: Job? = null
    private var autoSkipBudget = 0
    private val controllerReady = CompletableDeferred<MediaController>()
    private val controllerFuture: ListenableFuture<MediaController>
    private var controller: MediaController? = null

    private val playbackListener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            _uiState.update { it.copy(isPlaying = isPlaying) }
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            val item = playbackItem(mediaItem) ?: return
            _uiState.update { it.copy(nowPlaying = item, error = null) }
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            if (playbackState == Player.STATE_ENDED) _uiState.update { it.copy(isPlaying = false) }
        }

        override fun onPlayerError(error: PlaybackException) {
            val active = controller
            if (autoSkipBudget > 0 && active?.hasNextMediaItem() == true) {
                autoSkipBudget--
                active.seekToNextMediaItem()
                _uiState.update {
                    it.copy(
                        isPlaying = false,
                        error = null,
                        onlineImportMessage = "“${it.nowPlaying?.title ?: "在线歌曲"}”播放失败，已自动跳到下一首。",
                    )
                }
                return
            }
            _uiState.update {
                it.copy(
                    isPlaying = false,
                    error = "播放“${it.nowPlaying?.title ?: "未知歌曲"}”失败：${error.message ?: error.errorCodeName}",
                )
            }
        }
    }

    init {
        controllerFuture = MediaController.Builder(
            app,
            SessionToken(app, ComponentName(app, PlaybackService::class.java)),
        ).buildAsync()
        controllerFuture.addListener(
            {
                try {
                    val ready = controllerFuture.get()
                    controller = ready
                    ready.addListener(playbackListener)
                    ready.currentMediaItem?.let { item ->
                        playbackItem(item)?.let { current -> _uiState.update { it.copy(nowPlaying = current) } }
                    }
                    _uiState.update { it.copy(isPlaying = ready.isPlaying) }
                    controllerReady.complete(ready)
                } catch (error: Exception) {
                    controllerReady.completeExceptionally(error)
                    _uiState.update { it.copy(error = "无法连接后台播放服务：${error.message ?: "未知错误"}") }
                }
            },
            MoreExecutors.directExecutor(),
        )
        viewModelScope.launch {
            val cached = withContext(Dispatchers.IO) { repository.cachedTracks() }
            val cachedPc = withContext(Dispatchers.IO) { repository.cachedRemoteTracks() }
            val config = PcPreferences.read(app)
            _uiState.update {
                it.copy(
                    tracks = cached,
                    pcTracks = cachedPc,
                    pcServer = config?.server.orEmpty(),
                    pcConfigured = config != null,
                    pcLastSync = PcPreferences.lastSync(app),
                    neteaseLoggedIn = NeteaseSessionStore.read(app) != null,
                    qqLoggedIn = QqSessionStore.read(app) != null,
                )
            }
            if (config != null) {
                syncPc()
                checkForAppUpdate()
            }
        }
    }

    fun refresh() {
        if (_uiState.value.isScanning) return
        viewModelScope.launch {
            _uiState.update { it.copy(isScanning = true, error = null) }
            try {
                val tracks = withContext(Dispatchers.IO) { repository.refresh() }
                _uiState.update { it.copy(tracks = tracks, isScanning = false) }
            } catch (error: SecurityException) {
                _uiState.update { it.copy(isScanning = false, error = "需要读取音频权限才能扫描本机音乐。") }
            } catch (error: Exception) {
                _uiState.update { it.copy(isScanning = false, error = "扫描本机音乐失败：${error.message ?: "未知错误"}") }
            }
        }
    }

    fun play(track: Track) {
        val tracks = _uiState.value.tracks.ifEmpty { listOf(track) }
        val items = tracks.map { PlaybackItem("local:${it.mediaId}", it.title, it.artist, it.uri) }
        val start = tracks.indexOfFirst { it.mediaId == track.mediaId }.coerceAtLeast(0)
        _uiState.update { it.copy(nowPlaying = items[start], isPlaying = false, error = null) }
        viewModelScope.launch {
            val active = playbackController() ?: return@launch
            active.setMediaItems(items.map(::mediaItem), start, 0)
            autoSkipBudget = 0
            active.prepare()
            active.play()
        }
    }

    fun playPc(track: PcTrack) {
        val tracks = _uiState.value.pcTracks.ifEmpty { listOf(track) }
        val items = tracks.mapNotNull { pc ->
            val localPath = pc.offlinePath?.takeIf { File(it).exists() }
            val url = localPath?.let { Uri.fromFile(File(it)).toString() } ?: PcSync.streamUrl(app, pc.id)
            url?.let { PlaybackItem("pc:${pc.id}", pc.title, pc.artist, it) }
        }
        val start = items.indexOfFirst { it.key == "pc:${track.id}" }
        if (start < 0) {
            _uiState.update { it.copy(error = "无法取得“${track.title}”的播放地址") }
            return
        }
        _uiState.update { it.copy(nowPlaying = items[start], isPlaying = false, error = null) }
        viewModelScope.launch {
            val active = playbackController() ?: return@launch
            active.setMediaItems(items.map(::mediaItem), start, 0)
            autoSkipBudget = 0
            active.prepare()
            active.play()
        }
    }

    private fun matchPhoneLocal(song: OnlineSong): Track? {
        fun key(value: String) = value.lowercase().filter { it.isLetterOrDigit() }
        val title = key(song.title)
        if (title.isEmpty()) return null
        val artists = song.artist.split('/', '、', ';', '&').map(::key).filter { it.length > 1 }
        return _uiState.value.tracks.firstOrNull { track ->
            if (key(track.title) != title) false
            else {
                val localArtist = key(track.artist)
                localArtist.isNotEmpty() && (localArtist in artists || artists.any { it.contains(localArtist, true) || localArtist.contains(it, true) })
            }
        }
    }

    private suspend fun resolveMobileItem(song: OnlineSong): PlaybackItem? {
        return try {
            matchPhoneLocal(song)?.let { local ->
                return PlaybackItem("local:${local.mediaId}", local.title, local.artist, local.uri)
            }
            // Unified-source priority for the POC: a current PC-library match
            // (preferring a downloaded file) stays inside the same queue.
            matchPcTrack(song, _uiState.value.pcTracks)?.let { localPc ->
                val offline = localPc.offlinePath?.takeIf { File(it).exists() }
                val url = offline?.let { Uri.fromFile(File(it)).toString() } ?: PcSync.streamUrl(app, localPc.id)
                if (!url.isNullOrBlank()) {
                    return PlaybackItem("pc:${localPc.id}", localPc.title, localPc.artist, url)
                }
            }
            when (song.provider) {
                "netease" -> {
                    val stream = NeteaseClient.resolveSong(app, song.id)
                    if (stream.trialOnly) null
                    else PlaybackItem("netease:${song.id}", song.title, song.artist, stream.url)
                }
                "qq" -> {
                    val mid = QqMusicClient.songMidFromExternalUrl(song.externalUrl) ?: return null
                    val stream = QqMusicClient.resolveSong(mid, QqSessionStore.read(app))
                    PlaybackItem("qq:${song.id}", song.title, song.artist, stream.url)
                }
                else -> null
            }
        } catch (_: Exception) {
            null
        }
    }

    private suspend fun resolveBigPlaylistSong(song: BigPlaylistSong): PlaybackItem? {
        for (candidate in listOf(song.toOnlineSong()) + song.alternates) {
            val item = resolveMobileItem(candidate)
            if (item != null) return item
        }
        return null
    }

    /**
     * POC: build a real Media3 queue from up to 12 successive tracks of the
     * currently opened online playlist. Only full streams are queued; previews,
     * login-gated and unavailable tracks are skipped and reported.
     */
    private fun playOnlineQueueFrom(song: OnlineSong) {
        viewModelScope.launch {
            _uiState.update { it.copy(onlineError = null, onlineImportMessage = "正在解析手机播放队列…") }
            try {
                val songs = _uiState.value.onlineDetail?.songs ?: listOf(song)
                val start = songs.indexOfFirst { it.id == song.id && it.provider == song.provider }.coerceAtLeast(0)
                val candidates = songs.drop(start).take(12)
                val items = ArrayList<PlaybackItem>()
                var firstResolvedCandidate: OnlineSong? = null
                var skipped = 0
                for (candidate in candidates) {
                    val item = withContext(Dispatchers.IO) { resolveMobileItem(candidate) }
                    if (item == null) skipped++
                    else {
                        if (items.isEmpty()) firstResolvedCandidate = candidate
                        items += item
                    }
                }
                if (items.isEmpty()) {
                    throw IllegalStateException("从这首起的最近 ${candidates.size} 首都没有完整可播放地址（可能需要登录或会员）")
                }
                val active = playbackController() ?: return@launch
                active.setMediaItems(items.map(::mediaItem), 0, 0)
                autoSkipBudget = items.size - 1
                active.prepare()
                active.play()
                val first = items.first()
                val phoneCount = items.count { it.key.startsWith("local:") }
                val localCount = items.count { it.key.startsWith("pc:") }
                val mobileOnlineCount = items.size - localCount - phoneCount
                val startNote = if (first.key == "${song.provider}:${song.id}") "从“${song.title}”开始"
                else if (firstResolvedCandidate?.id == song.id && firstResolvedCandidate?.provider == song.provider) {
                    "从“${song.title}”开始（使用本地/PC 源）"
                } else "“${song.title}”没有完整流已跳过，从“${first.title}”开始"
                _uiState.update {
                    it.copy(
                        nowPlaying = first,
                        isPlaying = false,
                        onlineError = null,
                        onlineImportMessage = "手机播放队列：$startNote，向后尝试 ${candidates.size} 首，可完整播放 ${items.size} 首（手机本机 $phoneCount、PC $localCount、手机在线 $mobileOnlineCount），跳过 $skipped 首。",
                    )
                }
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(
                        onlineImportMessage = null,
                        onlineError = "手机在线队列失败：${error.message ?: "未知错误"}",
                    )
                }
            }
        }
    }

    fun playNeteaseDirect(song: OnlineSong) {
        if (song.provider == "netease") playOnlineQueueFrom(song)
    }

    fun playQqDirect(song: OnlineSong) {
        if (song.provider == "qq") playOnlineQueueFrom(song)
    }

    /** POC: put one verified QQ stream and one verified NetEase stream in one Media3 queue. */
    fun playMixedQueuePoc() {
        viewModelScope.launch {
            _uiState.update { it.copy(onlineError = null) }
            try {
                val qq = withContext(Dispatchers.IO) { QqMusicClient.resolveSong("000XFMJL3VYXrh", QqSessionStore.read(app)) }
                val netease = withContext(Dispatchers.IO) { NeteaseClient.resolveSong(app, "29812407") }
                val items = listOf(
                    PlaybackItem("qq:468153720", "It’s Going Down Now", "Atlus Sound Team", qq.url),
                    PlaybackItem("netease:29812407", "チームの地力", "林ゆうき", netease.url),
                )
                val active = playbackController() ?: return@launch
                active.setMediaItems(items.map(::mediaItem), 0, 0)
                autoSkipBudget = 1
                active.prepare()
                active.play()
                _uiState.update { it.copy(nowPlaying = items.first(), isPlaying = false, error = null) }
            } catch (error: Exception) {
                _uiState.update { it.copy(onlineError = "跨平台队列试验失败：${error.message ?: "未知错误"}") }
            }
        }
    }

    /** POC: QR login for NetEase; the returned session cookie is encrypted with Android Keystore. */
    fun startNeteaseLogin() {
        neteaseLoginJob?.cancel()
        _uiState.update {
            it.copy(neteaseLoginVisible = true, neteaseLoginQrUrl = null, neteaseLoginStatus = "正在生成二维码…")
        }
        neteaseLoginJob = viewModelScope.launch {
            try {
                val start = withContext(Dispatchers.IO) { NeteaseAuthClient.requestQr() }
                _uiState.update {
                    it.copy(neteaseLoginQrUrl = start.url, neteaseLoginStatus = "请打开网易云音乐 App，扫描二维码登录")
                }
                repeat(90) {
                    delay(2000)
                    val checked = try {
                        withContext(Dispatchers.IO) { NeteaseAuthClient.checkQr(start.key) }
                    } catch (_: Exception) {
                        return@repeat
                    }
                    when (checked.code) {
                        800 -> {
                            _uiState.update { it.copy(neteaseLoginStatus = "二维码已过期，请关闭后重试") }
                            return@launch
                        }
                        802 -> _uiState.update { it.copy(neteaseLoginStatus = "已扫码，请在网易云音乐中确认登录") }
                        803 -> {
                            val cookie = checked.cookie
                            if (cookie.isNullOrBlank()) {
                                _uiState.update { it.copy(neteaseLoginStatus = "登录已确认，但没有收到会话凭据，请重试") }
                            } else {
                                withContext(Dispatchers.IO) { NeteaseSessionStore.save(app, cookie) }
                                _uiState.update {
                                    it.copy(
                                        neteaseLoggedIn = true,
                                        neteaseLoginVisible = false,
                                        neteaseLoginQrUrl = null,
                                        neteaseLoginStatus = "网易云登录已保存",
                                    )
                                }
                            }
                            return@launch
                        }
                    }
                }
                _uiState.update { it.copy(neteaseLoginStatus = "登录等待超时，请关闭后重试") }
            } catch (error: Exception) {
                _uiState.update { it.copy(neteaseLoginStatus = "生成登录二维码失败：${error.message ?: "未知错误"}") }
            }
        }
    }

    fun cancelNeteaseLogin() {
        neteaseLoginJob?.cancel()
        neteaseLoginJob = null
        _uiState.update { it.copy(neteaseLoginVisible = false, neteaseLoginQrUrl = null, neteaseLoginStatus = null) }
    }

    fun logoutNetease() {
        NeteaseSessionStore.clear(app)
        _uiState.update { it.copy(neteaseLoggedIn = false, neteaseLoginStatus = "已退出网易云绑定") }
    }

    fun refreshNeteaseLogin() {
        if (NeteaseSessionStore.read(app) != null) {
            neteaseLoginJob?.cancel()
            neteaseLoginJob = null
            _uiState.update {
                it.copy(
                    neteaseLoggedIn = true,
                    neteaseLoginVisible = false,
                    neteaseLoginQrUrl = null,
                    neteaseLoginStatus = null,
                    onlineError = null,
                )
            }
        }
    }

    fun refreshQqLogin() {
        _uiState.update { it.copy(qqLoggedIn = QqSessionStore.read(app) != null) }
    }

    private fun mediaItem(item: PlaybackItem): MediaItem =
        MediaItem.Builder()
            .setMediaId(item.key)
            .setUri(item.uri)
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(item.title)
                    .setArtist(item.artist)
                    .build(),
            )
            .build()

    private fun playbackItem(item: MediaItem?): PlaybackItem? {
        if (item == null) return null
        return PlaybackItem(
            key = item.mediaId,
            title = item.mediaMetadata.title?.toString().orEmpty(),
            artist = item.mediaMetadata.artist?.toString().orEmpty(),
            uri = item.localConfiguration?.uri?.toString().orEmpty(),
        )
    }

    private suspend fun playbackController(): MediaController? = try {
        controllerReady.await()
    } catch (error: Exception) {
        _uiState.update { it.copy(error = "后台播放服务不可用：${error.message ?: "未知错误"}") }
        null
    }

    fun downloadPc(track: PcTrack) {
        val config = PcPreferences.read(app) ?: return
        if (_uiState.value.pcDownloading.contains(track.id) || track.offlinePath?.let { File(it).exists() } == true) return
        viewModelScope.launch {
            _uiState.update { it.copy(pcDownloading = it.pcDownloading + track.id, pcError = null, pcMessage = null) }
            try {
                val saved = withContext(Dispatchers.IO) { PcSync.download(app, config, track) }
                _uiState.update { state ->
                    state.copy(
                        pcTracks = state.pcTracks.map { if (it.id == saved.id) saved else it },
                        pcDownloading = state.pcDownloading - track.id,
                        pcMessage = "“${track.title}”已下载到本机，可离线播放。",
                    )
                }
            } catch (error: Exception) {
                _uiState.update { it.copy(pcDownloading = it.pcDownloading - track.id, pcError = error.message ?: "下载失败") }
            }
        }
    }

    fun downloadRemainingPc() {
        val config = PcPreferences.read(app) ?: return
        if (_uiState.value.pcBulkRunning) return
        val pending = _uiState.value.pcTracks.filter { it.offlinePath?.let { path -> File(path).exists() } != true }
        if (pending.isEmpty()) return
        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    pcBulkRunning = true,
                    pcDownloading = pending.map { track -> track.id }.toSet(),
                    pcError = null,
                    pcMessage = "准备下载 ${pending.size} 首离线音频…",
                )
            }
            var completed = 0
            try {
                for (track in pending) {
                    _uiState.update { it.copy(pcMessage = "正在下载 ${completed + 1}/${pending.size}：${track.title}") }
                    val saved = withContext(Dispatchers.IO) { PcSync.download(app, config, track) }
                    completed += 1
                    _uiState.update { state ->
                        state.copy(pcTracks = state.pcTracks.map { if (it.id == saved.id) saved else it })
                    }
                }
                _uiState.update { it.copy(pcMessage = "离线下载完成：共 $completed 首。", pcBulkRunning = false, pcDownloading = emptySet()) }
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(
                        pcBulkRunning = false,
                        pcDownloading = emptySet(),
                        pcMessage = "已下载 $completed/${pending.size} 首，后续下载中断。",
                        pcError = error.message ?: "下载失败",
                    )
                }
            }
        }
    }

    fun togglePcStar(track: PcTrack) {
        val config = PcPreferences.read(app) ?: return
        if (_uiState.value.pcStarUpdating.contains(track.id)) return
        val target = !track.starred
        viewModelScope.launch {
            _uiState.update { it.copy(pcStarUpdating = it.pcStarUpdating + track.id, pcError = null) }
            try {
                val tracks = withContext(Dispatchers.IO) { PcSync.setStarred(app, config, track.id, target) }
                _uiState.update {
                    it.copy(
                        pcTracks = tracks,
                        pcStarUpdating = it.pcStarUpdating - track.id,
                        pcMessage = if (target) "已收藏“${track.title}”到 PC 主库。" else "已取消收藏“${track.title}”。",
                    )
                }
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(pcStarUpdating = it.pcStarUpdating - track.id, pcError = error.message ?: "更新收藏状态失败")
                }
            }
        }
    }

    fun addTrackToPcPlaylist(playlist: PcPlaylist, track: PcTrack) {
        val config = PcPreferences.read(app) ?: return
        if (playlist.songIds.contains(track.id)) {
            _uiState.update { it.copy(pcError = null, pcMessage = "“${track.title}”已经在歌单“${playlist.name}”中。") }
            return
        }
        if (_uiState.value.pcPlaylistBusy) return
        viewModelScope.launch {
            _uiState.update { it.copy(pcPlaylistBusy = true, pcError = null) }
            try {
                val playlists = withContext(Dispatchers.IO) { PcSync.addSongToPlaylist(config, playlist.id, track.id) }
                _uiState.update {
                    it.copy(pcPlaylists = playlists, pcPlaylistBusy = false, pcMessage = "已将“${track.title}”加入歌单“${playlist.name}”。")
                }
            } catch (error: Exception) {
                _uiState.update { it.copy(pcPlaylistBusy = false, pcError = error.message ?: "加入歌单失败") }
            }
        }
    }

    fun createPcPlaylistWithTrack(name: String, track: PcTrack) {
        val config = PcPreferences.read(app) ?: return
        val cleanName = name.trim().take(80)
        if (cleanName.isEmpty()) {
            _uiState.update { it.copy(pcError = "请填写歌单名称") }
            return
        }
        if (_uiState.value.pcPlaylistBusy) return
        viewModelScope.launch {
            _uiState.update { it.copy(pcPlaylistBusy = true, pcError = null) }
            try {
                val playlists = withContext(Dispatchers.IO) { PcSync.createPlaylistWithSong(config, cleanName, track.id) }
                _uiState.update {
                    it.copy(pcPlaylists = playlists, pcPlaylistBusy = false, pcMessage = "已新建歌单“$cleanName”并加入“${track.title}”。")
                }
            } catch (error: Exception) {
                _uiState.update { it.copy(pcPlaylistBusy = false, pcError = error.message ?: "新建歌单失败") }
            }
        }
    }

    fun renamePcPlaylist(playlistId: String, name: String) {
        val config = PcPreferences.read(app) ?: return
        val cleanName = name.trim().take(80)
        if (cleanName.isEmpty()) {
            _uiState.update { it.copy(pcError = "歌单名称不能为空") }
            return
        }
        if (_uiState.value.pcPlaylistBusy) return
        viewModelScope.launch {
            _uiState.update { it.copy(pcPlaylistBusy = true, pcError = null) }
            try {
                val playlists = withContext(Dispatchers.IO) { PcSync.renamePlaylist(config, playlistId, cleanName) }
                _uiState.update { it.copy(pcPlaylists = playlists, pcPlaylistBusy = false, pcMessage = "歌单已改名为“$cleanName”。") }
            } catch (error: Exception) {
                _uiState.update { it.copy(pcPlaylistBusy = false, pcError = error.message ?: "歌单改名失败") }
            }
        }
    }

    fun removeTrackFromPcPlaylist(playlistId: String, songId: String) {
        val config = PcPreferences.read(app) ?: return
        if (_uiState.value.pcPlaylistBusy) return
        val playlist = _uiState.value.pcPlaylists.firstOrNull { it.id == playlistId }
        val track = _uiState.value.pcTracks.firstOrNull { it.id == songId }
        viewModelScope.launch {
            _uiState.update { it.copy(pcPlaylistBusy = true, pcError = null) }
            try {
                val playlists = withContext(Dispatchers.IO) { PcSync.removeSongFromPlaylist(config, playlistId, songId) }
                _uiState.update {
                    it.copy(
                        pcPlaylists = playlists,
                        pcPlaylistBusy = false,
                        pcMessage = "已将“${track?.title ?: "歌曲"}”移出歌单“${playlist?.name ?: ""}”。",
                    )
                }
            } catch (error: Exception) {
                _uiState.update { it.copy(pcPlaylistBusy = false, pcError = error.message ?: "移出歌曲失败") }
            }
        }
    }

    fun deletePcPlaylist(playlistId: String) {
        val config = PcPreferences.read(app) ?: return
        if (_uiState.value.pcPlaylistBusy) return
        val name = _uiState.value.pcPlaylists.firstOrNull { it.id == playlistId }?.name ?: "歌单"
        viewModelScope.launch {
            _uiState.update { it.copy(pcPlaylistBusy = true, pcError = null) }
            try {
                val playlists = withContext(Dispatchers.IO) { PcSync.deletePlaylist(config, playlistId) }
                _uiState.update { it.copy(pcPlaylists = playlists, pcPlaylistBusy = false, pcMessage = "已删除歌单“$name”。") }
            } catch (error: Exception) {
                _uiState.update { it.copy(pcPlaylistBusy = false, pcError = error.message ?: "删除歌单失败") }
            }
        }
    }

    fun loadOnlinePlaylists(force: Boolean = false) {
        val config = PcPreferences.read(app)
        if (config == null) {
            _uiState.update { it.copy(onlineError = "请先在“PC 主库”页连接 PC 主库，再读取在线歌单。") }
            return
        }
        if (_uiState.value.onlinePlaylistsLoading || (_uiState.value.onlinePlaylistsLoaded && !force)) return
        viewModelScope.launch {
            _uiState.update { it.copy(onlinePlaylistsLoading = true, onlineError = null) }
            val collected = ArrayList<OnlinePlaylistSummary>()
            val errors = ArrayList<String>()
            for ((provider, label) in listOf("qq" to "QQ 音乐", "netease" to "网易云音乐")) {
                try {
                    collected += withContext(Dispatchers.IO) { PcSync.fetchOnlinePlaylists(config, provider) }
                } catch (error: Exception) {
                    errors += "$label：${error.message ?: "读取失败"}"
                }
            }
            _uiState.update {
                it.copy(
                    onlinePlaylists = collected,
                    onlinePlaylistsLoaded = true,
                    onlinePlaylistsLoading = false,
                    onlineError = errors.joinToString("\n").ifEmpty { null },
                )
            }
        }
    }

    fun openOnlinePlaylist(playlist: OnlinePlaylistSummary) {
        val config = PcPreferences.read(app) ?: return
        if (_uiState.value.onlineDetailLoading) return
        viewModelScope.launch {
            _uiState.update { it.copy(onlineDetail = null, onlineDetailLoading = true, onlineError = null, onlineImportMessage = null) }
            try {
                val detail = withContext(Dispatchers.IO) { PcSync.fetchOnlinePlaylist(config, playlist.provider, playlist.id) }
                _uiState.update { it.copy(onlineDetail = detail, onlineDetailLoading = false) }
            } catch (error: Exception) {
                _uiState.update { it.copy(onlineDetailLoading = false, onlineError = error.message ?: "读取歌单歌曲失败") }
            }
        }
    }

    fun closeOnlinePlaylist() {
        _uiState.update { it.copy(onlineDetail = null, onlineDetailLoading = false, onlineError = null, onlineImportMessage = null) }
    }

    fun loadBigPlaylists() {
        val config = PcPreferences.read(app) ?: return
        if (_uiState.value.bigPlaylistLoading) return
        viewModelScope.launch {
            _uiState.update { it.copy(bigPlaylistLoading = true, bigPlaylistError = null) }
            try {
                val list = withContext(Dispatchers.IO) { PcSync.fetchBigPlaylists(config) }
                _uiState.update { it.copy(bigPlaylists = list, bigPlaylistsLoaded = true, bigPlaylistLoading = false) }
            } catch (error: Exception) {
                _uiState.update { it.copy(bigPlaylistLoading = false, bigPlaylistError = "读取大歌单失败：${error.message ?: "未知错误"}") }
            }
        }
    }

    fun openBigPlaylist(id: String) {
        val config = PcPreferences.read(app) ?: return
        if (_uiState.value.bigPlaylistDetailLoading) return
        viewModelScope.launch {
            _uiState.update {
                it.copy(bigPlaylistDetailLoading = true, bigPlaylistError = null, bigPlaylistMessage = null, bigPlaylistDetail = null)
            }
            try {
                val detail = withContext(Dispatchers.IO) { PcSync.fetchBigPlaylist(config, id) }
                _uiState.update { it.copy(bigPlaylistDetail = detail, bigPlaylistDetailLoading = false) }
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(bigPlaylistDetailLoading = false, bigPlaylistError = "读取大歌单失败：${error.message ?: "未知错误"}")
                }
            }
        }
    }

    fun closeBigPlaylist() {
        _uiState.update {
            it.copy(bigPlaylistDetail = null, bigPlaylistDetailLoading = false, bigPlaylistError = null, bigPlaylistMessage = null)
        }
    }

    fun addOnlineSongToBigPlaylist(playlistId: String, song: OnlineSong) {
        val config = PcPreferences.read(app) ?: return
        if (_uiState.value.bigPlaylistBusy) return
        viewModelScope.launch {
            _uiState.update { it.copy(bigPlaylistBusy = true, bigPlaylistError = null, bigPlaylistMessage = null) }
            try {
                val change = withContext(Dispatchers.IO) { PcSync.addSongToBigPlaylist(config, playlistId, song) }
                val target = _uiState.value.bigPlaylists.firstOrNull { it.id == playlistId }
                _uiState.update { state ->
                    state.copy(
                        bigPlaylistBusy = false,
                        bigPlaylists = state.bigPlaylists.map {
                            if (it.id == playlistId) it.copy(songCount = change.playlist.songs.size) else it
                        },
                        bigPlaylistDetail = if (state.bigPlaylistDetail?.id == playlistId) change.playlist else state.bigPlaylistDetail,
                        bigPlaylistMessage = if (change.added > 0) {
                            "已将“${song.title}”加入大歌单“${target?.name ?: change.playlist.name}”。"
                        } else if (change.merged > 0) {
                            "已将“${song.title}”合并为同一首歌的另一平台备用音源。"
                        } else {
                            "“${song.title}”已经在大歌单“${target?.name ?: change.playlist.name}”中。"
                        },
                    )
                }
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(bigPlaylistBusy = false, bigPlaylistError = "添加到大歌单失败：${error.message ?: "未知错误"}")
                }
            }
        }
    }

    fun removeSongFromBigPlaylist(song: BigPlaylistSong) {
        val config = PcPreferences.read(app) ?: return
        val detail = _uiState.value.bigPlaylistDetail ?: return
        if (_uiState.value.bigPlaylistBusy) return
        viewModelScope.launch {
            _uiState.update { it.copy(bigPlaylistBusy = true, bigPlaylistError = null, bigPlaylistMessage = null) }
            try {
                val change = withContext(Dispatchers.IO) {
                    PcSync.removeSongFromBigPlaylist(config, detail.id, song.key)
                }
                _uiState.update { state ->
                    state.copy(
                        bigPlaylistBusy = false,
                        bigPlaylistDetail = change.playlist,
                        bigPlaylists = state.bigPlaylists.map {
                            if (it.id == detail.id) it.copy(songCount = change.playlist.songs.size) else it
                        },
                        bigPlaylistMessage = if (change.removed > 0) {
                            "已从大歌单“${detail.name}”移除“${song.title}”。"
                        } else {
                            "“${song.title}”已不在大歌单“${detail.name}”中。"
                        },
                    )
                }
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(bigPlaylistBusy = false, bigPlaylistError = "从大歌单删除失败：${error.message ?: "未知错误"}")
                }
            }
        }
    }

    /**
     * The saved big playlist has online-only rows, so resolve each remaining
     * row with the same local-phone -> PC -> online priority as the small
     * mobile queue, then put the playable results into one native Media3 queue.
     */
    fun playBigPlaylist(startKey: String? = null) {
        val detail = _uiState.value.bigPlaylistDetail ?: return
        if (_uiState.value.bigPlaylistBusy) return
        val start = if (startKey == null) 0 else detail.songs.indexOfFirst { it.key == startKey }.coerceAtLeast(0)
        val candidates = detail.songs.drop(start)
        if (candidates.isEmpty()) return
        viewModelScope.launch {
            _uiState.update {
                it.copy(bigPlaylistBusy = true, bigPlaylistError = null, bigPlaylistMessage = "正在解析大歌单“${detail.name}”…")
            }
            try {
                val items = ArrayList<PlaybackItem>()
                var skipped = 0
                for ((index, candidate) in candidates.withIndex()) {
                    if (index % 10 == 0) {
                        _uiState.update {
                            it.copy(bigPlaylistMessage = "正在解析大歌单“${detail.name}”：$index/${candidates.size}…")
                        }
                    }
                    val item = withContext(Dispatchers.IO) { resolveBigPlaylistSong(candidate) }
                    if (item == null) skipped++ else items += item
                }
                if (items.isEmpty()) throw IllegalStateException("这些歌曲都没有当前可用的完整播放地址")
                val active = playbackController() ?: throw IllegalStateException("播放器尚未就绪")
                active.setMediaItems(items.map(::mediaItem), 0, 0)
                autoSkipBudget = maxOf(0, items.size - 1)
                active.prepare()
                active.play()
                val phoneCount = items.count { it.key.startsWith("local:") }
                val pcCount = items.count { it.key.startsWith("pc:") }
                val onlineCount = items.size - phoneCount - pcCount
                _uiState.update {
                    it.copy(
                        bigPlaylistBusy = false,
                        bigPlaylistMessage = "大歌单“${detail.name}”：${items.size} 首可播放（手机本机 $phoneCount、PC $pcCount、手机在线 $onlineCount），跳过 $skipped 首。",
                    )
                }
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(bigPlaylistBusy = false, bigPlaylistError = "播放大歌单失败：${error.message ?: "未知错误"}")
                }
            }
        }
    }

    private fun isUpdateNetworkUnmetered(): Boolean = try {
        val connectivity = app.getSystemService(ConnectivityManager::class.java)
        !connectivity.isActiveNetworkMetered
    } catch (error: Exception) {
        false
    }

    /**
     * Check the PC Hub for a newer APK. On an unmetered network it downloads
     * and SHA-256-verifies the package; Android still owns the final install
     * confirmation, so the app never silently replaces itself.
     */
    fun checkForAppUpdate(manual: Boolean = false) {
        val config = PcPreferences.read(app)
        if (config == null) {
            if (manual) _uiState.update { it.copy(updateError = "请先到“PC 主库”页连接主库，再检查更新。") }
            return
        }
        if (_uiState.value.updateChecking || _uiState.value.updateDownloading) return
        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    updateChecking = true,
                    updateError = null,
                    updateMessage = if (manual) "正在检查更新…" else it.updateMessage,
                )
            }
            try {
                val latest = withContext(Dispatchers.IO) { PcSync.fetchLatestApp(config) }
                if (latest.versionCode <= BuildConfig.VERSION_CODE) {
                    _uiState.update {
                        it.copy(
                            updateChecking = false,
                            updateInfo = null,
                            updateReadyPath = null,
                            updateMessage = if (manual) "已是最新版本（${BuildConfig.VERSION_NAME}）。" else null,
                        )
                    }
                    return@launch
                }
                _uiState.update {
                    it.copy(
                        updateChecking = false,
                        updateInfo = latest,
                        updateReadyPath = null,
                        updateMessage = "发现新版本 ${latest.versionName}，准备下载…",
                    )
                }
                // Automatic checks never spend metered data. A manual tap on
                // "重新检查/下载" is an explicit choice to download anyway.
                if (!manual && !isUpdateNetworkUnmetered()) {
                    _uiState.update { it.copy(updateMessage = "发现新版本 ${latest.versionName}，请连接非计费 Wi‑Fi 后点“检查更新”。") }
                    return@launch
                }
                _uiState.update { it.copy(updateDownloading = true, updateMessage = "正在下载新版本 ${latest.versionName}…") }
                try {
                    val file = withContext(Dispatchers.IO) { PcSync.downloadAppUpdate(app, config, latest) }
                    _uiState.update {
                        it.copy(
                            updateDownloading = false,
                            updateReadyPath = file.absolutePath,
                            updateMessage = "新版本 ${latest.versionName} 已下载并通过校验，点“安装更新”完成安装。",
                        )
                    }
                } catch (error: Exception) {
                    _uiState.update {
                        it.copy(updateDownloading = false, updateError = "下载更新失败：${error.message ?: "未知错误"}")
                    }
                }
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(
                        updateChecking = false,
                        updateMessage = if (manual) null else it.updateMessage,
                        updateError = if (manual) "检查更新失败：${error.message ?: "未知错误"}" else null,
                    )
                }
            }
        }
    }

    fun dismissUpdateStatus() {
        _uiState.update { it.copy(updateMessage = null, updateError = null) }
    }

    fun importCurrentOnlinePlaylist() {
        val detail = _uiState.value.onlineDetail ?: return
        val config = PcPreferences.read(app) ?: return
        if (_uiState.value.onlineImporting) return
        viewModelScope.launch {
            _uiState.update { it.copy(onlineImporting = true, onlineError = null, onlineImportMessage = null) }
            try {
                val result = withContext(Dispatchers.IO) { PcSync.importOnlinePlaylist(config, detail.provider, detail.id) }
                if (result.imported) {
                    val playlists = withContext(Dispatchers.IO) { PcSync.fetchPlaylists(config) }
                    val missing = if (result.unmatchedTitles.isEmpty()) "" else
                        "；未匹配 ${result.unmatchedCount} 首：${result.unmatchedTitles.take(3).joinToString("、")}${if (result.unmatchedTitles.size > 3) " 等" else ""}"
                    _uiState.update {
                        it.copy(
                            onlineImporting = false,
                            pcPlaylists = playlists,
                            onlineImportMessage = "已创建 PC 本地歌单“${result.playlistName}”：匹配 ${result.matchedCount}/${result.total} 首$missing",
                        )
                    }
                } else {
                    _uiState.update {
                        it.copy(
                            onlineImporting = false,
                            onlineImportMessage = "没有匹配到 PC 主库歌曲，未创建歌单（共 ${result.total} 首）。可先把对应歌曲收藏到本地主库后再试。",
                        )
                    }
                }
            } catch (error: Exception) {
                _uiState.update { it.copy(onlineImporting = false, onlineError = error.message ?: "导入本地歌单失败") }
            }
        }
    }

    fun uploadLocal(track: Track) {
        val config = PcPreferences.read(app)
        if (config == null) {
            _uiState.update { it.copy(localMessage = null, error = "请先到“PC 主库”页连接并登录 PC 主库，再上传本机歌曲。") }
            return
        }
        if (_uiState.value.uploadingLocal.contains(track.mediaId)) return
        viewModelScope.launch {
            _uiState.update { it.copy(uploadingLocal = it.uploadingLocal + track.mediaId, error = null, localMessage = "正在上传“${track.title}”到 PC 主库…") }
            try {
                val scanCompleted = withContext(Dispatchers.IO) { PcSync.upload(app, config, track) }
                val remote = withContext(Dispatchers.IO) { PcSync.sync(app, config) }
                _uiState.update {
                    it.copy(
                        uploadingLocal = it.uploadingLocal - track.mediaId,
                        pcTracks = remote,
                        pcLastSync = PcPreferences.lastSync(app),
                        localMessage = if (scanCompleted) "“${track.title}”已上传到 PC 并完成扫描，可在 PC 主库看到。" else "“${track.title}”已上传到 PC；等待 PC 扫描完成后点“立即同步”。",
                    )
                }
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(uploadingLocal = it.uploadingLocal - track.mediaId, localMessage = null, error = error.message ?: "上传失败")
                }
            }
        }
    }

    fun connectPc(serverInput: String, usernameInput: String, password: String) {
        if (_uiState.value.pcBusy) return
        viewModelScope.launch {
            _uiState.update { it.copy(pcBusy = true, pcError = null, pcMessage = "正在连接 PC 主库…") }
            try {
                val config = com.breezeshaw.musiclibrary.data.PcServerConfig(
                    server = normalizePcServer(serverInput),
                    username = usernameInput.trim().ifEmpty { throw IllegalArgumentException("请填写用户名") },
                    password = password.ifEmpty { throw IllegalArgumentException("请填写密码") },
                )
                val info = withContext(Dispatchers.IO) { PcSync.test(config) }
                PcPreferences.save(app, config)
                val tracks = withContext(Dispatchers.IO) { PcSync.sync(app, config) }
                val playlists = withContext(Dispatchers.IO) { PcSync.fetchPlaylists(config) }
                PcSyncWorker.schedule(app)
                _uiState.update {
                    it.copy(
                        pcTracks = tracks,
                        pcPlaylists = playlists,
                        pcServer = config.server,
                        pcConfigured = true,
                        pcBusy = false,
                        pcError = null,
                        pcMessage = "已连接 ${info.type.ifEmpty { "PC 主库" }}${if (info.serverVersion.isNotEmpty()) " ${info.serverVersion}" else ""}，已同步 ${tracks.size} 首",
                        pcLastSync = PcPreferences.lastSync(app),
                    )
                }
                checkForAppUpdate()
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(pcBusy = false, pcMessage = null, pcError = error.message ?: "连接 PC 主库失败")
                }
            }
        }
    }

    fun syncPc() {
        if (_uiState.value.pcBusy) return
        val config = PcPreferences.read(app) ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(pcBusy = true, pcError = null, pcMessage = "正在同步 PC 主库…") }
            try {
                val tracks = withContext(Dispatchers.IO) { PcSync.sync(app, config) }
                val playlists = withContext(Dispatchers.IO) { PcSync.fetchPlaylists(config) }
                _uiState.update {
                    it.copy(
                        pcTracks = tracks,
                        pcPlaylists = playlists,
                        pcBusy = false,
                        pcError = null,
                        pcMessage = "已同步 ${tracks.size} 首；仅使用非计费 Wi‑Fi，每 12 小时后台检查一次",
                        pcLastSync = PcPreferences.lastSync(app),
                    )
                }
            } catch (error: Exception) {
                _uiState.update { it.copy(pcBusy = false, pcMessage = null, pcError = error.message ?: "同步 PC 主库失败") }
            }
        }
    }

    fun disconnectPc() {
        PcPreferences.clear(app)
        PcSyncWorker.cancel(app)
        _uiState.update {
            it.copy(
                pcConfigured = false,
                pcServer = "",
                pcTracks = emptyList(),
                pcPlaylists = emptyList(),
                pcError = null,
                pcMessage = "已断开 PC 主库；本机音乐库不受影响。",
                pcLastSync = 0,
                pcDownloading = emptySet(),
                pcBulkRunning = false,
                pcStarUpdating = emptySet(),
                pcPlaylistBusy = false,
                onlinePlaylists = emptyList(),
                onlinePlaylistsLoaded = false,
                onlinePlaylistsLoading = false,
                onlineDetail = null,
                onlineDetailLoading = false,
                onlineError = null,
                onlineImporting = false,
                onlineImportMessage = null,
            )
        }
    }

    fun togglePlayback() {
        viewModelScope.launch {
            val active = playbackController() ?: return@launch
            if (active.isPlaying) {
                active.pause()
            } else {
                if (active.playbackState == Player.STATE_ENDED) active.seekTo(0)
                active.play()
            }
        }
    }

    fun skipNext() {
        viewModelScope.launch { playbackController()?.seekToNextMediaItem() }
    }

    fun skipPrevious() {
        viewModelScope.launch { playbackController()?.seekToPreviousMediaItem() }
    }

    override fun onCleared() {
        MediaController.releaseFuture(controllerFuture)
        controller = null
        super.onCleared()
    }
}
