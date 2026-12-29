package com.breezeshaw.musiclibrary

import android.app.Application
import android.content.ComponentName
import android.net.ConnectivityManager
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.Observer
import androidx.lifecycle.viewModelScope
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import androidx.work.WorkInfo
import androidx.work.WorkManager
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.MoreExecutors
import com.breezeshaw.musiclibrary.data.PcPreferences
import com.breezeshaw.musiclibrary.data.PcPlaylist
import com.breezeshaw.musiclibrary.data.BigPlaylist
import com.breezeshaw.musiclibrary.data.AudioBinding
import com.breezeshaw.musiclibrary.data.AudioBindingSource
import com.breezeshaw.musiclibrary.data.BigPlaylistBindingStore
import com.breezeshaw.musiclibrary.data.BigPlaylistDownloadJobStore
import com.breezeshaw.musiclibrary.data.BigPlaylistOfflineStore
import com.breezeshaw.musiclibrary.data.BigPlaylistSong
import com.breezeshaw.musiclibrary.data.BigPlaylistSummary
import com.breezeshaw.musiclibrary.data.OfflineAudio
import com.breezeshaw.musiclibrary.data.OfflineBigPlaylist
import com.breezeshaw.musiclibrary.data.PendingDownloadJob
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
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

private const val MIN_BIG_PLAYLIST_FREE_BYTES = 200L * 1024 * 1024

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
    val bigPlaylistsFromCacheOnly: Boolean = false,
    val offlineBigPlaylists: List<OfflineBigPlaylist> = emptyList(),
    val bigPlaylistDownloadProgress: BigPlaylistDownloadProgress? = null,
    val bigPlaylistBindings: Map<String, AudioBinding> = emptyMap(),
    val playbackMode: PlaybackMode = PlaybackMode.SEQUENTIAL,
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
    val playbackPositionMs: Long = 0L,
    val playbackDurationMs: Long = 0L,
    val bufferedPositionMs: Long = 0L,
    val playbackQueue: List<PlaybackItem> = emptyList(),
    val playbackQueueIndex: Int = -1,
    val sleepTimerOption: SleepTimerOption = SleepTimerOption.OFF,
    val sleepTimerRemainingMs: Long? = null,
)

data class PlaybackItem(
    val key: String,
    val title: String,
    val artist: String,
    val uri: String,
)

data class BigPlaylistDownloadProgress(
    val playlistId: String,
    val playlistName: String,
    val processed: Int,
    val total: Int,
    val available: Int,
    val bytes: Long,
    val currentTitle: String = "",
    val waitingForNetwork: Boolean = false,
)

private data class ResolvedBigSong(
    val songKey: String,
    val originalIndex: Int,
    val item: PlaybackItem,
)

private data class BigPlaylistScan(
    val playlist: BigPlaylist,
    val resolved: List<ResolvedBigSong>,
    val pcStreamAllowed: Boolean,
)

