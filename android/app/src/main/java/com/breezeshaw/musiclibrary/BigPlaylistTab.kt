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
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.breezeshaw.musiclibrary.data.BigPlaylistSong
import com.breezeshaw.musiclibrary.data.BigPlaylistSummary

@Composable
internal fun BigPlaylistTab(
    state: LibraryUiState,
    onRefresh: () -> Unit,
    onOpen: (String) -> Unit,
    onClose: () -> Unit,
    onRemoveSong: (BigPlaylistSong) -> Unit,
    onPlay: (String?) -> Unit,
) {
    val detail = state.bigPlaylistDetail
    if (detail != null) {
        BigPlaylistDetailView(
            state = state,
            onClose = onClose,
            onRemoveSong = onRemoveSong,
            onPlay = onPlay,
        )
        return
    }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Text(
            "大歌单",
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(top = 14.dp),
        )
        Text(
            "歌单合并与排序在 PC 端管理；这里可查看、播放连续队列、删除单曲，并从在线歌单逐首加入。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        state.bigPlaylistError?.let { BigPlaylistMessage(it, error = true) }
        if (!state.pcConfigured) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text("请先到“PC 主库”页连接 PC 主库和在线助手。", color = MaterialTheme.colorScheme.onSurfaceVariant)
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
                    "PC 端还没有大歌单。\n请先在 PC 端创建并合并，再回来刷新。",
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
                BigPlaylistRow(playlist, onClick = { onOpen(playlist.id) })
            }
        }
    }
}

@Composable
private fun BigPlaylistRow(playlist: BigPlaylistSummary, onClick: () -> Unit) {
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
) {
    val detail = state.bigPlaylistDetail ?: return
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TextButton(onClick = onClose) { Text("← 返回") }
            Column(Modifier.weight(1f)) {
                Text(detail.name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("${detail.songs.size} 首 · 数据保存在 PC", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Text(
            "PC 端负责合并与整理。在手机端可逐首移除，或在在线歌单点「加入大歌单」添加。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
            Button(onClick = { onPlay(null) }, enabled = !state.bigPlaylistBusy) {
                Text(if (state.bigPlaylistBusy) "正在准备…" else "播放大歌单")
            }
            Spacer(Modifier.width(8.dp))
            Text(
                "按手机本机 → PC 主库 → 在线顺序解析",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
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
            contentPadding = PaddingValues(top = 10.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            itemsIndexed(detail.songs, key = { index, song -> "big:$index:${song.key}" }) { _, song ->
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
                                if (song.provider == "qq") "QQ 音乐" else "网易云音乐",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            if (song.alternates.isNotEmpty()) {
                                Text(
                                    "已合并另一平台备用源",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.primary,
                                )
                            }
                        }
                        TextButton(onClick = { onPlay(song.key) }, enabled = !state.bigPlaylistBusy) { Text("播放") }
                        TextButton(onClick = { onRemoveSong(song) }, enabled = !state.bigPlaylistBusy) { Text("移除") }
                    }
                }
            }
        }
    }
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
