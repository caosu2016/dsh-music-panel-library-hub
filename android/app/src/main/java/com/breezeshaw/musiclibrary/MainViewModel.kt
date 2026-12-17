package com.breezeshaw.musiclibrary

import android.app.Application
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import com.breezeshaw.musiclibrary.data.PcPreferences
import com.breezeshaw.musiclibrary.data.PcPlaylist
import com.breezeshaw.musiclibrary.data.PcSync
import com.breezeshaw.musiclibrary.data.PcSyncWorker
import com.breezeshaw.musiclibrary.data.PcTrack
import com.breezeshaw.musiclibrary.data.normalizePcServer
import com.breezeshaw.musiclibrary.data.Track
import kotlinx.coroutines.Dispatchers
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
    private var player: ExoPlayer? = null
    private val app = application

    init {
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
                )
            }
            if (config != null) syncPc()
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
        val active = player ?: createPlayer()
        val item = PlaybackItem("local:${track.mediaId}", track.title, track.artist, track.uri)
        _uiState.update { it.copy(nowPlaying = item, isPlaying = false, error = null) }
        active.setMediaItem(MediaItem.fromUri(track.uri))
        active.prepare()
        active.play()
    }

    fun playPc(track: PcTrack) {
        val localPath = track.offlinePath?.takeIf { File(it).exists() }
        val url = localPath?.let { Uri.fromFile(File(it)).toString() } ?: PcSync.streamUrl(app, track.id) ?: return
        val active = player ?: createPlayer()
        val item = PlaybackItem("pc:${track.id}", track.title, track.artist, url)
        _uiState.update { it.copy(nowPlaying = item, isPlaying = false, error = null) }
        active.setMediaItem(MediaItem.fromUri(url))
        active.prepare()
        active.play()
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

    private fun createPlayer(): ExoPlayer {
        val created = ExoPlayer.Builder(getApplication()).build()
        created.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                _uiState.update { it.copy(isPlaying = isPlaying) }
            }

            override fun onPlayerError(error: PlaybackException) {
                _uiState.update {
                    it.copy(
                        isPlaying = false,
                        error = "播放“${it.nowPlaying?.title ?: "未知歌曲"}”失败：${error.message ?: error.errorCodeName}",
                    )
                }
            }
        })
        player = created
        return created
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
            it.copy(pcConfigured = false, pcServer = "", pcTracks = emptyList(), pcPlaylists = emptyList(), pcError = null, pcMessage = "已断开 PC 主库；本机音乐库不受影响。", pcLastSync = 0, pcDownloading = emptySet(), pcBulkRunning = false, pcStarUpdating = emptySet(), pcPlaylistBusy = false)
        }
    }

    fun togglePlayback() {
        val active = player ?: return
        if (active.isPlaying) {
            active.pause()
        } else {
            if (active.playbackState == Player.STATE_ENDED) active.seekTo(0)
            active.play()
        }
    }

    override fun onCleared() {
        player?.release()
        player = null
        super.onCleared()
    }
}
