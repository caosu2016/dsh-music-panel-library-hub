package com.breezeshaw.musiclibrary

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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.breezeshaw.musiclibrary.data.BigPlaylistSong
import com.breezeshaw.musiclibrary.data.BigPlaylistSummary
import com.breezeshaw.musiclibrary.data.OfflineBigPlaylist

@Composable
internal fun BigPlaylistTab(
    state: LibraryUiState,
    onRefresh: () -> Unit,
    onOpen: (String) -> Unit,
    onClose: () -> Unit,
    onRemoveSong: (BigPlaylistSong) -> Unit,
    onPlay: (String?) -> Unit,
    onDownload: () -> Unit,
    onCancelDownload: () -> Unit,
    onRescan: () -> Unit,
    onDeleteOffline: () -> Unit,
) {
    val detail = state.bigPlaylistDetail
    if (detail != null) {
        BigPlaylistDetailView(
            state = state,
            onClose = onClose,
            onRemoveSong = onRemoveSong,
            onPlay = onPlay,
            onDownload = onDownload,
            onCancelDownload = onCancelDownload,
            onRescan = onRescan,
            onDeleteOffline = onDeleteOffline,
        )
        return
    }
    val hasOffline = state.offlineBigPlaylists.isNotEmpty()
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Text(
            "大歌单",
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(top = 14.dp),
        )
        Text(
            "歌单在 PC 端合并、排序；手机端可整单离线保存、播放、逐首移除，并从在线歌单加入。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (state.bigPlaylistsFromCacheOnly && hasOffline) {
            BigPlaylistMessage("当前显示手机里已保存的离线大歌单。连接 PC 后可刷新最新内容。")
        }
        state.bigPlaylistError?.let { BigPlaylistMessage(it, error = true) }
        if (!state.pcConfigured && state.bigPlaylistLoading.not() && state.bigPlaylists.isEmpty() && !hasOffline) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(
                    "尚未连接 PC。连接后可读取大歌单；\n下载完成后，无需 PC 或 Wi‑Fi 也能播放。",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            return
        }
        if (state.bigPlaylistLoading && state.bigPlaylists.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    CircularProgressIndicator()
                    Spacer(Modifier.height(10.dp))
                    Text("正在读取 PC 端大歌单…", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            return
        }
        if (state.bigPlaylistsLoaded && state.bigPlaylists.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(
                    "没有可显示的大歌单。\n请先在 PC 端创建并合并，再回来刷新。",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodyLarge,
                )
            }
            return
        }
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(top = 12.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(state.bigPlaylists, key = { it.id }) { playlist ->
                BigPlaylistRow(
                    playlist = playlist,
                    offline = state.offlineBigPlaylists.firstOrNull { it.playlist.id == playlist.id },
                    download = state.bigPlaylistDownloadProgress?.takeIf { it.playlistId == playlist.id },
                    onClick = { onOpen(playlist.id) },
                )
            }
        }
    }
}

