package com.breezeshaw.musiclibrary

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.breezeshaw.musiclibrary.data.LibraryStats
import com.breezeshaw.musiclibrary.data.AudioBinding
import com.breezeshaw.musiclibrary.data.OnlinePlaylistSummary
import com.breezeshaw.musiclibrary.data.PcTrack
import com.breezeshaw.musiclibrary.data.BigPlaylistSong
import com.breezeshaw.musiclibrary.data.Track
import com.breezeshaw.musiclibrary.data.stats
import com.breezeshaw.musiclibrary.ui.theme.BreezeMusicTheme

private data class BigPlaylistDownloadRequest(val allowMetered: Boolean, val songKey: String? = null)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            BreezeMusicTheme {
                val viewModel: MainViewModel = viewModel()
                val state by viewModel.uiState.collectAsStateWithLifecycle()
                val context = LocalContext.current
                val permission = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    Manifest.permission.READ_MEDIA_AUDIO
                } else {
                    Manifest.permission.READ_EXTERNAL_STORAGE
                }
                var hasPermission by remember {
                    mutableStateOf(ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED)
                }
                val permissionLauncher = rememberLauncherForActivityResult(
                    ActivityResultContracts.RequestPermission(),
                ) { granted ->
                    hasPermission = granted
                    if (granted) viewModel.refresh()
                }
                val neteaseWebLoginLauncher = rememberLauncherForActivityResult(
                    ActivityResultContracts.StartActivityForResult(),
                ) { viewModel.refreshNeteaseLogin() }
                val qqWebLoginLauncher = rememberLauncherForActivityResult(
                    ActivityResultContracts.StartActivityForResult(),
                ) { viewModel.refreshQqLogin() }
                var pendingDownloadRequest by remember { mutableStateOf<BigPlaylistDownloadRequest?>(null) }
                val notificationPermissionLauncher = rememberLauncherForActivityResult(
                    ActivityResultContracts.RequestPermission(),
                ) { granted ->
                    val pending = pendingDownloadRequest
                    pendingDownloadRequest = null
                    if (!granted) {
                        Toast.makeText(
                            this@MainActivity,
                            "未开启通知权限：离线下载仍会进行，但通知栏可能看不到进度。",
                            Toast.LENGTH_LONG,
                        ).show()
                    }
                    pending?.let { request ->
                        viewModel.downloadBigPlaylistOffline(request.allowMetered, request.songKey?.let(::setOf))
                    }
                }
                val startBigPlaylistDownload: (BigPlaylistDownloadRequest) -> Unit = { request ->
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                        ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                    ) {
                        pendingDownloadRequest = request
                        notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                    } else {
                        viewModel.downloadBigPlaylistOffline(request.allowMetered, request.songKey?.let(::setOf))
                    }
                }
                LaunchedEffect(hasPermission) {
                    if (hasPermission) viewModel.refresh()
                }
                LibraryScreen(
                    state = state,
                    hasPermission = hasPermission,
                    onRequestPermission = { permissionLauncher.launch(permission) },
                    onRefresh = viewModel::refresh,
                    onPlay = viewModel::play,
                    onPlayPc = viewModel::playPc,
                    onPlayNetease = viewModel::playNeteaseDirect,
                    onPlayQq = viewModel::playQqDirect,
                    onStartNeteaseLogin = viewModel::startNeteaseLogin,
                    onCancelNeteaseLogin = viewModel::cancelNeteaseLogin,
                    onOpenNeteaseLogin = { neteaseWebLoginLauncher.launch(Intent(context, NeteaseWebLoginActivity::class.java)) },
                    onOpenQqLogin = { qqWebLoginLauncher.launch(Intent(context, QqWebLoginActivity::class.java)) },
                    onConnectPc = viewModel::connectPc,
                    onSyncPc = viewModel::syncPc,
                    onDisconnectPc = viewModel::disconnectPc,
                    onDownloadPc = viewModel::downloadPc,
                    onDownloadRemainingPc = viewModel::downloadRemainingPc,
                    onTogglePcStar = viewModel::togglePcStar,
                    onUploadLocal = viewModel::uploadLocal,
                    onAddToPcPlaylist = viewModel::addTrackToPcPlaylist,
                    onCreatePcPlaylistWithTrack = viewModel::createPcPlaylistWithTrack,
                    onRenamePcPlaylist = viewModel::renamePcPlaylist,
                    onRemoveFromPcPlaylist = viewModel::removeTrackFromPcPlaylist,
                    onDeletePcPlaylist = viewModel::deletePcPlaylist,
                    onRefreshOnline = { viewModel.loadOnlinePlaylists(true) },
                    onOpenOnlinePlaylist = viewModel::openOnlinePlaylist,
                    onCloseOnlinePlaylist = viewModel::closeOnlinePlaylist,
                    onImportOnlinePlaylist = viewModel::importCurrentOnlinePlaylist,
                    onLoadBigPlaylists = viewModel::loadBigPlaylists,
                    onOpenBigPlaylist = viewModel::openBigPlaylist,
                    onCloseBigPlaylist = viewModel::closeBigPlaylist,
                    onRemoveFromBigPlaylist = viewModel::removeSongFromBigPlaylist,
                    onAddToBigPlaylist = viewModel::addOnlineSongToBigPlaylist,
                    onPlayBigPlaylist = viewModel::playBigPlaylist,
                    onDownloadBigPlaylist = { allowMetered -> startBigPlaylistDownload(BigPlaylistDownloadRequest(allowMetered)) },
                    onDownloadBigPlaylistSong = { song, allowMetered ->
                        startBigPlaylistDownload(BigPlaylistDownloadRequest(allowMetered, song.key))
                    },
                    onSaveBigPlaylistOnly = viewModel::saveBigPlaylistIndexOnly,
                    onCancelBigPlaylistDownload = viewModel::cancelBigPlaylistDownload,
                    onRescanBigPlaylist = viewModel::rescanBigPlaylist,
                    onDeleteBigPlaylistOffline = viewModel::deleteBigPlaylistOffline,
                    onBindBigPlaylistSong = viewModel::bindBigPlaylistSong,
                    onCheckUpdate = { viewModel.checkForAppUpdate(true) },
                    onInstallUpdate = {
                        state.updateReadyPath?.let { path ->
                            ApkUpdateInstaller.install(this@MainActivity, path)?.let { message ->
                                Toast.makeText(this@MainActivity, message, Toast.LENGTH_LONG).show()
                            }
                        }
                    },
                    onDismissUpdate = viewModel::dismissUpdateStatus,
                    onTogglePlayback = viewModel::togglePlayback,
                    onPrevious = viewModel::skipPrevious,
                    onNext = viewModel::skipNext,
                    onCyclePlaybackMode = viewModel::cyclePlaybackMode,
                    onSeek = viewModel::seekToPosition,
                    onSelectQueueItem = viewModel::selectPlaybackQueueItem,
                    onSetSleepTimer = viewModel::setSleepTimer,
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun LibraryScreen(
    state: LibraryUiState,
    hasPermission: Boolean,
    onRequestPermission: () -> Unit,
    onRefresh: () -> Unit,
    onPlay: (Track) -> Unit,
    onPlayPc: (PcTrack) -> Unit,
    onPlayNetease: (com.breezeshaw.musiclibrary.data.OnlineSong) -> Unit,
    onPlayQq: (com.breezeshaw.musiclibrary.data.OnlineSong) -> Unit,
    onStartNeteaseLogin: () -> Unit,
    onCancelNeteaseLogin: () -> Unit,
    onOpenNeteaseLogin: () -> Unit,
    onOpenQqLogin: () -> Unit,
    onConnectPc: (String, String, String) -> Unit,
    onSyncPc: () -> Unit,
    onDisconnectPc: () -> Unit,
    onDownloadPc: (PcTrack) -> Unit,
    onDownloadRemainingPc: () -> Unit,
    onTogglePcStar: (PcTrack) -> Unit,
    onUploadLocal: (Track) -> Unit,
    onAddToPcPlaylist: (com.breezeshaw.musiclibrary.data.PcPlaylist, PcTrack) -> Unit,
    onCreatePcPlaylistWithTrack: (String, PcTrack) -> Unit,
    onRenamePcPlaylist: (String, String) -> Unit,
    onRemoveFromPcPlaylist: (String, String) -> Unit,
    onDeletePcPlaylist: (String) -> Unit,
    onRefreshOnline: () -> Unit,
    onOpenOnlinePlaylist: (OnlinePlaylistSummary) -> Unit,
    onCloseOnlinePlaylist: () -> Unit,
    onImportOnlinePlaylist: () -> Unit,
    onLoadBigPlaylists: () -> Unit,
    onOpenBigPlaylist: (String) -> Unit,
    onCloseBigPlaylist: () -> Unit,
    onRemoveFromBigPlaylist: (BigPlaylistSong) -> Unit,
    onAddToBigPlaylist: (String, com.breezeshaw.musiclibrary.data.OnlineSong) -> Unit,
    onPlayBigPlaylist: (String?) -> Unit,
    onDownloadBigPlaylist: (Boolean) -> Unit,
    onDownloadBigPlaylistSong: (BigPlaylistSong, Boolean) -> Unit,
    onSaveBigPlaylistOnly: () -> Unit,
    onCancelBigPlaylistDownload: () -> Unit,
    onRescanBigPlaylist: () -> Unit,
    onDeleteBigPlaylistOffline: () -> Unit,
    onBindBigPlaylistSong: (BigPlaylistSong, AudioBinding?) -> Unit,
    onCheckUpdate: () -> Unit,
    onInstallUpdate: () -> Unit,
    onDismissUpdate: () -> Unit,
    onTogglePlayback: () -> Unit,
    onPrevious: () -> Unit,
    onNext: () -> Unit,
    onCyclePlaybackMode: () -> Unit,
    onSeek: (Long) -> Unit,
    onSelectQueueItem: (Int) -> Unit,
    onSetSleepTimer: (SleepTimerOption) -> Unit,
) {
    val stats = remember(state.tracks) { state.tracks.stats() }
    var query by rememberSaveable { mutableStateOf("") }
    var selectedTab by rememberSaveable { mutableIntStateOf(0) }
    var showNowPlaying by rememberSaveable { mutableStateOf(false) }
    var showAccountLogin by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(selectedTab, state.pcConfigured) {
        if (selectedTab == 2 && state.pcConfigured) {
            onRefreshOnline()
            onLoadBigPlaylists()
        } else if (selectedTab == 3 && state.pcConfigured) onLoadBigPlaylists()
    }
    val filtered = remember(state.tracks, query) {
        val needle = query.trim()
        if (needle.isEmpty()) state.tracks else state.tracks.filter {
            it.title.contains(needle, ignoreCase = true) ||
                it.artist.contains(needle, ignoreCase = true) ||
                it.album.contains(needle, ignoreCase = true)
        }
    }
    if (showAccountLogin) {
        AccountLoginDialog(
            state = state,
            onDismiss = { showAccountLogin = false },
            onOpenNeteaseLogin = {
                showAccountLogin = false
                onOpenNeteaseLogin()
            },
            onOpenQqLogin = {
                showAccountLogin = false
                onOpenQqLogin()
            },
        )
    }
    if (showNowPlaying && state.nowPlaying != null) {
        NowPlayingScreen(
            state = state,
            onBack = { showNowPlaying = false },
            onTogglePlayback = onTogglePlayback,
            onPrevious = onPrevious,
            onNext = onNext,
            onSeek = onSeek,
            onCyclePlaybackMode = onCyclePlaybackMode,
            onSelectQueueItem = onSelectQueueItem,
            onSetSleepTimer = onSetSleepTimer,
        )
        return
    }
    Scaffold(
        modifier = Modifier.fillMaxSize(),
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text("独乐库", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                        Text("你的本地音乐资产", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                },
                actions = {
                    if (selectedTab == 0) {
                        TextButton(onClick = onRefresh, enabled = hasPermission && !state.isScanning) {
                            Text(if (state.isScanning) "扫描中…" else "重新扫描")
                        }
                    } else if (selectedTab == 1 && state.pcConfigured) {
                        TextButton(onClick = onSyncPc, enabled = !state.pcBusy) {
                            Text(if (state.pcBusy) "同步中…" else "立即同步")
                        }
                    } else if (selectedTab == 2) {
                        TextButton(onClick = onRefreshOnline, enabled = state.pcConfigured && !state.onlinePlaylistsLoading) {
                            Text(if (state.onlinePlaylistsLoading) "读取中…" else "刷新歌单")
                        }
                    } else if (selectedTab == 3) {
                        TextButton(onClick = onLoadBigPlaylists, enabled = state.pcConfigured && !state.bigPlaylistLoading) {
                            Text(if (state.bigPlaylistLoading) "读取中…" else "刷新大歌单")
                        }
                    }
                    TextButton(onClick = { showAccountLogin = true }) { Text("账号登录") }
                },
            )
        },
        bottomBar = {
            state.nowPlaying?.let { track ->
                NowPlayingBar(
                    track = track,
                    isPlaying = state.isPlaying,
                    onToggle = onTogglePlayback,
                    onPrevious = onPrevious,
                    onNext = onNext,
                    playbackMode = state.playbackMode,
                    onCyclePlaybackMode = onCyclePlaybackMode,
                    onOpenNowPlaying = { showNowPlaying = true },
                )
            }
        },
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .background(MaterialTheme.colorScheme.surface),
        ) {
            TabRow(selectedTabIndex = selectedTab) {
                Tab(selected = selectedTab == 0, onClick = { selectedTab = 0 }, text = { Text("本机曲库") })
                Tab(selected = selectedTab == 1, onClick = { selectedTab = 1 }, text = { Text("PC 主库") })
                Tab(selected = selectedTab == 2, onClick = { selectedTab = 2 }, text = { Text("在线歌单") })
                Tab(selected = selectedTab == 3, onClick = { selectedTab = 3 }, text = { Text("大歌单") })
            }
            UpdateBanner(
                state = state,
                onCheck = onCheckUpdate,
                onInstall = onInstallUpdate,
                onDismiss = onDismissUpdate,
            )
            if (selectedTab != 3) {
                state.bigPlaylistDownloadProgress?.let { progress ->
                    DownloadProgressStrip(progress, onClick = { selectedTab = 3 })
                }
            }
            if (selectedTab == 2) {
                OnlinePlaylistTab(
                    state = state,
                    onRefresh = onRefreshOnline,
                    onOpenPlaylist = onOpenOnlinePlaylist,
                    onClosePlaylist = onCloseOnlinePlaylist,
                    onImport = onImportOnlinePlaylist,
                    onPlayPc = onPlayPc,
                    onPlayNetease = onPlayNetease,
                    onPlayQq = onPlayQq,
                    onStartNeteaseLogin = onStartNeteaseLogin,
                    onCancelNeteaseLogin = onCancelNeteaseLogin,
                    onOpenNeteaseLogin = onOpenNeteaseLogin,
                    onOpenQqLogin = onOpenQqLogin,
                    onAddToBigPlaylist = onAddToBigPlaylist,
                )
                return@Column
            }
            if (selectedTab == 3) {
                BigPlaylistTab(
                    state = state,
                    onRefresh = onLoadBigPlaylists,
                    onOpen = onOpenBigPlaylist,
                    onClose = onCloseBigPlaylist,
                    onRemoveSong = onRemoveFromBigPlaylist,
                    onPlay = onPlayBigPlaylist,
                    onDownload = onDownloadBigPlaylist,
                    onDownloadSong = onDownloadBigPlaylistSong,
                    onSavePlaylistOnly = onSaveBigPlaylistOnly,
                    onCancelDownload = onCancelBigPlaylistDownload,
                    onRescan = onRescanBigPlaylist,
                    onDeleteOffline = onDeleteBigPlaylistOffline,
                    onBindSong = onBindBigPlaylistSong,
                )
                return@Column
            }
            if (selectedTab == 1) {
                PcLibraryTab(
                    state = state,
                    onPlayPc = onPlayPc,
                    onConnectPc = onConnectPc,
                    onSyncPc = onSyncPc,
                    onDisconnectPc = onDisconnectPc,
                    onDownloadPc = onDownloadPc,
                    onDownloadRemainingPc = onDownloadRemainingPc,
                    onToggleStar = onTogglePcStar,
                    onAddToPlaylist = onAddToPcPlaylist,
                    onCreatePlaylistWithTrack = onCreatePcPlaylistWithTrack,
                    onRenamePlaylist = onRenamePcPlaylist,
                    onRemovePlaylistSong = onRemoveFromPcPlaylist,
                    onDeletePlaylist = onDeletePcPlaylist,
                    onCheckUpdate = onCheckUpdate,
                )
                return@Column
            }
            if (!hasPermission) {
                PermissionPrompt(onRequestPermission)
                return@Column
            }
            StatsRow(stats)
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                singleLine = true,
                shape = RoundedCornerShape(18.dp),
                placeholder = { Text("搜索歌名、歌手或专辑") },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            )
            state.error?.let { message ->
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 4.dp),
                    shape = RoundedCornerShape(14.dp),
                    color = MaterialTheme.colorScheme.errorContainer,
                ) {
                    Text(
                        message,
                        modifier = Modifier.padding(12.dp),
                        color = MaterialTheme.colorScheme.onErrorContainer,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
            state.localMessage?.let { message ->
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 4.dp),
                    shape = RoundedCornerShape(14.dp),
                    color = MaterialTheme.colorScheme.secondaryContainer,
                ) {
                    Text(
                        message,
                        modifier = Modifier.padding(12.dp),
                        color = MaterialTheme.colorScheme.onSecondaryContainer,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
            when {
                state.tracks.isEmpty() && state.isScanning -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        androidx.compose.material3.CircularProgressIndicator()
                        Spacer(Modifier.height(12.dp))
                        Text("正在扫描本机音乐…", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                state.tracks.isEmpty() -> EmptyLibrary()
                filtered.isEmpty() -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text("没有找到匹配“$query”的歌曲", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                else -> LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 4.dp, bottom = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    items(filtered, key = { it.mediaId }) { track ->
                        TrackRow(
                            track = track,
                            selected = state.nowPlaying?.key == "local:${track.mediaId}",
                            uploading = state.uploadingLocal.contains(track.mediaId),
                            onClick = { onPlay(track) },
                            onUpload = { onUploadLocal(track) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun StatsRow(stats: LibraryStats) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        StatCard("歌曲", stats.tracks.toString(), Modifier.weight(1f))
        StatCard("歌手", stats.artists.toString(), Modifier.weight(1f))
        StatCard("专辑", stats.albums.toString(), Modifier.weight(1f))
        StatCard("总时长", formatTotalDuration(stats.totalDurationMs), Modifier.weight(1.25f))
    }
}

@Composable
private fun StatCard(label: String, value: String, modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f),
    ) {
        Column(Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) {
            Text(value, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, maxLines = 1)
            Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun TrackRow(
    track: Track,
    selected: Boolean,
    uploading: Boolean,
    onClick: () -> Unit,
    onUpload: () -> Unit,
) {
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(16.dp),
        color = if (selected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .size(42.dp)
                    .clip(CircleShape)
                    .background(if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.secondaryContainer),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    track.title.firstOrNull()?.toString() ?: "♪",
                    color = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSecondaryContainer,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                )
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(track.title, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    "${track.artist} · ${track.album}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.width(8.dp))
            Column(horizontalAlignment = Alignment.End) {
                Text(formatDuration(track.durationMs), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                TextButton(onClick = onUpload, enabled = !uploading) {
                    Text(if (uploading) "上传中…" else "上传到 PC", style = MaterialTheme.typography.labelSmall)
                }
            }
        }
    }
}

@Composable
private fun NowPlayingBar(
    track: PlaybackItem,
    isPlaying: Boolean,
    onToggle: () -> Unit,
    onPrevious: () -> Unit,
    onNext: () -> Unit,
    playbackMode: PlaybackMode,
    onCyclePlaybackMode: () -> Unit,
    onOpenNowPlaying: () -> Unit,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        tonalElevation = 6.dp,
        shadowElevation = 6.dp,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 10.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f).clickable(onClick = onOpenNowPlaying)) {
                    Text(if (isPlaying) "正在播放 · 点按展开" else "已选中 · 点按展开", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                    Text(track.title, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(track.artist, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Spacer(Modifier.width(12.dp))
                TextButton(onClick = onPrevious) { Text("上一首") }
                TextButton(onClick = onNext) { Text("下一首") }
                FilledTonalButton(onClick = onToggle) { Text(if (isPlaying) "暂停" else "播放") }
            }
            Row(
                modifier = Modifier.padding(top = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("播放模式", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.width(8.dp))
                Surface(
                    onClick = onCyclePlaybackMode,
                    shape = RoundedCornerShape(50),
                    color = MaterialTheme.colorScheme.secondaryContainer,
                ) {
                    Text(
                        "${playbackMode.label} · 点按切换",
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSecondaryContainer,
                    )
                }
                Spacer(Modifier.width(8.dp))
                Text(
                    playbackMode.description,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun DownloadProgressStrip(progress: BigPlaylistDownloadProgress, onClick: () -> Unit) {
    Surface(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth(),
        color = MaterialTheme.colorScheme.secondaryContainer,
    ) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (progress.waitingForNetwork) {
                        "离线下载排队中 · 等待 Wi‑Fi · ${progress.playlistName}"
                    } else {
                        "离线下载 · ${progress.playlistName} · ${progress.processed}/${progress.total}"
                    },
                    modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.labelMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text("查看", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
            }
            LinearProgressIndicator(
                progress = { if (progress.total > 0) progress.processed.toFloat() / progress.total else 0f },
                modifier = Modifier.fillMaxWidth().padding(top = 3.dp),
            )
        }
    }
}

@Composable
private fun PermissionPrompt(onRequestPermission: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("允许读取本机音频", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(10.dp))
        Text(
            "独乐库只读取设备上的音频文件和基础标签，用来建立你的本地音乐库；不上传文件，也不会修改音频。",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(20.dp))
        Button(onClick = onRequestPermission) { Text("授予音频读取权限") }
    }
}

@Composable
private fun EmptyLibrary() {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("本地曲库还是空的", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(10.dp))
        Text(
            "把合法下载的 MP3、FLAC、M4A 等音频放到手机的 Music 文件夹后，点击右上角“重新扫描”。加密音乐平台的 .mflac 缓存不会被导入。",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(16.dp))
        Text("也可以在「在线歌单」中把歌曲加入大歌单，或把已匹配的歌曲导入 PC 主库。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
    }
}

private fun formatDuration(durationMs: Long): String {
    val totalSeconds = (durationMs / 1000).coerceAtLeast(0)
    val hours = totalSeconds / 3600
    val minutes = (totalSeconds % 3600) / 60
    val seconds = totalSeconds % 60
    return if (hours > 0) "%d:%02d:%02d".format(hours, minutes, seconds) else "%d:%02d".format(minutes, seconds)
}

private fun formatTotalDuration(durationMs: Long): String {
    val totalMinutes = (durationMs / 60000).coerceAtLeast(0)
    return if (totalMinutes >= 60) "${totalMinutes / 60}时${totalMinutes % 60}分" else "${totalMinutes}分"
}