class MainViewModel(application: Application) : AndroidViewModel(application) {
    private val repository = (application as MusicLibraryApplication).repository
    private val _uiState = MutableStateFlow(LibraryUiState())
    val uiState: StateFlow<LibraryUiState> = _uiState.asStateFlow()
    private val app = application
    private var neteaseLoginJob: Job? = null
    private var autoSkipBudget = 0
    /** Bumped for every new Media3 queue so an in-flight fallback can never retarget a newer queue. */
    private var queueRevision = 0
    /** Online candidates for each queue slot, used when a PC stream fails at playback time. */
    private var onlineFallbackByIndex: List<List<OnlineSong>> = emptyList()
    private val onlineFallbackAttempted = mutableSetOf<Int>()
    /** Process-lifetime only: closing the app (or a playlist update) drops this cache. */
    private val bigPlaylistScans = mutableMapOf<String, BigPlaylistScan>()
    private var bigPlaylistDetailRequest = 0
    private var pendingDownloadJob: PendingDownloadJob? = null
    private var activeBigPlaylistId: String? = null
    private var sleepTimerDeadlineMs: Long? = null
    private val downloadWorkInfos = WorkManager.getInstance(app).getWorkInfosForUniqueWorkLiveData(
        BigPlaylistDownloadWorker.UNIQUE_WORK_NAME,
    )
    private val downloadWorkObserver = Observer<List<WorkInfo>> { infos -> handleDownloadWorkInfos(infos) }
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
            if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO ||
                reason == Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT
            ) {
                if (_uiState.value.sleepTimerOption == SleepTimerOption.END_OF_TRACK) {
                    controller?.pause()
                    clearSleepTimer()
                }
            }
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            if (playbackState == Player.STATE_ENDED) {
                _uiState.update { it.copy(isPlaying = false) }
                if (_uiState.value.sleepTimerOption == SleepTimerOption.END_OF_TRACK) clearSleepTimer()
            }
        }

        override fun onEvents(player: Player, events: Player.Events) {
            updatePlaybackSnapshot(player)
        }

        override fun onPlayerError(error: PlaybackException) {
            val active = controller
            val failedIndex = active?.currentMediaItemIndex ?: -1
            val failedItem = active?.currentMediaItem?.let(::playbackItem) ?: _uiState.value.nowPlaying
            val bigPlaylistId = activeBigPlaylistId
            val candidates = onlineFallbackByIndex.getOrNull(failedIndex).orEmpty()
            if (failedItem != null && failedItem.key.startsWith("pc:") &&
                candidates.isNotEmpty() && onlineFallbackAttempted.add(failedIndex)
            ) {
                // The PC library was reachable when this queue was built but is
                // not anymore (Wi-Fi lost, PC slept, stream restart). Give this
                // same song one chance through the phone's online sources
                // before falling back to the old "skip to next" safety net.
                val revision = queueRevision
                viewModelScope.launch {
                    val replacement = withContext(Dispatchers.IO) { resolveFirstOnlineFallback(candidates) }
                    val current = controller
                    if (revision != queueRevision || current == null) return@launch
                    val stillSameItem = current.currentMediaItemIndex == failedIndex &&
                        current.currentMediaItem?.mediaId == failedItem.key
                    if (!stillSameItem) return@launch
                    if (replacement == null) {
                        handlePlaybackFailure(failedItem, error, bigPlaylistId)
                        return@launch
                    }
                    current.replaceMediaItem(failedIndex, mediaItem(replacement))
                    current.prepare()
                    current.play()
                    val note = "《${failedItem.title}》连不上 PC 主库，已自动改用手机在线源播放。"
                    _uiState.update {
                        it.copy(
                            nowPlaying = replacement,
                            isPlaying = false,
                            error = null,
                            onlineImportMessage = note,
                            bigPlaylistMessage = if (bigPlaylistId != null) note else it.bigPlaylistMessage,
                        )
                    }
                    if (bigPlaylistId != null) bigPlaylistScans.remove(bigPlaylistId)
                }
                return
            }
            handlePlaybackFailure(failedItem, error, bigPlaylistId)
        }
    }

    private fun handlePlaybackFailure(failedItem: PlaybackItem?, error: PlaybackException, bigPlaylistId: String?) {
        val active = controller
        val failedTitle = failedItem?.title ?: _uiState.value.nowPlaying?.title ?: "在线歌曲"
        if (autoSkipBudget > 0 && active?.hasNextMediaItem() == true) {
            autoSkipBudget--
            active.seekToNextMediaItem()
            if (bigPlaylistId != null) bigPlaylistScans.remove(bigPlaylistId)
            _uiState.update {
                it.copy(
                    isPlaying = false,
                    error = null,
                    onlineImportMessage = "“$failedTitle”播放失败，已自动跳到下一首。",
                    bigPlaylistMessage = if (bigPlaylistId != null) {
                        "“$failedTitle”播放失败，已自动跳到下一首；下次播放大歌单会重新扫描可播状态。"
                    } else {
                        it.bigPlaylistMessage
                    },
                )
            }
            return
        }
        if (bigPlaylistId != null) bigPlaylistScans.remove(bigPlaylistId)
        val message = "播放“${failedTitle}”失败：${error.message ?: error.errorCodeName}"
        _uiState.update {
            it.copy(
                isPlaying = false,
                error = message,
                bigPlaylistError = if (bigPlaylistId != null) message else it.bigPlaylistError,
            )
        }
    }

    init {
        _uiState.update { it.copy(playbackMode = PlaybackModeStore.read(app)) }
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
                    ready.applyPlaybackMode(_uiState.value.playbackMode)
                    updatePlaybackSnapshot(ready)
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
            val offline = withContext(Dispatchers.IO) { BigPlaylistOfflineStore.list(app) }
            val pendingDownload = withContext(Dispatchers.IO) { BigPlaylistDownloadJobStore.read(app) }
            pendingDownloadJob = pendingDownload
            val config = PcPreferences.read(app)
            _uiState.update {
                it.copy(
                    tracks = cached,
                    pcTracks = cachedPc,
                    pcServer = config?.server.orEmpty(),
                    pcConfigured = config != null,
                    pcLastSync = PcPreferences.lastSync(app),
                    offlineBigPlaylists = offline,
                    bigPlaylistDownloadProgress = pendingDownload?.let { pendingDownloadProgress(it, offline) },
                    bigPlaylists = mergeBigPlaylistSummaries(emptyList(), offline),
                    bigPlaylistsLoaded = offline.isNotEmpty(),
                    bigPlaylistsFromCacheOnly = offline.isNotEmpty(),
                    neteaseLoggedIn = NeteaseSessionStore.read(app) != null,
                    qqLoggedIn = QqSessionStore.read(app) != null,
                )
            }
            if (config != null) {
                syncPc()
                checkForAppUpdate()
            }
            downloadWorkInfos.observeForever(downloadWorkObserver)
            viewModelScope.launch {
                while (true) {
                    playbackTick()
                    delay(500)
                }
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
        activeBigPlaylistId = null
        val tracks = _uiState.value.tracks.ifEmpty { listOf(track) }
        val items = tracks.map { PlaybackItem("local:${it.mediaId}", it.title, it.artist, it.uri) }
        val start = tracks.indexOfFirst { it.mediaId == track.mediaId }.coerceAtLeast(0)
        _uiState.update { it.copy(nowPlaying = items[start], isPlaying = false, error = null) }
        viewModelScope.launch {
            val active = playbackController() ?: return@launch
            beginPlaybackQueue(emptyList())
            active.setMediaItems(items.map(::mediaItem), start, 0)
            autoSkipBudget = 0
            active.prepare()
            active.play()
        }
    }

    fun playPc(track: PcTrack) {
        activeBigPlaylistId = null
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
            beginPlaybackQueue(emptyList())
            active.setMediaItems(items.map(::mediaItem), start, 0)
            autoSkipBudget = 0
            active.prepare()
            active.play()
        }
    }

    private fun matchPhoneLocal(song: OnlineSong): Track? = matchPhoneTrack(song, _uiState.value.tracks)

    /**
     * Quick reachability check run once before building a playback queue. The
     * PC library uses a LAN address, which is normally unreachable on cellular
     * data; in that case PC matches must fall through to the phone's online
     * providers instead of queueing a URL that will fail and be skipped.
     */
    private suspend fun pcPlaybackSourceAvailable(): Boolean {
        val config = PcPreferences.read(app) ?: return false
        return withContext(Dispatchers.IO) { PcSync.isReachable(config) }
    }

    /** Resolve a mobile-online-playlist entry, preferring local/offline audio. */
    private suspend fun resolveMobileItem(song: OnlineSong, allowPcStream: Boolean): PlaybackItem? {
        matchPhoneLocal(song)?.let { local ->
            return PlaybackItem("local:${local.mediaId}", local.title, local.artist, local.uri)
        }
        // A downloaded PC file is local audio and always usable. A PC stream is
        // only eligible when the caller proved the PC library is reachable.
        matchPcTrack(song, _uiState.value.pcTracks)?.let { localPc ->
            val offline = localPc.offlinePath?.takeIf { File(it).exists() }
            val url = offline?.let { Uri.fromFile(File(it)).toString() }
                ?: if (allowPcStream) PcSync.streamUrl(app, localPc.id) else null
            if (!url.isNullOrBlank()) {
                return PlaybackItem("pc:${localPc.id}", localPc.title, localPc.artist, url)
            }
        }
        return resolveOnlineItem(song)
    }

    /** Resolve one online catalogue source through the phone's QQ/NetEase client. */
    private suspend fun resolveOnlineItem(song: OnlineSong): PlaybackItem? = try {
        when (song.provider) {
            "netease" -> {
                val stream = NeteaseClient.resolveSong(app, song.id)
                if (stream.trialOnly) null
                else PlaybackItem("netease:${song.id}", song.title, song.artist, stream.url)
            }
            "qq" -> {
                val mid = QqMusicClient.songMidFromExternalUrl(song.externalUrl)
                if (mid == null) null
                else {
                    val stream = QqMusicClient.resolveSong(mid, QqSessionStore.read(app))
                    PlaybackItem("qq:${song.id}", song.title, song.artist, stream.url)
                }
            }
            else -> null
        }
    } catch (_: Exception) {
        null
    }

    private suspend fun resolveFirstOnlineFallback(candidates: List<OnlineSong>): PlaybackItem? {
        for (candidate in candidates) {
            resolveOnlineItem(candidate)?.let { return it }
        }
        return null
    }

    private fun resolveBoundPlaybackItem(song: BigPlaylistSong, allowPcStream: Boolean): PlaybackItem? {
        val binding = _uiState.value.bigPlaylistBindings[song.key] ?: return null
        return when (binding.source) {
            AudioBindingSource.PHONE -> {
                val track = _uiState.value.tracks.firstOrNull { it.mediaId.toString() == binding.mediaId }
                    ?: return null
                PlaybackItem("local:${track.mediaId}", track.title, track.artist, track.uri)
            }
            AudioBindingSource.PC -> {
                val track = _uiState.value.pcTracks.firstOrNull { it.id == binding.mediaId } ?: return null
                val localPath = track.offlinePath?.takeIf { File(it).isFile }
                val uri = localPath?.let { Uri.fromFile(File(it)).toString() }
                    ?: if (allowPcStream) PcSync.streamUrl(app, track.id) else null
                uri?.let { PlaybackItem("pc:${track.id}", track.title, track.artist, it) }
            }
        }
    }

    private suspend fun resolveBigPlaylistSong(
        playlistId: String,
        song: BigPlaylistSong,
        allowPcStream: Boolean,
    ): PlaybackItem? {
        resolveBoundPlaybackItem(song, allowPcStream)?.let { return it }
        val offline = _uiState.value.offlineBigPlaylists
            .firstOrNull { it.playlist.id == playlistId }
            ?.audio
            ?.get(song.key)
        if (offline != null && BigPlaylistOfflineStore.isUriUsable(app, offline.uri)) {
            return PlaybackItem("offline:$playlistId:${song.key}", song.title, song.artist, offline.uri)
        }
        for (candidate in bigSongOnlineCandidates(song)) {
            val item = resolveMobileItem(candidate, allowPcStream)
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
        activeBigPlaylistId = null
        viewModelScope.launch {
            _uiState.update { it.copy(onlineError = null, onlineImportMessage = "正在解析手机播放队列…") }
            try {
                val allowPcStream = pcPlaybackSourceAvailable()
                val songs = _uiState.value.onlineDetail?.songs ?: listOf(song)
                val start = songs.indexOfFirst { it.id == song.id && it.provider == song.provider }.coerceAtLeast(0)
                val candidates = songs.drop(start).take(12)
                val items = ArrayList<PlaybackItem>()
                val onlineFallbacks = ArrayList<List<OnlineSong>>()
                var firstResolvedCandidate: OnlineSong? = null
                var skipped = 0
                for (candidate in candidates) {
                    val item = withContext(Dispatchers.IO) { resolveMobileItem(candidate, allowPcStream) }
                    if (item == null) skipped++
                    else {
                        if (items.isEmpty()) firstResolvedCandidate = candidate
                        items += item
                        onlineFallbacks += listOf(candidate)
                    }
                }
                if (items.isEmpty()) {
                    throw IllegalStateException("从这首起的最近 ${candidates.size} 首都没有完整可播放地址（可能需要登录或会员）。若之前保存的登录已失效，请点右上角“账号登录”重新登录后再试")
                }
                val active = playbackController() ?: return@launch
                beginPlaybackQueue(onlineFallbacks)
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
                val pcFallbackNote = if (!allowPcStream && _uiState.value.pcConfigured) {
                    "PC 主库当前连不上，已改用手机在线源。"
                } else ""
                _uiState.update {
                    it.copy(
                        nowPlaying = first,
                        isPlaying = false,
                        onlineError = null,
                        onlineImportMessage = "${pcFallbackNote}手机播放队列：$startNote，向后尝试 ${candidates.size} 首，可完整播放 ${items.size} 首（手机本机 $phoneCount、PC $localCount、手机在线 $mobileOnlineCount），跳过 $skipped 首。",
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
        activeBigPlaylistId = null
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
                beginPlaybackQueue(emptyList())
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

    /**
     * Start accounting for a freshly installed Media3 queue. Online fallbacks
     * are aligned by queue index and only apply to that exact queue revision.
     */
    private fun beginPlaybackQueue(onlineFallbacks: List<List<OnlineSong>>) {
        queueRevision++
        onlineFallbackByIndex = onlineFallbacks
        onlineFallbackAttempted.clear()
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

    private fun updatePlaybackSnapshot(player: Player) {
        val queue = ArrayList<PlaybackItem>(player.mediaItemCount)
        for (index in 0 until player.mediaItemCount) {
            playbackItem(player.getMediaItemAt(index))?.let { queue += it }
        }
        val duration = player.duration.takeIf { it > 0L } ?: 0L
        _uiState.update { state ->
            state.copy(
                playbackQueue = if (state.playbackQueue == queue) state.playbackQueue else queue,
                playbackQueueIndex = player.currentMediaItemIndex,
                playbackPositionMs = player.currentPosition.coerceAtLeast(0L),
                playbackDurationMs = duration,
                bufferedPositionMs = player.bufferedPosition.coerceAtLeast(0L),
            )
        }
    }

    private fun playbackTick() {
        val active = controller ?: return
        if (active.mediaItemCount == 0) return
        val now = System.currentTimeMillis()
        val deadline = sleepTimerDeadlineMs
        var expired = false
        if (deadline != null && now >= deadline) {
            expired = true
            if (active.isPlaying) active.pause()
            sleepTimerDeadlineMs = null
        }
        val duration = active.duration.takeIf { it > 0L } ?: 0L
        _uiState.update { state ->
            state.copy(
                playbackPositionMs = active.currentPosition.coerceAtLeast(0L),
                playbackDurationMs = duration,
                bufferedPositionMs = active.bufferedPosition.coerceAtLeast(0L),
                playbackQueueIndex = active.currentMediaItemIndex,
                sleepTimerOption = if (expired) SleepTimerOption.OFF else state.sleepTimerOption,
                sleepTimerRemainingMs = if (expired) null else deadline?.let { (it - now).coerceAtLeast(0L) },
            )
        }
    }

    private fun clearSleepTimer() {
        sleepTimerDeadlineMs = null
        _uiState.update { it.copy(sleepTimerOption = SleepTimerOption.OFF, sleepTimerRemainingMs = null) }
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

    private fun mergeBigPlaylistSummaries(
        remote: List<BigPlaylistSummary>,
        offline: List<OfflineBigPlaylist>,
    ): List<BigPlaylistSummary> {
        val remoteIds = remote.mapTo(HashSet()) { it.id }
        return remote + offline
            .filterNot { it.playlist.id in remoteIds }
            .map {
                BigPlaylistSummary(
                    id = it.playlist.id,
                    name = it.playlist.name,
                    songCount = it.playlist.songs.size,
                    updatedAt = it.playlist.updatedAt,
                )
            }
    }

    private fun publishOfflinePackage(offline: OfflineBigPlaylist) {
        _uiState.update { state ->
            val packages = state.offlineBigPlaylists.filterNot { it.playlist.id == offline.playlist.id } + offline
            val summaries = if (state.bigPlaylists.any { it.id == offline.playlist.id }) {
                state.bigPlaylists
            } else {
                state.bigPlaylists + BigPlaylistSummary(
                    id = offline.playlist.id,
                    name = offline.playlist.name,
                    songCount = offline.playlist.songs.size,
                    updatedAt = offline.playlist.updatedAt,
                )
            }
            state.copy(offlineBigPlaylists = packages, bigPlaylists = summaries)
        }
    }

    private fun applyBigPlaylistDetail(detail: BigPlaylist) {
        val previous = _uiState.value.bigPlaylistDetail
        val changed = previous != null && previous.id == detail.id && previous != detail
        bigPlaylistScans[detail.id]?.let { cached ->
            if (cached.playlist != detail) bigPlaylistScans.remove(detail.id)
        }
        _uiState.update { state ->
            state.copy(
                bigPlaylistDetail = detail,
                bigPlaylistDetailLoading = false,
                bigPlaylistBindings = BigPlaylistBindingStore.readForPlaylist(app, detail.id),
                bigPlaylists = state.bigPlaylists.map {
                    if (it.id == detail.id) {
                        BigPlaylistSummary(detail.id, detail.name, detail.songs.size, detail.updatedAt)
                    } else {
                        it
                    }
                },
                // A play summary describes the previous version; never leave
                // stale "N songs playable" text after the PC list changed.
                bigPlaylistMessage = if (changed) null else state.bigPlaylistMessage,
                bigPlaylistError = if (changed) null else state.bigPlaylistError,
            )
        }
    }

    /** Keep a downloaded snapshot in step with edits made from the phone. */
    private suspend fun reconcileOfflinePackage(detail: BigPlaylist) {
        val existing = _uiState.value.offlineBigPlaylists.firstOrNull { it.playlist.id == detail.id } ?: return
        val keys = detail.songs.mapTo(HashSet()) { it.key }
        val updated = existing.copy(
            playlist = detail,
            audio = existing.audio.filterKeys { it in keys },
            failures = existing.failures.filterKeys { it in keys },
            savedAt = System.currentTimeMillis(),
        )
        val saved = withContext(Dispatchers.IO) {
            BigPlaylistOfflineStore.save(app, updated).also { BigPlaylistOfflineStore.cleanup(app, it) }
        }
        publishOfflinePackage(saved)
    }

    fun loadBigPlaylists() {
        val config = PcPreferences.read(app)
        if (config == null) {
            _uiState.update { state ->
                val cached = mergeBigPlaylistSummaries(emptyList(), state.offlineBigPlaylists)
                state.copy(
                    bigPlaylists = cached,
                    bigPlaylistsLoaded = true,
                    bigPlaylistLoading = false,
                    bigPlaylistsFromCacheOnly = state.offlineBigPlaylists.isNotEmpty(),
                    bigPlaylistError = if (cached.isEmpty() && state.offlineBigPlaylists.isEmpty()) {
                        "请先连接 PC 主库，再读取大歌单。"
                    } else {
                        null
                    },
                )
            }
            return
        }
        if (_uiState.value.bigPlaylistLoading) return
        viewModelScope.launch {
            _uiState.update { it.copy(bigPlaylistLoading = true, bigPlaylistError = null) }
            try {
                val remote = withContext(Dispatchers.IO) { PcSync.fetchBigPlaylists(config) }
                for (summary in remote) {
                    val cached = bigPlaylistScans[summary.id] ?: continue
                    if (cached.playlist.updatedAt != summary.updatedAt ||
                        cached.playlist.songs.size != summary.songCount ||
                        cached.playlist.name != summary.name
                    ) {
                        bigPlaylistScans.remove(summary.id)
                    }
                }
                val stateBefore = _uiState.value
                val requestAtFetch = bigPlaylistDetailRequest
                _uiState.update { state ->
                    state.copy(
                        bigPlaylists = mergeBigPlaylistSummaries(remote, state.offlineBigPlaylists),
                        bigPlaylistsLoaded = true,
                        bigPlaylistLoading = false,
                        bigPlaylistsFromCacheOnly = false,
                    )
                }
                val detail = stateBefore.bigPlaylistDetail
                val summary = detail?.let { current -> remote.firstOrNull { it.id == current.id } }
                if (detail != null && summary != null &&
                    (summary.updatedAt != detail.updatedAt || summary.songCount != detail.songs.size || summary.name != detail.name)
                ) {
                    _uiState.update { it.copy(bigPlaylistDetailLoading = true) }
                    try {
                        val fresh = withContext(Dispatchers.IO) { PcSync.fetchBigPlaylist(config, detail.id) }
                        if (requestAtFetch == bigPlaylistDetailRequest && _uiState.value.bigPlaylistDetail?.id == detail.id) {
                            applyBigPlaylistDetail(fresh)
                        }
                    } catch (_: Exception) {
                        if (requestAtFetch == bigPlaylistDetailRequest && _uiState.value.bigPlaylistDetail?.id == detail.id) {
                            _uiState.update { it.copy(bigPlaylistDetailLoading = false) }
                        }
                    }
                }
            } catch (error: Exception) {
                _uiState.update { state ->
                    val hasOffline = state.offlineBigPlaylists.isNotEmpty()
                    state.copy(
                        bigPlaylistLoading = false,
                        bigPlaylistsLoaded = true,
                        bigPlaylists = mergeBigPlaylistSummaries(state.bigPlaylists, state.offlineBigPlaylists),
                        bigPlaylistsFromCacheOnly = hasOffline,
                        bigPlaylistError = if (!hasOffline && state.bigPlaylists.isEmpty()) {
                            "读取大歌单失败：${error.message ?: "未知错误"}"
                        } else {
                            null
                        },
                    )
                }
            }
        }
    }

    fun openBigPlaylist(id: String) {
        val config = PcPreferences.read(app)
        val snapshot = _uiState.value.offlineBigPlaylists
            .firstOrNull { it.playlist.id == id }
            ?.playlist
        if (snapshot == null && config == null) {
            _uiState.update { it.copy(bigPlaylistError = "请先连接 PC 主库，再读取大歌单。") }
            return
        }
        val request = ++bigPlaylistDetailRequest
        val bindings = BigPlaylistBindingStore.readForPlaylist(app, id)
        _uiState.update { state ->
            state.copy(
                bigPlaylistDetailLoading = config != null,
                bigPlaylistError = null,
                bigPlaylistMessage = null,
                bigPlaylistDetail = snapshot ?: state.bigPlaylistDetail?.takeIf { it.id == id },
                bigPlaylistBindings = bindings,
            )
        }
        if (config == null) return
        viewModelScope.launch {
            try {
                val detail = withContext(Dispatchers.IO) { PcSync.fetchBigPlaylist(config, id) }
                if (request != bigPlaylistDetailRequest) return@launch
                applyBigPlaylistDetail(detail)
            } catch (error: Exception) {
                if (request != bigPlaylistDetailRequest) return@launch
                _uiState.update { state ->
                    if (snapshot != null) {
                        state.copy(
                            bigPlaylistDetail = snapshot,
                            bigPlaylistDetailLoading = false,
                            bigPlaylistsFromCacheOnly = true,
                            bigPlaylistMessage = "当前显示已下载的离线快照；连接 PC 后可刷新最新内容。",
                        )
                    } else {
                        state.copy(
                            bigPlaylistDetailLoading = false,
                            bigPlaylistError = "读取大歌单失败：${error.message ?: "未知错误"}",
                        )
                    }
                }
            }
        }
    }

    fun closeBigPlaylist() {
        bigPlaylistDetailRequest++
        _uiState.update {
            it.copy(
                bigPlaylistDetail = null,
                bigPlaylistDetailLoading = false,
                bigPlaylistError = null,
                bigPlaylistMessage = null,
                bigPlaylistBindings = emptyMap(),
            )
        }
    }

    fun addOnlineSongToBigPlaylist(playlistId: String, song: OnlineSong) {
        val config = PcPreferences.read(app) ?: return
        if (_uiState.value.bigPlaylistBusy) return
        if (_uiState.value.bigPlaylistDownloadProgress != null) {
            _uiState.update { it.copy(bigPlaylistError = "正在离线下载，请先暂停下载后再修改大歌单。") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(bigPlaylistBusy = true, bigPlaylistError = null, bigPlaylistMessage = null) }
            try {
                val change = withContext(Dispatchers.IO) { PcSync.addSongToBigPlaylist(config, playlistId, song) }
                val target = _uiState.value.bigPlaylists.firstOrNull { it.id == playlistId }
                if (change.added > 0 || change.merged > 0) bigPlaylistScans.remove(playlistId)
                if (change.added > 0 || change.merged > 0) reconcileOfflinePackage(change.playlist)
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
        if (_uiState.value.bigPlaylistDownloadProgress != null) {
            _uiState.update { it.copy(bigPlaylistError = "正在离线下载，请先暂停下载后再修改大歌单。") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(bigPlaylistBusy = true, bigPlaylistError = null, bigPlaylistMessage = null) }
            try {
                val change = withContext(Dispatchers.IO) {
                    PcSync.removeSongFromBigPlaylist(config, detail.id, song.key)
                }
                if (change.removed > 0) {
                    bigPlaylistScans.remove(detail.id)
                    reconcileOfflinePackage(change.playlist)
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
     * Resolve the complete playlist once per app process. The resulting list
     * is shared by all later play/next/previous actions from any row. It is
     * invalidated only by a playlist edit, a remote update, a playback error
     * (expired stream safety net), an explicit rescan, or process death.
     */
    fun playBigPlaylist(startKey: String? = null) {
        val detail = _uiState.value.bigPlaylistDetail ?: return
        if (_uiState.value.bigPlaylistBusy) return
        if (_uiState.value.bigPlaylistDownloadProgress?.playlistId == detail.id) {
            _uiState.update { it.copy(bigPlaylistError = "离线下载进行中，请等待完成或暂停后再播放。") }
            return
        }
        if (detail.songs.isEmpty()) return
        val requestedIndex = if (startKey == null) 0 else detail.songs.indexOfFirst { it.key == startKey }.coerceAtLeast(0)
        viewModelScope.launch {
            var cacheHit = true
            try {
                _uiState.update {
                    it.copy(
                        bigPlaylistBusy = true,
                        bigPlaylistError = null,
                        bigPlaylistMessage = "正在确认 PC 主库是否可连接…",
                    )
                }
                val allowPcStream = pcPlaybackSourceAvailable()
                var scan = bigPlaylistScans[detail.id]?.takeIf {
                    it.playlist == detail && it.pcStreamAllowed == allowPcStream
                }
                if (scan == null) {
                    cacheHit = false
                    val resolved = ArrayList<ResolvedBigSong>()
                    for ((index, song) in detail.songs.withIndex()) {
                        ensureActive()
                        if (index % 10 == 0) {
                            _uiState.update { state ->
                                if (state.bigPlaylistDetail?.id == detail.id) {
                                    state.copy(
                                        bigPlaylistMessage = if (!allowPcStream) {
                                            "PC 主库当前连不上，正在改用手机在线源扫描“${detail.name}”：$index/${detail.songs.size}…"
                                        } else {
                                            "正在扫描“${detail.name}”：$index/${detail.songs.size}（本次启动只扫描一次）…"
                                        },
                                    )
                                } else {
                                    state
                                }
                            }
                        }
                        val item = withContext(Dispatchers.IO) {
                            resolveBigPlaylistSong(detail.id, song, allowPcStream)
                        }
                        if (item != null) resolved += ResolvedBigSong(song.key, index, item)
                    }
                    if (_uiState.value.bigPlaylistDetail != detail) {
                        throw IllegalStateException("大歌单内容刚刚更新，请重新点播放。")
                    }
                    scan = BigPlaylistScan(detail, resolved, allowPcStream)
                    bigPlaylistScans[detail.id] = scan
                } else {
                    _uiState.update { it.copy(bigPlaylistMessage = "正在使用本次启动的扫描结果…") }
                }
                val entries = scan.resolved
                if (entries.isEmpty()) {
                    throw IllegalStateException("整张歌单都没有当前可用的完整播放地址（可能需要连接 PC、登录或会员授权）。若在局域网外且之前登录过手机音乐账号，请点右上角“账号登录”重新登录后再试")
                }
                val startPosition = if (startKey == null) {
                    0
                } else {
                    entries.indexOfFirst { it.songKey == startKey }.takeIf { it >= 0 }
                        ?: entries.indexOfFirst { it.originalIndex >= requestedIndex }.takeIf { it >= 0 }
                        ?: -1
                }
                if (startPosition < 0) throw IllegalStateException("所选歌曲及其后面的歌曲当前都无法播放")
                val active = playbackController() ?: throw IllegalStateException("播放器尚未就绪")
                val items = entries.map { it.item }
                val onlineFallbacks = entries.map { entry ->
                    detail.songs.firstOrNull { it.key == entry.songKey }
                        ?.let(::bigSongOnlineCandidates)
                        .orEmpty()
                }
                activeBigPlaylistId = detail.id
                beginPlaybackQueue(onlineFallbacks)
                active.setMediaItems(items.map(::mediaItem), startPosition, 0)
                autoSkipBudget = maxOf(0, items.size - 1)
                active.prepare()
                active.play()
                val offlineCount = items.count { it.key.startsWith("offline:") }
                val phoneCount = items.count { it.key.startsWith("local:") }
                val pcCount = items.count { it.key.startsWith("pc:") }
                val onlineCount = items.size - offlineCount - phoneCount - pcCount
                val sources = buildList {
                    if (offlineCount > 0) add("离线保存 $offlineCount")
                    if (phoneCount > 0) add("手机本机 $phoneCount")
                    if (pcCount > 0) add("PC 主库 $pcCount")
                    if (onlineCount > 0) add("手机在线 $onlineCount")
                }.joinToString("、")
                val prefix = if (cacheHit) "已复用本次启动的扫描结果" else "首次扫描完成并缓存到本次启动结束"
                val skippedStart = if (startKey != null && entries.none { it.songKey == startKey }) "当前歌曲不可播，已从下一首可播曲目开始。" else ""
                val pcFallbackNote = if (!allowPcStream && _uiState.value.pcConfigured) {
                    "PC 主库当前连不上，已改用手机在线源。"
                } else ""
                _uiState.update {
                    it.copy(
                        bigPlaylistBusy = false,
                        bigPlaylistError = null,
                        nowPlaying = items[startPosition],
                        isPlaying = false,
                        bigPlaylistMessage = "大歌单“${detail.name}”：$pcFallbackNote$prefix。${items.size} 首可播（$sources），跳过 ${detail.songs.size - entries.size} 首。$skippedStart",
                    )
                }
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(bigPlaylistBusy = false, bigPlaylistError = "播放大歌单失败：${error.message ?: "未知错误"}")
                }
            }
        }
    }

    fun rescanBigPlaylist() {
        val detail = _uiState.value.bigPlaylistDetail ?: return
        bigPlaylistScans.remove(detail.id)
        _uiState.update {
            it.copy(
                bigPlaylistError = null,
                bigPlaylistMessage = "已清除扫描缓存；下次播放将重新扫描整张歌单。",
            )
        }
    }

    private fun pendingDownloadProgress(
        job: PendingDownloadJob,
        offline: List<OfflineBigPlaylist>,
        waiting: Boolean = true,
    ): BigPlaylistDownloadProgress {
        val playlist = job.playlist
        val targets = job.targetSongKeys
            ?.takeIf { it.isNotEmpty() }
            ?.let { keys -> playlist.songs.filter { it.key in keys } }
            ?: playlist.songs
        val keys = targets.mapTo(HashSet()) { it.key }
        val usable = offline.firstOrNull { it.playlist.id == playlist.id }?.audio.orEmpty()
            .filterKeys { it in keys }
            .values
        return BigPlaylistDownloadProgress(
            playlistId = playlist.id,
            playlistName = playlist.name,
            processed = 0,
            total = targets.size,
            available = usable.size,
            bytes = usable.sumOf { it.bytes },
            waitingForNetwork = waiting,
        )
    }

    private fun handleDownloadWorkInfos(infos: List<WorkInfo>?) {
        val job = pendingDownloadJob ?: return
        val info = infos?.firstOrNull { it.id.toString() == job.workId } ?: return
        when (info.state) {
            WorkInfo.State.ENQUEUED -> {
                _uiState.update {
                    it.copy(bigPlaylistDownloadProgress = pendingDownloadProgress(job, it.offlineBigPlaylists, waiting = true))
                }
            }
            WorkInfo.State.BLOCKED, WorkInfo.State.RUNNING -> {
                val data = info.progress
                val started = data.getInt(BigPlaylistDownloadWorker.KEY_TOTAL, 0) > 0
                if (!started) {
                    _uiState.update {
                        it.copy(bigPlaylistDownloadProgress = pendingDownloadProgress(job, it.offlineBigPlaylists, waiting = false))
                    }
                } else {
                    val progress = BigPlaylistDownloadProgress(
                        playlistId = data.getString(BigPlaylistDownloadWorker.KEY_PLAYLIST_ID) ?: job.playlist.id,
                        playlistName = data.getString(BigPlaylistDownloadWorker.KEY_PLAYLIST_NAME) ?: job.playlist.name,
                        processed = data.getInt(BigPlaylistDownloadWorker.KEY_PROCESSED, 0),
                        total = data.getInt(BigPlaylistDownloadWorker.KEY_TOTAL, job.playlist.songs.size),
                        available = data.getInt(BigPlaylistDownloadWorker.KEY_AVAILABLE, 0),
                        bytes = data.getLong(BigPlaylistDownloadWorker.KEY_BYTES, 0L),
                        currentTitle = data.getString(BigPlaylistDownloadWorker.KEY_CURRENT_TITLE).orEmpty(),
                    )
                    _uiState.update { it.copy(bigPlaylistDownloadProgress = progress, bigPlaylistError = null) }
                }
            }
            WorkInfo.State.SUCCEEDED -> finishDownloadJob(
                job,
                info.outputData.getString(BigPlaylistDownloadWorker.KEY_RESULT_MESSAGE) ?: "离线保存完成。",
                error = false,
            )
            WorkInfo.State.FAILED -> finishDownloadJob(
                job,
                info.outputData.getString(BigPlaylistDownloadWorker.KEY_RESULT_MESSAGE) ?: "离线下载失败，请重试。",
                error = true,
            )
            WorkInfo.State.CANCELLED -> finishDownloadJob(job, null, error = false, cancelled = true)
        }
    }

    private fun finishDownloadJob(job: PendingDownloadJob, message: String?, error: Boolean, cancelled: Boolean = false) {
        pendingDownloadJob = null
        bigPlaylistScans.remove(job.playlist.id)
        viewModelScope.launch {
            val offline = withContext(Dispatchers.IO) { BigPlaylistOfflineStore.list(app) }
            val pcTracks = withContext(Dispatchers.IO) { repository.cachedRemoteTracks() }
            withContext(Dispatchers.IO) { BigPlaylistDownloadJobStore.clear(app) }
            val saved = offline.firstOrNull { it.playlist.id == job.playlist.id }
            val finalMessage = when {
                cancelled -> if (saved == null) {
                    "已取消离线下载排队，没有保存任何音频。"
                } else {
                    "已暂停离线下载：已保存 ${saved.offlineSongCount}/${job.playlist.songs.size} 首，点“继续离线下载”可接着下。"
                }
                error -> message ?: "离线下载失败，请重试。"
                else -> message ?: "离线保存完成。"
            }
            _uiState.update { state ->
                state.copy(
                    offlineBigPlaylists = offline,
                    pcTracks = pcTracks,
                    bigPlaylists = if (state.bigPlaylistsFromCacheOnly) {
                        mergeBigPlaylistSummaries(emptyList(), offline)
                    } else {
                        state.bigPlaylists
                    },
                    bigPlaylistDownloadProgress = null,
                    bigPlaylistError = if (error) finalMessage else null,
                    bigPlaylistMessage = if (!error) finalMessage else state.bigPlaylistMessage,
                )
            }
        }
    }

    /**
     * Queue a foreground WorkManager job. Wi-Fi-only is the default; the UI
     * asks for explicit consent before passing allowMetered=true. A job held
     * for Wi-Fi stays in the queue and becomes visible to the user immediately.
     */
    fun downloadBigPlaylistOffline(allowMetered: Boolean = false, targetSongKeys: Set<String>? = null) {
        val stateBefore = _uiState.value
        val detail = stateBefore.bigPlaylistDetail ?: return
        if (detail.songs.isEmpty()) return
        if (pendingDownloadJob != null || stateBefore.bigPlaylistDownloadProgress != null || stateBefore.bigPlaylistBusy) return
        if (app.filesDir.usableSpace < MIN_BIG_PLAYLIST_FREE_BYTES) {
            _uiState.update {
                it.copy(bigPlaylistError = "手机剩余空间不足 200 MB，请先清理空间或删除不需要的离线歌单。")
            }
            return
        }
        val targets = targetSongKeys
            ?.let { keys -> detail.songs.filter { it.key in keys }.mapTo(LinkedHashSet()) { it.key } }
            ?.takeIf { it.isNotEmpty() }
        if (targetSongKeys != null && targets == null) return
        val request = BigPlaylistDownloadWorker.buildRequest(allowMetered)
        val job = PendingDownloadJob(request.id.toString(), detail, allowMetered, System.currentTimeMillis(), targets)
        pendingDownloadJob = job
        bigPlaylistScans.remove(detail.id)
        _uiState.update {
            it.copy(
                bigPlaylistDownloadProgress = pendingDownloadProgress(job, stateBefore.offlineBigPlaylists),
                bigPlaylistError = null,
                bigPlaylistMessage = null,
            )
        }
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) { BigPlaylistDownloadJobStore.save(app, job) }
                WorkManager.getInstance(app).enqueueUniqueWork(
                    BigPlaylistDownloadWorker.UNIQUE_WORK_NAME,
                    androidx.work.ExistingWorkPolicy.REPLACE,
                    request,
                )
            } catch (error: Exception) {
                if (pendingDownloadJob?.workId == job.workId) pendingDownloadJob = null
                withContext(Dispatchers.IO) { runCatching { BigPlaylistDownloadJobStore.clear(app) } }
                _uiState.update {
                    it.copy(
                        bigPlaylistDownloadProgress = null,
                        bigPlaylistError = "无法启动离线下载：${error.message ?: "未知错误"}",
                    )
                }
            }
        }
    }

    /**
     * Save only the big playlist directory/order locally, then do a purely
     * local metadata match against the phone's already-scanned library. No
     * network request and no audio download happens here; matching phone
     * tracks are marked available offline and everything else can be
     * downloaded one by one later.
     */
    fun saveBigPlaylistIndexOnly() {
        val state = _uiState.value
        val detail = state.bigPlaylistDetail ?: return
        if (state.bigPlaylistBusy || pendingDownloadJob != null || state.bigPlaylistDownloadProgress != null) return
        viewModelScope.launch {
            try {
                val localTracks = state.tracks
                val saved = withContext(Dispatchers.IO) {
                    val existing = state.offlineBigPlaylists.firstOrNull { it.playlist.id == detail.id }
                    val keys = detail.songs.mapTo(HashSet()) { it.key }
                    val audio = LinkedHashMap<String, OfflineAudio>()
                    existing?.audio.orEmpty()
                        .filterKeys { it in keys }
                        .filterValues { BigPlaylistOfflineStore.isUriUsable(app, it.uri) }
                        .forEach { (key, value) -> audio[key] = value }
                    val bindings = BigPlaylistBindingStore.readForPlaylist(app, detail.id)
                    for (song in detail.songs) {
                        if (audio.containsKey(song.key)) continue
                        val binding = bindings[song.key]
                        if (binding != null) {
                            // An explicit binding always overrides automatic matching.
                            if (binding.source == AudioBindingSource.PHONE) {
                                val boundTrack = localTracks.firstOrNull { it.mediaId.toString() == binding.mediaId }
                                if (boundTrack != null && BigPlaylistOfflineStore.isUriUsable(app, boundTrack.uri)) {
                                    audio[song.key] = phoneOfflineAudio(song.key, boundTrack)
                                }
                            }
                            continue
                        }
                        for (candidate in listOf(song.toOnlineSong()) + song.alternates) {
                            val localTrack = matchPhoneTrack(candidate, localTracks) ?: continue
                            if (BigPlaylistOfflineStore.isUriUsable(app, localTrack.uri)) {
                                audio[song.key] = phoneOfflineAudio(song.key, localTrack)
                                break
                            }
                        }
                    }
                    val keptFailures = if (existing?.playlist == detail) {
                        existing.failures.filterKeys { it in keys && !audio.containsKey(it) }
                    } else {
                        emptyMap()
                    }
                    val updated = OfflineBigPlaylist(
                        playlist = detail,
                        audio = audio,
                        failures = keptFailures,
                        savedAt = System.currentTimeMillis(),
                    )
                    BigPlaylistOfflineStore.save(app, updated).also { BigPlaylistOfflineStore.cleanup(app, it) }
                }
                publishOfflinePackage(saved)
                bigPlaylistScans.remove(detail.id)
                val phoneMatches = saved.audio.values.count { it.origin == BigPlaylistOfflineStore.ORIGIN_PHONE }
                val remaining = detail.songs.size - saved.audio.size
                _uiState.update {
                    it.copy(
                        bigPlaylistError = null,
                        bigPlaylistMessage = "歌单已保存到手机（不下载歌曲）：共 ${detail.songs.size} 首；本机曲库匹配 $phoneMatches 首，" +
                            "离线音频共 ${saved.audio.size} 首。" +
                            if (remaining > 0) "其余 $remaining 首可逐首点「下载」慢慢补齐。" else "已全部离线。",
                    )
                }
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(bigPlaylistError = "保存歌单目录失败：${error.message ?: "未知错误"}")
                }
            }
        }
    }

    private fun phoneOfflineAudio(songKey: String, track: Track): OfflineAudio = OfflineAudio(
        songKey = songKey,
        uri = track.uri,
        origin = BigPlaylistOfflineStore.ORIGIN_PHONE,
        bytes = track.sizeBytes,
        savedAt = System.currentTimeMillis(),
        provider = BigPlaylistOfflineStore.ORIGIN_PHONE,
        providerId = track.mediaId.toString(),
    )

    fun cancelBigPlaylistDownload() {
        WorkManager.getInstance(app).cancelUniqueWork(BigPlaylistDownloadWorker.UNIQUE_WORK_NAME)
    }

    private fun bindingOfflineAudio(binding: AudioBinding, state: LibraryUiState, song: BigPlaylistSong): OfflineAudio? {
        return when (binding.source) {
            AudioBindingSource.PHONE -> {
                val track = state.tracks.firstOrNull { it.mediaId.toString() == binding.mediaId } ?: return null
                if (!BigPlaylistOfflineStore.isUriUsable(app, track.uri)) return null
                phoneOfflineAudio(song.key, track)
            }
            AudioBindingSource.PC -> {
                val track = state.pcTracks.firstOrNull { it.id == binding.mediaId } ?: return null
                val path = track.offlinePath?.takeIf { File(it).let { file -> file.isFile && file.length() > 0L } } ?: return null
                OfflineAudio(
                    songKey = song.key,
                    uri = Uri.fromFile(File(path)).toString(),
                    origin = BigPlaylistOfflineStore.ORIGIN_PC,
                    bytes = File(path).length(),
                    savedAt = System.currentTimeMillis(),
                    provider = BigPlaylistOfflineStore.ORIGIN_PC,
                    providerId = track.id,
                )
            }
        }
    }

    /**
     * Explicitly bind one playlist row to a phone-local track or a PC library
     * track. Binding invalidates the scan cache; any old offline copy for the
     * row is dropped so the next download/playback really uses the new choice.
     */
    fun bindBigPlaylistSong(song: BigPlaylistSong, binding: AudioBinding?) {
        val state = _uiState.value
        val detail = state.bigPlaylistDetail ?: return
        if (state.bigPlaylistBusy || pendingDownloadJob != null || state.bigPlaylistDownloadProgress != null) {
            _uiState.update { it.copy(bigPlaylistError = "请先等待离线下载结束或暂停下载，再修改绑定。") }
            return
        }
        viewModelScope.launch {
            try {
                BigPlaylistBindingStore.setBinding(app, detail.id, song.key, binding)
                val bindings = state.bigPlaylistBindings.toMutableMap()
                if (binding == null) bindings.remove(song.key) else bindings[song.key] = binding
                val existing = state.offlineBigPlaylists.firstOrNull { it.playlist.id == detail.id }
                val added = binding?.let { bindingOfflineAudio(it, state, song) }
                var message: String
                if (binding == null) {
                    message = "已解除《${song.title}》的手动绑定，下次播放或离线下载会恢复自动匹配。"
                } else {
                    val sourceName = if (binding.source == AudioBindingSource.PHONE) "手机本机" else "PC 主库"
                    val label = when (binding.source) {
                        AudioBindingSource.PHONE -> state.tracks.firstOrNull { it.mediaId.toString() == binding.mediaId }?.title
                        AudioBindingSource.PC -> state.pcTracks.firstOrNull { it.id == binding.mediaId }?.title
                    } ?: song.title
                    message = if (added != null) {
                        "已将《${song.title}》手动绑定到$sourceName《$label》，并计入离线可用。"
                    } else {
                        "已将《${song.title}》手动绑定到$sourceName《$label》。点“继续离线下载”后会用这个来源保存音频。"
                    }
                }
                if (existing != null) {
                    val audio = existing.audio.toMutableMap()
                    val failures = existing.failures.toMutableMap()
                    audio.remove(song.key)
                    failures.remove(song.key)
                    if (added != null) {
                        audio[song.key] = added
                    } else {
                        failures[song.key] = if (binding == null) {
                            "已解除手动绑定，继续离线下载时会恢复自动匹配。"
                        } else {
                            "已手动指定来源，继续离线下载时会从所选来源获取音频。"
                        }
                    }
                    val updated = existing.copy(
                        playlist = detail,
                        audio = audio,
                        failures = failures,
                        savedAt = System.currentTimeMillis(),
                    )
                    val saved = withContext(Dispatchers.IO) {
                        BigPlaylistOfflineStore.save(app, updated).also { BigPlaylistOfflineStore.cleanup(app, it) }
                    }
                    publishOfflinePackage(saved)
                } else if (added != null) {
                    val created = OfflineBigPlaylist(detail, mapOf(song.key to added), emptyMap(), System.currentTimeMillis())
                    val saved = withContext(Dispatchers.IO) {
                        BigPlaylistOfflineStore.save(app, created).also { BigPlaylistOfflineStore.cleanup(app, it) }
                    }
                    publishOfflinePackage(saved)
                }
                bigPlaylistScans.remove(detail.id)
                _uiState.update {
                    it.copy(
                        bigPlaylistBindings = bindings,
                        bigPlaylistError = null,
                        bigPlaylistMessage = message,
                    )
                }
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(bigPlaylistError = "保存手动绑定失败：${error.message ?: "未知错误"}")
                }
            }
        }
    }

    fun deleteBigPlaylistOffline() {
        val state = _uiState.value
        val detail = state.bigPlaylistDetail ?: return
        if (state.bigPlaylistBusy || state.bigPlaylistDownloadProgress != null) return
        val offline = state.offlineBigPlaylists.firstOrNull { it.playlist.id == detail.id } ?: return
        val downloadedBytes = offline.audio.values
            .filter { it.origin == BigPlaylistOfflineStore.ORIGIN_NETEASE || it.origin == BigPlaylistOfflineStore.ORIGIN_QQ }
            .sumOf { it.bytes }
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) { BigPlaylistOfflineStore.delete(app, detail.id) }
                bigPlaylistScans.remove(detail.id)
                _uiState.update { current ->
                    val remaining = current.offlineBigPlaylists.filterNot { it.playlist.id == detail.id }
                    current.copy(
                        offlineBigPlaylists = remaining,
                        bigPlaylists = if (current.bigPlaylistsFromCacheOnly) {
                            mergeBigPlaylistSummaries(emptyList(), remaining)
                        } else {
                            current.bigPlaylists
                        },
                        bigPlaylistError = null,
                        bigPlaylistMessage = "已删除离线文件" +
                            (if (downloadedBytes > 0L) "，释放约 ${formatBytesForMessage(downloadedBytes)}。" else "。") +
                            "PC 端歌单和手机本机原有音乐不受影响。",
                    )
                }
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(bigPlaylistError = "删除离线文件失败：${error.message ?: "未知错误"}")
                }
            }
        }
    }

    private fun formatBytesForMessage(bytes: Long): String {
        if (bytes < 1024L) return "$bytes B"
        val units = arrayOf("KB", "MB", "GB")
        var value = bytes / 1024.0
        var index = 0
        while (value >= 1024 && index < units.lastIndex) {
            value /= 1024
            index++
        }
        return "%.1f %s".format(value, units[index])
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
        bigPlaylistDetailRequest++
        _uiState.update {
            it.copy(
                pcConfigured = false,
                pcServer = "",
                pcTracks = emptyList(),
                pcPlaylists = emptyList(),
                pcError = null,
                pcMessage = "已断开 PC 主库；本机音乐库和已下载的离线大歌单不受影响。",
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
                bigPlaylists = mergeBigPlaylistSummaries(emptyList(), it.offlineBigPlaylists),
                bigPlaylistsLoaded = true,
                bigPlaylistDetailLoading = false,
                bigPlaylistsFromCacheOnly = it.offlineBigPlaylists.isNotEmpty(),
            )
        }
    }

    fun cyclePlaybackMode() {
        val mode = _uiState.value.playbackMode.next()
        PlaybackModeStore.save(app, mode)
        _uiState.update { it.copy(playbackMode = mode) }
        viewModelScope.launch { playbackController()?.applyPlaybackMode(mode) }
    }

    fun seekToPosition(positionMs: Long) {
        viewModelScope.launch {
            val active = playbackController() ?: return@launch
            val duration = active.duration.takeIf { it > 0L } ?: _uiState.value.playbackDurationMs
            val target = positionMs.coerceAtLeast(0L).let { if (duration > 0L) it.coerceAtMost(duration) else it }
            active.seekTo(target)
            _uiState.update { it.copy(playbackPositionMs = target) }
        }
    }

    fun selectPlaybackQueueItem(index: Int) {
        val state = _uiState.value
        if (index !in state.playbackQueue.indices) return
        viewModelScope.launch {
            val active = playbackController() ?: return@launch
            if (index >= active.mediaItemCount) return@launch
            active.seekToDefaultPosition(index)
            if (!active.isPlaying) active.play()
            _uiState.update { it.copy(playbackQueueIndex = index, nowPlaying = state.playbackQueue.getOrNull(index) ?: it.nowPlaying) }
        }
    }

    fun setSleepTimer(option: SleepTimerOption) {
        val now = System.currentTimeMillis()
        sleepTimerDeadlineMs = option.durationMs?.let { now + it }
        _uiState.update {
            it.copy(
                sleepTimerOption = option,
                sleepTimerRemainingMs = option.durationMs,
            )
        }
    }

    fun togglePlayback() {
        viewModelScope.launch {
            val active = playbackController() ?: return@launch
            if (active.isPlaying) {
                active.pause()
            } else {
                if (active.playbackState == Player.STATE_ENDED) active.seekTo(0, 0L)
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
        downloadWorkInfos.removeObserver(downloadWorkObserver)
        MediaController.releaseFuture(controllerFuture)
        controller = null
        super.onCleared()
    }
}