@Composable
private fun BigPlaylistRow(
    playlist: BigPlaylistSummary,
    offline: OfflineBigPlaylist?,
    download: BigPlaylistDownloadProgress?,
    onClick: () -> Unit,
) {
    val offlineLine = offline?.let { saved ->
        val sameVersion = saved.playlist.updatedAt == playlist.updatedAt &&
            saved.playlist.songs.size == playlist.songCount &&
            saved.playlist.name == playlist.name
        when {
            sameVersion && saved.isComplete -> "已离线保存 · ${playlist.songCount} 首"
            sameVersion -> "离线可用 ${saved.offlineSongCount}/${playlist.songCount} 首"
            else -> "有旧版离线包 · ${saved.audio.size} 首"
        }
    }
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f),
    ) {
        Row(
            modifier = Modifier.padding(start = 14.dp, top = 10.dp, bottom = 10.dp, end = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(playlist.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Text("${playlist.songCount} 首", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                offlineLine?.let {
                    Text(it, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
                }
                download?.let {
                    Text(
                        "正在离线下载 ${it.processed}/${it.total} 首",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
            }
            TextButton(onClick = onClick) { Text("打开") }
        }
    }
}

@Composable
private fun BigPlaylistDetailView(
    state: LibraryUiState,
    onClose: () -> Unit,
    onRemoveSong: (BigPlaylistSong) -> Unit,
    onPlay: (String?) -> Unit,
    onDownload: () -> Unit,
    onCancelDownload: () -> Unit,
    onRescan: () -> Unit,
    onDeleteOffline: () -> Unit,
) {
    val detail = state.bigPlaylistDetail ?: return
    val offline = state.offlineBigPlaylists.firstOrNull { it.playlist.id == detail.id }
    val progress = state.bigPlaylistDownloadProgress?.takeIf { it.playlistId == detail.id }
    val otherDownload = state.bigPlaylistDownloadProgress?.takeIf { it.playlistId != detail.id }
    val offlineAvailable = detail.songs.count { song -> offline?.audio?.containsKey(song.key) == true }
    val missing = detail.songs.size - offlineAvailable
    val snapshotOutdated = offline != null && offline.playlist != detail
    val controlsEnabled = !state.bigPlaylistBusy && state.bigPlaylistDownloadProgress == null
    val downloadEnabled = controlsEnabled && detail.songs.isNotEmpty() && (offline == null || missing > 0 || snapshotOutdated)
    val downloadLabel = when {
        progress != null -> "下载中…"
        offline == null -> "下载整张歌单"
        missing > 0 -> "继续离线下载"
        snapshotOutdated -> "更新离线歌单"
        else -> "已离线保存"
    }
    val failedTitles = if (offline != null && missing > 0) {
        detail.songs.filter { it.key in offline.failures }.take(3).map { "《${it.title}》" }
    } else {
        emptyList()
    }
    var confirmDelete by remember(detail.id) { mutableStateOf(false) }
    if (confirmDelete && offline != null) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text("删除离线文件？") },
            text = {
                Text("将从手机删除“${detail.name}”的离线目录和已下载音频。PC 端歌单和手机本机原有音乐不会删除。")
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmDelete = false
                    onDeleteOffline()
                }) { Text("删除离线文件") }
            },
            dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text("取消") } },
        )
    }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TextButton(onClick = onClose) { Text("← 返回") }
            Column(Modifier.weight(1f)) {
                Text(detail.name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    "${detail.songs.size} 首 · " + when {
                        offline == null -> "未离线保存"
                        snapshotOutdated -> "离线可用 $offlineAvailable/${detail.songs.size} 首（旧版歌单）"
                        else -> "离线可用 $offlineAvailable/${detail.songs.size} 首"
                    },
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        Text(
            "离线保存只收录能取得完整音频的歌曲；保存后离开 PC 和 Wi‑Fi 仍可播放这部分的离线文件。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(6.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Button(onClick = { onPlay(null) }, enabled = controlsEnabled) {
                Text(if (state.bigPlaylistBusy) "正在准备…" else "播放大歌单")
            }
            Spacer(Modifier.width(8.dp))
            OutlinedButton(onClick = onDownload, enabled = downloadEnabled) { Text(downloadLabel) }
        }
        if (progress != null) {
            LinearProgressIndicator(
                progress = { if (progress.total > 0) progress.processed.toFloat() / progress.total else 0f },
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f).padding(end = 8.dp)) {
                    Text(
                        if (progress.currentTitle.isBlank()) "正在准备离线下载…" else "正在处理 ${progress.processed}/${progress.total}：${progress.currentTitle}",
                        style = MaterialTheme.typography.labelMedium,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        "已离线 ${progress.available}/${progress.total} 首 · ${formatOfflineBytes(progress.bytes)}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                TextButton(onClick = onCancelDownload) { Text("暂停下载") }
            }
        } else {
            Spacer(Modifier.height(4.dp))
            val offlineText = when {
                offline == null -> "尚未离线保存。点“下载整张歌单”把歌单和音频存到手机；建议在 Wi‑Fi 下操作。"
                snapshotOutdated && missing == 0 -> "歌单内容有更新，已保存音频仍可播放；点“更新离线歌单”同步目录与顺序。"
                missing == 0 -> "离线保存完整：$offlineAvailable/${detail.songs.size} 首，可离开 PC 和 Wi‑Fi 播放。"
                offlineAvailable > 0 -> "已离线保存 $offlineAvailable/${detail.songs.size} 首；还有 $missing 首未取得完整音频，可稍后继续重试。"
                else -> "已保存歌单目录，但还没有可离线播放的音频。请检查网络、登录状态或稍后重试。"
            }
            Text(
                offlineText,
                style = MaterialTheme.typography.bodySmall,
                color = if (missing == 0 && offline != null) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (failedTitles.isNotEmpty()) {
                Text(
                    "最近未完成：${failedTitles.joinToString("、")}" + if (detail.songs.count { it.key in (offline?.failures ?: emptyMap()) } > failedTitles.size) " 等" else "",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            otherDownload?.let {
                Text("“${it.playlistName}”正在离线下载（${it.processed}/${it.total}），完成或暂停后可操作当前歌单。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "首次播放会扫描整张歌单，本次启动内复用结果；歌单更新、播放异常或 App 重启后会重新扫描。",
                modifier = Modifier.weight(1f).padding(end = 4.dp),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            TextButton(onClick = onRescan, enabled = controlsEnabled) { Text("重新扫描") }
            if (offline != null) {
                TextButton(onClick = { confirmDelete = true }, enabled = controlsEnabled) { Text("删除离线文件") }
            }
        }
        if (state.bigPlaylistDetailLoading) {
            Text("正在检查 PC 端最新内容…", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
        }
        state.bigPlaylistError?.let { BigPlaylistMessage(it, error = true) }
        state.bigPlaylistMessage?.let { BigPlaylistMessage(it) }
        if (detail.songs.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text("这个大歌单还是空的。请到在线歌单中逐首加入。", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            return
        }
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(top = 8.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            itemsIndexed(detail.songs, key = { index, song -> "big:$index:${song.key}" }) { _, song ->
                val songOffline = offline?.audio?.containsKey(song.key) == true
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
                ) {
                    Row(
                        modifier = Modifier.padding(start = 12.dp, top = 8.dp, bottom = 8.dp, end = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(song.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(
                                song.artist + if (song.album.isNotBlank()) " · ${song.album}" else "",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                (if (song.provider == "qq") "QQ 音乐" else "网易云音乐") + when {
                                    songOffline -> " · 已离线"
                                    offline != null -> " · 未离线"
                                    else -> ""
                                },
                                style = MaterialTheme.typography.labelSmall,
                                color = if (songOffline) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            if (song.alternates.isNotEmpty()) {
                                Text(
                                    "已合并另一平台备用源",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.primary,
                                )
                            }
                        }
                        TextButton(onClick = { onPlay(song.key) }, enabled = controlsEnabled) { Text("播放") }
                        TextButton(onClick = { onRemoveSong(song) }, enabled = controlsEnabled) { Text("移除") }
                    }
                }
            }
        }
    }
}

private fun formatOfflineBytes(bytes: Long): String {
    if (bytes <= 0L) return "0 B"
    val units = arrayOf("B", "KB", "MB", "GB")
    var value = bytes.toDouble()
    var index = 0
    while (value >= 1024 && index < units.lastIndex) {
        value /= 1024
        index++
    }
    return if (index == 0) "${bytes} B" else "%.1f %s".format(value, units[index])
}

@Composable
private fun BigPlaylistMessage(message: String, error: Boolean = false) {
    Surface(
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        shape = RoundedCornerShape(14.dp),
        color = if (error) MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.secondaryContainer,
    ) {
        Text(
            message,
            modifier = Modifier.padding(10.dp),
            color = if (error) MaterialTheme.colorScheme.onErrorContainer else MaterialTheme.colorScheme.onSecondaryContainer,
            style = MaterialTheme.typography.bodySmall,
        )
    }
}
