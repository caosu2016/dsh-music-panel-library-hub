package com.breezeshaw.musiclibrary

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import com.breezeshaw.musiclibrary.data.PcPreferences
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

data class LibraryUiState(
    val tracks: List<Track> = emptyList(),
    val pcTracks: List<PcTrack> = emptyList(),
    val pcServer: String = "",
    val pcConfigured: Boolean = false,
    val pcBusy: Boolean = false,
    val pcError: String? = null,
    val pcMessage: String? = null,
    val pcLastSync: Long = 0L,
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
        val url = PcSync.streamUrl(app, track.id) ?: return
        val active = player ?: createPlayer()
        val item = PlaybackItem("pc:${track.id}", track.title, track.artist, url)
        _uiState.update { it.copy(nowPlaying = item, isPlaying = false, error = null) }
        active.setMediaItem(MediaItem.fromUri(url))
        active.prepare()
        active.play()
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
                PcSyncWorker.schedule(app)
                _uiState.update {
                    it.copy(
                        pcTracks = tracks,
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
                _uiState.update {
                    it.copy(
                        pcTracks = tracks,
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
            it.copy(pcConfigured = false, pcServer = "", pcTracks = emptyList(), pcError = null, pcMessage = "已断开 PC 主库；本机音乐库不受影响。", pcLastSync = 0)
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
