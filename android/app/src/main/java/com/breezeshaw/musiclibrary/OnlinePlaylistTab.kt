package com.breezeshaw.musiclibrary

import android.content.Intent
import android.net.Uri
import android.widget.Toast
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.breezeshaw.musiclibrary.data.OnlinePlaylistDetail
import com.breezeshaw.musiclibrary.data.OnlinePlaylistSummary
import com.breezeshaw.musiclibrary.data.OnlineSong
import com.breezeshaw.musiclibrary.data.BigPlaylistSummary
import com.breezeshaw.musiclibrary.data.PcTrack

private fun providerLabel(provider: String): String = when (provider) {
    "qq" -> "QQ 音乐"
    "netease" -> "网易云音乐"
    else -> provider
}

private fun normalized(value: String): String = value.lowercase().filter { it.isLetterOrDigit() }

private fun mediaKey(value: String): String = normalized(value)

/** Match a remote catalogue entry to a playable file in the local PC library. */
internal fun matchPcTrack(song: OnlineSong, tracks: List<PcTrack>): PcTrack? {
    val title = mediaKey(song.title)
    if (title.isEmpty()) return null
    val artists = song.artist.split('/', '、', ';', '&').map(::normalized).filter { it.length > 1 }
    return tracks.firstOrNull { track ->
        if (mediaKey(track.title) != title) return@firstOrNull false
        val localArtist = normalized(track.artist)
        localArtist.isNotEmpty() && (localArtist in artists || artists.any { it.contains(localArtist, true) || localArtist.contains(it, true) })
    }
}

