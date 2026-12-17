package com.breezeshaw.musiclibrary

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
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
    val isScanning: Boolean = false,
    val error: String? = null,
    val nowPlaying: Track? = null,
    val isPlaying: Boolean = false,
)

class MainViewModel(application: Application) : AndroidViewModel(application) {
    private val repository = (application as MusicLibraryApplication).repository
    private val _uiState = MutableStateFlow(LibraryUiState())
    val uiState: StateFlow<LibraryUiState> = _uiState.asStateFlow()
    private var player: ExoPlayer? = null

    init {
        viewModelScope.launch {
            val cached = withContext(Dispatchers.IO) { repository.cachedTracks() }
            _uiState.update { it.copy(tracks = cached) }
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
        val active = player ?: ExoPlayer.Builder(getApplication()).build().also { created ->
            created.addListener(object : Player.Listener {
                override fun onIsPlayingChanged(isPlaying: Boolean) {
                    _uiState.update { it.copy(isPlaying = isPlaying) }
                }

                override fun onPlayerError(error: PlaybackException) {
                    _uiState.update {
                        it.copy(isPlaying = false, error = "播放“${it.nowPlaying?.title ?: "未知歌曲"}”失败：${error.message ?: error.errorCodeName}")
                    }
                }
            })
            player = created
        }
        _uiState.update { it.copy(nowPlaying = track, isPlaying = false, error = null) }
        active.setMediaItem(MediaItem.fromUri(track.uri))
        active.prepare()
        active.play()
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

