package com.breezeshaw.musiclibrary

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.breezeshaw.musiclibrary.data.PcTrack
import com.breezeshaw.musiclibrary.data.PcPlaylist
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
internal fun PcLibraryTab(
    state: LibraryUiState,
    onPlayPc: (PcTrack) -> Unit,
    onConnectPc: (String, String, String) -> Unit,
    onSyncPc: () -> Unit,
    onDisconnectPc: () -> Unit,
    onDownloadPc: (PcTrack) -> Unit,
    onDownloadRemainingPc: () -> Unit,
    onToggleStar: (PcTrack) -> Unit,
    onAddToPlaylist: (PcPlaylist, PcTrack) -> Unit,
    onCreatePlaylistWithTrack: (String, PcTrack) -> Unit,
    onRenamePlaylist: (String, String) -> Unit,
    onRemovePlaylistSong: (String, String) -> Unit,
    onDeletePlaylist: (String) -> Unit,
    onCheckUpdate: () -> Unit,
) {
    var playlistTarget by remember { mutableStateOf<PcTrack?>(null) }
    var managedPlaylistId by remember { mutableStateOf<String?>(null) }
    if (!state.pcConfigured) {
        ConnectPcForm(state = state, onConnectPc = onConnectPc)
        return
    }
    var query by rememberSaveable { mutableStateOf("") }
    val filtered = remember(state.pcTracks, query) {
        val needle = query.trim()
        if (needle.isEmpty()) state.pcTracks else state.pcTracks.filter {
            it.title.contains(needle, true) || it.artist.contains(needle, true) || it.album.contains(needle, true)
        }
    }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp),
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = 8.dp),
            shape = RoundedCornerShape(18.dp),
            color = MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.65f),
        ) {
            Column(Modifier.padding(14.dp)) {
                Text("PC 主库", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Text(state.pcServer, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    buildString {
                        append("共 ${state.pcTracks.size} 首")
                        append(" · 已离线 ${state.pcTracks.count { !it.offlinePath.isNullOrBlank() }} 首")
                        append(" · 歌单 ${state.pcPlaylists.size} 个")
                        if (state.pcLastSync > 0) append(" · 上次同步 ${formatTime(state.pcLastSync)}")
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSecondaryContainer,
                )
                if (state.pcPlaylists.isNotEmpty()) {
                    Row(Modifier.horizontalScroll(rememberScrollState())) {
                        state.pcPlaylists.forEach { playlist ->
                            TextButton(onClick = { managedPlaylistId = playlist.id }) {
                                Text("管理 · ${playlist.name}（${playlist.songCount}）")
                            }
                        }
                    }
                }
                TextButton(
                    onClick = onCheckUpdate,
                    enabled = !state.updateChecking && !state.updateDownloading,
                ) {
                    Text(
                        when {
                            state.updateChecking -> "正在检查更新…"
                            state.updateDownloading -> "正在下载更新…"
                            else -> "检查 App 更新"
                        },
                    )
                }
            }
        }
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Button(onClick = onSyncPc, enabled = !state.pcBusy) { Text(if (state.pcBusy) "同步中…" else "立即同步") }
            FilledTonalButton(onClick = onDownloadRemainingPc, enabled = !state.pcBulkRunning && !state.pcBusy) {
                Text(if (state.pcBulkRunning) "下载中…" else "下载全部")
            }
            OutlinedButton(onClick = onDisconnectPc, enabled = !state.pcBusy) { Text("断开") }
        }
        state.pcMessage?.let { MessageSurface(it, error = false) }
        (state.pcError ?: state.error)?.let { MessageSurface(it, error = true) }
        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            modifier = Modifier
                .fillMaxWidth()
                .padding(vertical = 8.dp),
            singleLine = true,
            shape = RoundedCornerShape(18.dp),
            placeholder = { Text("搜索 PC 主库的歌名、歌手或专辑") },
        )
        when {
            state.pcTracks.isEmpty() && state.pcBusy -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    CircularProgressIndicator()
                    Spacer(Modifier.height(10.dp))
                    Text("正在读取 PC 主库…", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            state.pcTracks.isEmpty() -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text("PC 主库暂无歌曲。把音频放入 PC 主库目录并扫描后，在这里点“立即同步”。", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            filtered.isEmpty() -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text("没有匹配“$query”的歌曲", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            else -> LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                items(filtered, key = { it.id }) { track ->
                    PcTrackRow(
                        track = track,
                        selected = state.nowPlaying?.key == "pc:${track.id}",
                        downloading = state.pcDownloading.contains(track.id),
                        starring = state.pcStarUpdating.contains(track.id),
                        onClick = { onPlayPc(track) },
                        onDownload = { onDownloadPc(track) },
                        onToggleStar = { onToggleStar(track) },
                        onChoosePlaylist = { playlistTarget = track },
                    )
                }
            }
        }
    }
    playlistTarget?.let { track ->
        AddToPlaylistDialog(
            track = track,
            playlists = state.pcPlaylists,
            busy = state.pcPlaylistBusy,
            onDismiss = { playlistTarget = null },
            onAdd = { playlist ->
                onAddToPlaylist(playlist, track)
                playlistTarget = null
            },
            onCreate = { name ->
                onCreatePlaylistWithTrack(name, track)
                playlistTarget = null
            },
        )
    }
    state.pcPlaylists.firstOrNull { it.id == managedPlaylistId }?.let { playlist ->
        PlaylistManagerDialog(
            playlist = playlist,
            tracks = state.pcTracks,
            busy = state.pcPlaylistBusy,
            onDismiss = { managedPlaylistId = null },
            onRename = { name -> onRenamePlaylist(playlist.id, name) },
            onRemoveSong = { songId -> onRemovePlaylistSong(playlist.id, songId) },
            onDelete = {
                onDeletePlaylist(playlist.id)
                managedPlaylistId = null
            },
        )
    }
}