@Composable
internal fun OnlinePlaylistTab(
    state: LibraryUiState,
    onRefresh: () -> Unit,
    onOpenPlaylist: (OnlinePlaylistSummary) -> Unit,
    onClosePlaylist: () -> Unit,
    onImport: () -> Unit,
    onPlayPc: (PcTrack) -> Unit,
    onPlayNetease: (OnlineSong) -> Unit,
    onPlayQq: (OnlineSong) -> Unit,
    onStartNeteaseLogin: () -> Unit,
    onCancelNeteaseLogin: () -> Unit,
    onOpenNeteaseLogin: () -> Unit,
    onOpenQqLogin: () -> Unit,
    onAddToBigPlaylist: (String, OnlineSong) -> Unit,
    onPlayMixedQueuePoc: () -> Unit,
) {
    val detail = state.onlineDetail
    if (detail != null) {
        OnlinePlaylistDetailView(
            detail, state.pcTracks, state.onlineError, state.onlineImporting, state.onlineImportMessage,
            onClosePlaylist, onImport, onPlayPc, onPlayNetease, onPlayQq,
            state.bigPlaylists, state.bigPlaylistMessage, state.bigPlaylistError, onAddToBigPlaylist,
        )
        return
    }
    val context = LocalContext.current
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text("在线账号歌单", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Text(
                    "歌单目录仍由 PC 的 DSH 账号读取；手机登录只把本机取流会话加密保存。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            TextButton(onClick = onRefresh, enabled = state.pcConfigured && !state.onlinePlaylistsLoading) {
                Text(if (state.onlinePlaylistsLoading) "读取中…" else "刷新")
            }
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            if (state.neteaseLoggedIn) {
                Text("网易云已登录", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
            } else {
                TextButton(onClick = onOpenNeteaseLogin) { Text("网易云登录") }
            }
            if (state.qqLoggedIn) {
                Text("QQ 音乐已登录", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
            } else {
                TextButton(onClick = onOpenQqLogin) { Text("QQ 音乐登录") }
            }
        }
        NeteaseLoginPanel(state, onCancel = onCancelNeteaseLogin)
        if (!state.neteaseLoggedIn && state.neteaseLoginQrUrl == null) {
            TextButton(onClick = onStartNeteaseLogin) { Text("用另一台设备扫码登录") }
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onPlayMixedQueuePoc) { Text("跨平台队列试验：QQ → 网易云") }
            Text("（使用已确认可播的两首免费流）", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (!state.pcConfigured) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text("请先到“PC 主库”页连接 PC 主库和在线助手。", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            return
        }
        state.onlineError?.let { OnlineErrorSurface(it) }
        when {
            state.onlinePlaylistsLoading && state.onlinePlaylists.isEmpty() -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    CircularProgressIndicator()
                    Spacer(Modifier.height(10.dp))
                    Text("正在读取 QQ 音乐 / 网易云歌单…", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            state.onlinePlaylistsLoaded && state.onlinePlaylists.isEmpty() && state.onlineError == null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text("两个在线账号都没有可读取的歌单。", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            else -> LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(top = 12.dp, bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(state.onlinePlaylists, key = { "${it.provider}:${it.id}" }) { playlist ->
                    Surface(
                        onClick = { onOpenPlaylist(playlist) },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(18.dp),
                        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f),
                    ) {
                        Column(Modifier.padding(14.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Surface(
                                    shape = RoundedCornerShape(8.dp),
                                    color = if (playlist.provider == "qq") MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.tertiaryContainer,
                                ) {
                                    Text(
                                        providerLabel(playlist.provider),
                                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
                                        style = MaterialTheme.typography.labelSmall,
                                    )
                                }
                                Spacer(Modifier.width(8.dp))
                                Text("${playlist.trackCount} 首", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                if (playlist.isLike) {
                                    Spacer(Modifier.width(8.dp))
                                    Text("我喜欢", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
                                }
                            }
                            Spacer(Modifier.height(6.dp))
                            Text(playlist.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                            if (playlist.creator.isNotBlank()) {
                                Text(playlist.creator, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun OnlineErrorSurface(message: String) {
    Surface(
        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.errorContainer,
    ) {
        Text(message, modifier = Modifier.padding(12.dp), color = MaterialTheme.colorScheme.onErrorContainer, style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun OnlinePlaylistDetailView(
    detail: OnlinePlaylistDetail,
    pcTracks: List<PcTrack>,
    error: String?,
    importing: Boolean,
    importMessage: String?,
    onBack: () -> Unit,
    onImport: () -> Unit,
    onPlayPc: (PcTrack) -> Unit,
    onPlayNetease: (OnlineSong) -> Unit,
    onPlayQq: (OnlineSong) -> Unit,
    bigPlaylists: List<BigPlaylistSummary>,
    bigPlaylistMessage: String?,
    bigPlaylistError: String?,
    onAddToBigPlaylist: (String, OnlineSong) -> Unit,
) {
    val context = LocalContext.current
    val matches = remember(detail.songs, pcTracks) { detail.songs.map { matchPcTrack(it, pcTracks) } }
    var addTargetSong by remember { mutableStateOf<OnlineSong?>(null) }
    addTargetSong?.let { song ->
        AlertDialog(
            onDismissRequest = { addTargetSong = null },
            title = { Text("加入大歌单") },
            text = {
                Column(Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState())) {
                    Text(song.title, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    if (bigPlaylists.isEmpty()) {
                        Text(
                            "还没有大歌单。请先在 PC 端创建，然后回来刷新在线歌单页。",
                            modifier = Modifier.padding(top = 10.dp),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    } else {
                        bigPlaylists.forEach { playlist ->
                            TextButton(
                                onClick = {
                                    onAddToBigPlaylist(playlist.id, song)
                                    addTargetSong = null
                                },
                                modifier = Modifier.fillMaxWidth(),
                            ) { Text("${playlist.name}（${playlist.songCount} 首）") }
                        }
                    }
                }
            },
            confirmButton = {},
            dismissButton = { TextButton(onClick = { addTargetSong = null }) { Text("取消") } },
        )
    }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TextButton(onClick = onBack) { Text("← 返回") }
            Column(Modifier.weight(1f)) {
                Text(detail.name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    "${providerLabel(detail.provider)} · ${detail.songs.size} 首" + if (detail.truncated) "（已截断）" else "",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        Text(
            "“主库播放”可直接播放已收录到 PC 的版本；网易云/QQ 歌曲可试用“手机直连”（试验），无完整播放权限的歌曲会提示失败，仍可打开原页面。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(vertical = 6.dp),
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
            Button(onClick = onImport, enabled = !importing) {
                Text(if (importing) "正在匹配并创建…" else "导入为 PC 本地歌单")
            }
            Spacer(Modifier.width(8.dp))
            Text(
                "只收录主库已有的匹配歌曲，不下载缺失曲目。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        importMessage?.let { message ->
            Surface(
                modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
                shape = RoundedCornerShape(14.dp),
                color = MaterialTheme.colorScheme.secondaryContainer,
            ) {
                Text(message, modifier = Modifier.padding(10.dp), color = MaterialTheme.colorScheme.onSecondaryContainer, style = MaterialTheme.typography.bodySmall)
            }
        }
        error?.let { OnlineErrorSurface(it) }
        bigPlaylistError?.let { OnlineErrorSurface(it) }
        bigPlaylistMessage?.let { message ->
            Surface(
                modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
                shape = RoundedCornerShape(14.dp),
                color = MaterialTheme.colorScheme.secondaryContainer,
            ) {
                Text(message, modifier = Modifier.padding(10.dp), color = MaterialTheme.colorScheme.onSecondaryContainer, style = MaterialTheme.typography.bodySmall)
            }
        }
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            itemsIndexed(detail.songs, key = { index, song -> "${song.provider}:${song.id}:$index" }) { index, song ->
                val local = matches.getOrNull(index)
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
                ) {
                    Row(Modifier.padding(start = 12.dp, top = 8.dp, bottom = 8.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(song.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(
                                song.artist + if (song.album.isNotBlank()) " · ${song.album}" else "",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(formatOnlineDuration(song.durationMs), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        if (local != null) {
                            TextButton(onClick = { onPlayPc(local) }) { Text("主库播放") }
                        } else if (song.provider == "netease") {
                            TextButton(onClick = { onPlayNetease(song) }) { Text("手机直连（试验）") }
                        } else if (song.provider == "qq") {
                            TextButton(onClick = { onPlayQq(song) }) { Text("手机直连（试验）") }
                        } else {
                            TextButton(
                                onClick = {
                                    if (song.externalUrl.isNotBlank()) {
                                        try {
                                            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(song.externalUrl)))
                                        } catch (error: Exception) {
                                            Toast.makeText(context, "无法打开原平台页面", Toast.LENGTH_SHORT).show()
                                        }
                                    }
                                },
                                enabled = song.externalUrl.isNotBlank(),
                            ) { Text("原页面") }
                        }
                        TextButton(onClick = { addTargetSong = song }) { Text("加入大歌单") }
                    }
                }
            }
        }
    }
}

private fun formatOnlineDuration(durationMs: Long): String {
    val total = (durationMs / 1000).coerceAtLeast(0)
    return "%d:%02d".format(total / 60, total % 60)
}