@Composable
private fun PlaylistManagerDialog(
    playlist: PcPlaylist,
    tracks: List<PcTrack>,
    busy: Boolean,
    onDismiss: () -> Unit,
    onRename: (String) -> Unit,
    onRemoveSong: (String) -> Unit,
    onDelete: () -> Unit,
) {
    var name by remember(playlist.id) { mutableStateOf(playlist.name) }
    var confirmDelete by remember(playlist.id) { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("管理歌单") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it.take(80) },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    label = { Text("歌单名称") },
                )
                Spacer(Modifier.height(8.dp))
                Button(
                    onClick = { onRename(name) },
                    enabled = !busy && name.isNotBlank() && name.trim() != playlist.name,
                ) { Text("保存改名") }
                Spacer(Modifier.height(14.dp))
                Text("歌曲（${playlist.songCount}）", fontWeight = FontWeight.Bold)
                playlist.songIds.forEachIndexed { index, songId ->
                    val track = tracks.firstOrNull { it.id == songId }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(track?.title ?: "未知曲目 ${index + 1}", maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (track != null) {
                                Text(track.artist, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                        TextButton(onClick = { onRemoveSong(songId) }, enabled = !busy) { Text("移出") }
                    }
                }
                Spacer(Modifier.height(14.dp))
                Button(
                    onClick = {
                        if (confirmDelete) onDelete() else confirmDelete = true
                    },
                    enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                ) {
                    Text(if (confirmDelete) "再次点击确认删除" else "删除歌单")
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text("关闭") } },
    )
}

@Composable
private fun AddToPlaylistDialog(
    track: PcTrack,
    playlists: List<PcPlaylist>,
    busy: Boolean,
    onDismiss: () -> Unit,
    onAdd: (PcPlaylist) -> Unit,
    onCreate: (String) -> Unit,
) {
    var newName by remember(track.id) { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("将“${track.title}”加入歌单") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                if (playlists.isEmpty()) {
                    Text("PC 主库还没有歌单。可以在下面新建一个。", style = MaterialTheme.typography.bodySmall)
                }
                playlists.forEach { playlist ->
                    val already = playlist.songIds.contains(track.id)
                    TextButton(onClick = { onAdd(playlist) }, enabled = !busy && !already) {
                        Text(
                            buildString {
                                append(playlist.name)
                                append("（${playlist.songCount} 首")
                                if (already) append("，已包含")
                                append("）")
                            },
                        )
                    }
                }
                Spacer(Modifier.height(10.dp))
                OutlinedTextField(
                    value = newName,
                    onValueChange = { newName = it.take(80) },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    label = { Text("新建歌单并加入这首歌") },
                )
                Spacer(Modifier.height(8.dp))
                Button(onClick = { onCreate(newName) }, enabled = !busy && newName.isNotBlank()) {
                    Text(if (busy) "正在写入…" else "新建并加入")
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text("关闭") } },
    )
}

@Composable
private fun ConnectPcForm(state: LibraryUiState, onConnectPc: (String, String, String) -> Unit) {
    var server by rememberSaveable { mutableStateOf(BuildConfig.DEFAULT_PC_SERVER) }
    var username by rememberSaveable { mutableStateOf(BuildConfig.DEFAULT_PC_USERNAME) }
    var password by remember { mutableStateOf(BuildConfig.DEFAULT_PC_PASSWORD) }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
    ) {
        Text("连接 PC 主库", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(8.dp))
        Text(
            "在 PC 上运行 Navidrome/Subsonic 后，填入它的局域网地址。本 APK 已预填此 PC 的默认地址和账号，通常直接点“连接并同步”即可；登录后只在这一台手机保存。",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(16.dp))
        OutlinedTextField(
            value = server,
            onValueChange = { server = it },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
            label = { Text("PC 主库地址") },
            placeholder = { Text("http://192.168.1.10:4533") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
        )
        Spacer(Modifier.height(10.dp))
        OutlinedTextField(
            value = username,
            onValueChange = { username = it },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
            label = { Text("用户名") },
        )
        Spacer(Modifier.height(10.dp))
        OutlinedTextField(
            value = password,
            onValueChange = { password = it },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
            label = { Text("密码") },
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        )
        Spacer(Modifier.height(16.dp))
        Button(
            onClick = { onConnectPc(server, username, password) },
            enabled = !state.pcBusy && server.isNotBlank() && username.isNotBlank() && password.isNotEmpty(),
            modifier = Modifier.fillMaxWidth(),
        ) {
            if (state.pcBusy) {
                CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                Spacer(Modifier.width(8.dp))
            }
            Text(if (state.pcBusy) "正在连接并同步…" else "连接并同步")
        }
        state.pcMessage?.let { MessageSurface(it, error = false) }
        state.pcError?.let { MessageSurface(it, error = true) }
        Spacer(Modifier.height(14.dp))
        Text(
            "同步计划：仅非计费 Wi‑Fi，每 12 小时一次后台检查；打开“立即同步”可随时按需同步。小米/HyperOS 若限制后台，请将本应用设为无电池限制并允许自启动。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun MessageSurface(message: String, error: Boolean) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 8.dp),
        shape = RoundedCornerShape(14.dp),
        color = if (error) MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.secondaryContainer,
    ) {
        Text(
            message,
            modifier = Modifier.padding(12.dp),
            style = MaterialTheme.typography.bodySmall,
            color = if (error) MaterialTheme.colorScheme.onErrorContainer else MaterialTheme.colorScheme.onSecondaryContainer,
        )
    }
}

@Composable
private fun PcTrackRow(
    track: PcTrack,
    selected: Boolean,
    downloading: Boolean,
    starring: Boolean,
    onClick: () -> Unit,
    onDownload: () -> Unit,
    onToggleStar: () -> Unit,
    onChoosePlaylist: () -> Unit,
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
            TextButton(onClick = onToggleStar, enabled = !starring) {
                Text(
                    if (track.starred) "★" else "☆",
                    style = MaterialTheme.typography.titleLarge,
                    color = if (track.starred) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Column(horizontalAlignment = Alignment.End) {
                Text(formatPcDuration(track.durationMs), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Row {
                    TextButton(onClick = onChoosePlaylist) {
                        Text("歌单", style = MaterialTheme.typography.labelSmall)
                    }
                    TextButton(
                        onClick = onDownload,
                        enabled = !downloading && track.offlinePath.isNullOrBlank(),
                    ) {
                        Text(
                            when {
                                !track.offlinePath.isNullOrBlank() -> "已离线"
                                downloading -> "下载中…"
                                else -> "下载"
                            },
                            style = MaterialTheme.typography.labelSmall,
                        )
                    }
                }
            }
        }
    }
}

private fun formatPcDuration(durationMs: Long): String {
    val totalSeconds = (durationMs / 1000).coerceAtLeast(0)
    val hours = totalSeconds / 3600
    val minutes = (totalSeconds % 3600) / 60
    val seconds = totalSeconds % 60
    return if (hours > 0) "%d:%02d:%02d".format(hours, minutes, seconds) else "%d:%02d".format(minutes, seconds)
}

private fun formatTime(timestamp: Long): String = SimpleDateFormat("MM-dd HH:mm", Locale.getDefault()).format(Date(timestamp))
