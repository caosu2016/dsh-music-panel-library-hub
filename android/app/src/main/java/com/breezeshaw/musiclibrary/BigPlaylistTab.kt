package com.breezeshaw.musiclibrary

import android.net.ConnectivityManager
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.breezeshaw.musiclibrary.data.AudioBinding
import com.breezeshaw.musiclibrary.data.AudioBindingSource
import com.breezeshaw.musiclibrary.data.BigPlaylistOfflineStore
import com.breezeshaw.musiclibrary.data.BigPlaylistSong
import com.breezeshaw.musiclibrary.data.BigPlaylistSummary
import com.breezeshaw.musiclibrary.data.OfflineBigPlaylist
import com.breezeshaw.musiclibrary.data.PcTrack
import com.breezeshaw.musiclibrary.data.Track

@Composable
internal fun BigPlaylistTab(
    state: LibraryUiState,
    onRefresh: () -> Unit,
    onOpen: (String) -> Unit,
    onClose: () -> Unit,
    onRemoveSong: (BigPlaylistSong) -> Unit,
    onPlay: (String?) -> Unit,
    onDownload: (Boolean) -> Unit,
    onDownloadSong: (BigPlaylistSong, Boolean) -> Unit,
    onSavePlaylistOnly: () -> Unit,
    onCancelDownload: () -> Unit,
    onRescan: () -> Unit,
    onDeleteOffline: () -> Unit,
    onBindSong: (BigPlaylistSong, AudioBinding?) -> Unit,
) {
    val detail = state.bigPlaylistDetail
    if (detail != null) {
        BigPlaylistDetailView(
            state = state,
            onClose = onClose,
            onRemoveSong = onRemoveSong,
            onPlay = onPlay,
            onDownload = onDownload,
            onDownloadSong = onDownloadSong,
            onSavePlaylistOnly = onSavePlaylistOnly,
            onCancelDownload = onCancelDownload,
            onRescan = onRescan,
            onDeleteOffline = onDeleteOffline,
            onBindSong = onBindSong,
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
        val totalDownloadedBytes = state.offlineBigPlaylists
            .flatMap { it.audio.values }
            .filter { it.origin == BigPlaylistOfflineStore.ORIGIN_NETEASE ||
                it.origin == BigPlaylistOfflineStore.ORIGIN_QQ }
            .sumOf { it.bytes }
        if (totalDownloadedBytes > 0L) {
            Text(
                "已下载离线音频约 ${formatOfflineBytes(totalDownloadedBytes)}；进入歌单可删除离线文件释放空间。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 4.dp),
            )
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
        val phoneMatches = saved.audio.values.count { it.origin == BigPlaylistOfflineStore.ORIGIN_PHONE }
        when {
            sameVersion && saved.isComplete -> "已离线保存 · ${playlist.songCount} 首 · 本机匹配 $phoneMatches 首"
            sameVersion && saved.offlineSongCount == 0 -> "歌单已保存 · 本机匹配 $phoneMatches 首 · 音频稍后下载"
            sameVersion -> "歌单已保存 · 本机匹配 $phoneMatches 首 · 离线音频 ${saved.offlineSongCount}/${playlist.songCount} 首"
            else -> "有更新 · 旧离线包 ${saved.audio.size} 首"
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
                        if (it.waitingForNetwork) "等待 Wi‑Fi 后开始离线下载" else "正在离线下载 ${it.processed}/${it.total} 首",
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
    onDownload: (Boolean) -> Unit,
    onDownloadSong: (BigPlaylistSong, Boolean) -> Unit,
    onSavePlaylistOnly: () -> Unit,
    onCancelDownload: () -> Unit,
    onRescan: () -> Unit,
    onDeleteOffline: () -> Unit,
    onBindSong: (BigPlaylistSong, AudioBinding?) -> Unit,
) {
    val detail = state.bigPlaylistDetail ?: return
    val context = LocalContext.current
    val offline = state.offlineBigPlaylists.firstOrNull { it.playlist.id == detail.id }
    val progress = state.bigPlaylistDownloadProgress?.takeIf { it.playlistId == detail.id }
    val otherDownload = state.bigPlaylistDownloadProgress?.takeIf { it.playlistId != detail.id }
    val offlineAvailable = detail.songs.count { song -> offline?.audio?.containsKey(song.key) == true }
    val phoneMatched = detail.songs.count { song ->
        offline?.audio?.get(song.key)?.origin == BigPlaylistOfflineStore.ORIGIN_PHONE
    }
    val missing = detail.songs.size - offlineAvailable
    val snapshotOutdated = offline != null && offline.playlist != detail
    val controlsEnabled = !state.bigPlaylistBusy && state.bigPlaylistDownloadProgress == null
    val downloadEnabled = controlsEnabled && detail.songs.isNotEmpty() && (offline == null || missing > 0 || snapshotOutdated)
    val downloadLabel = when {
        progress != null -> "下载中…"
        offline == null -> "下载整张歌单"
        missing > 0 -> if (offline.audio.isEmpty()) "下载缺失歌曲" else "继续离线下载"
        snapshotOutdated -> "更新离线歌单"
        else -> "已离线保存"
    }
    val failedTitles = if (offline != null && missing > 0) {
        detail.songs.filter { it.key in offline.failures }.take(3).map { "《${it.title}》" }
    } else {
        emptyList()
    }
    var query by rememberSaveable(detail.id) { mutableStateOf("") }
    var filter by rememberSaveable(detail.id) { mutableIntStateOf(0) }
    var confirmDelete by remember(detail.id) { mutableStateOf(false) }
    var askAboutMetered by remember(detail.id) { mutableStateOf(false) }
    var meteredSong by remember(detail.id) { mutableStateOf<BigPlaylistSong?>(null) }
    var bindingTarget by remember(detail.id) { mutableStateOf<BigPlaylistSong?>(null) }

    val filteredSongs = remember(detail.songs, offline, query, filter) {
        val needle = query.trim()
        detail.songs.filterIndexed { _, song ->
            val songOffline = offline?.audio?.containsKey(song.key) == true
            val passesFilter = when (filter) {
                1 -> !songOffline
                2 -> songOffline
                else -> true
            }
            val passesQuery = needle.isEmpty() ||
                song.title.contains(needle, ignoreCase = true) ||
                song.artist.contains(needle, ignoreCase = true) ||
                song.album.contains(needle, ignoreCase = true)
            passesFilter && passesQuery
        }
    }

    fun isMeteredNetwork(): Boolean {
        val connectivity = context.getSystemService(ConnectivityManager::class.java)
        return try {
            connectivity?.isActiveNetworkMetered ?: false
        } catch (_: Exception) {
            false
        }
    }

    fun requestDownload() {
        if (isMeteredNetwork()) {
            meteredSong = null
            askAboutMetered = true
        } else {
            onDownload(false)
        }
    }

    fun requestSongDownload(song: BigPlaylistSong) {
        if (isMeteredNetwork()) {
            meteredSong = song
            askAboutMetered = true
        } else {
            onDownloadSong(song, false)
        }
    }

    if (confirmDelete && offline != null) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text("删除离线文件？") },
            text = { Text("将从手机删除“${detail.name}”的离线目录和已下载音频。PC 端歌单和手机本机原有音乐不会删除。") },
            confirmButton = {
                TextButton(onClick = {
                    confirmDelete = false
                    onDeleteOffline()
                }) { Text("删除离线文件") }
            },
            dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text("取消") } },
        )
    }
    if (askAboutMetered) {
        val pendingMeteredSong = meteredSong
        AlertDialog(
            onDismissRequest = {
                askAboutMetered = false
                meteredSong = null
            },
            title = { Text("当前正在使用移动网络") },
            text = {
                Text(
                    if (pendingMeteredSong == null) {
                        "整张歌单可能占用较多流量。选择“仅 Wi‑Fi 下载”后任务会排队，连接 Wi‑Fi 时自动开始；也可以只在本次使用移动网络。"
                    } else {
                        "《${pendingMeteredSong.title}》将通过移动网络下载。选择“仅 Wi‑Fi 下载”后任务会排队，连接 Wi‑Fi 时自动开始；也可以只在本次使用移动网络。"
                    },
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    askAboutMetered = false
                    meteredSong = null
                    if (pendingMeteredSong == null) onDownload(false) else onDownloadSong(pendingMeteredSong, false)
                }) { Text("仅 Wi‑Fi 下载") }
            },
            dismissButton = {
                TextButton(onClick = {
                    askAboutMetered = false
                    meteredSong = null
                    if (pendingMeteredSong == null) onDownload(true) else onDownloadSong(pendingMeteredSong, true)
                }) { Text("本次用流量") }
            },
        )
    }
    bindingTarget?.let { song ->
        ManualBindingDialog(
            song = song,
            current = state.bigPlaylistBindings[song.key],
            localTracks = state.tracks,
            pcTracks = state.pcTracks,
            onDismiss = { bindingTarget = null },
            onSelect = { binding ->
                bindingTarget = null
                onBindSong(song, binding)
            },
        )
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        item(key = "big-header-${detail.id}") {
            Column {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TextButton(onClick = onClose) { Text("← 返回") }
                    Column(Modifier.weight(1f)) {
                        Text(detail.name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(
                            "${detail.songs.size} 首 · " + when {
                                offline == null -> "未保存到手机"
                                snapshotOutdated -> "有更新 · 本机匹配 $phoneMatched 首 · 离线音频 $offlineAvailable/${detail.songs.size} 首"
                                else -> "歌单已存 · 本机匹配 $phoneMatched 首 · 离线音频 $offlineAvailable/${detail.songs.size} 首"
                            },
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                Text(
                    "可先“只存歌单”快速保存目录（不下载歌曲）；需要离线听时再逐首下载。离线保存只收录能取得完整音频的歌曲，离开 PC 和 Wi‑Fi 后可播放已保存的文件。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(6.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Button(onClick = { onPlay(null) }, enabled = controlsEnabled) {
                        Text(if (state.bigPlaylistBusy) "正在准备…" else "播放大歌单")
                    }
                    Spacer(Modifier.width(8.dp))
                    OutlinedButton(
                        onClick = { requestDownload() },
                        enabled = downloadEnabled,
                    ) { Text(downloadLabel) }
                }
                Row(
                    modifier = Modifier.padding(top = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    FilledTonalButton(
                        onClick = onSavePlaylistOnly,
                        enabled = controlsEnabled && detail.songs.isNotEmpty(),
                    ) { Text("只存歌单（不下载歌曲）") }
                    Spacer(Modifier.width(8.dp))
                    Text(
                        "秒存目录，之后逐首下载",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                if (progress != null) {
                    LinearProgressIndicator(
                        progress = { if (progress.total > 0) progress.processed.toFloat() / progress.total else 0f },
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f).padding(end = 8.dp)) {
                            Text(
                                if (progress.waitingForNetwork) {
                                    "已加入下载队列，等待 Wi‑Fi 后开始…"
                                } else if (progress.currentTitle.isBlank()) {
                                    "正在准备离线下载…"
                                } else {
                                    "正在处理 ${progress.processed}/${progress.total}：${progress.currentTitle}"
                                },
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
                        TextButton(onClick = onCancelDownload) { Text(if (progress.waitingForNetwork) "取消排队" else "暂停下载") }
                    }
                    if (progress.waitingForNetwork) {
                        Text(
                            "连上非计费 Wi‑Fi 后会自动继续；现在取消不会丢失已保存的歌曲。",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                } else {
                    Spacer(Modifier.height(4.dp))
                    val offlineText = when {
                        offline == null -> "尚未保存到手机。点“只存歌单（不下载歌曲）”可立刻保存目录，并自动匹配本机曲库（纯本地、不联网）；点“下载整张歌单”则同时下载音频。"
                        snapshotOutdated && missing == 0 -> "歌单内容有更新，已保存音频仍可播放；点“更新离线歌单”同步目录与顺序。"
                        missing == 0 -> "离线保存完整：$offlineAvailable/${detail.songs.size} 首（本机匹配 $phoneMatched 首），可离开 PC 和 Wi‑Fi 播放。"
                        offlineAvailable > 0 -> "离线音频 $offlineAvailable/${detail.songs.size} 首（本机匹配 $phoneMatched 首）；还有 $missing 首未离线，可逐首点「下载」或点“继续离线下载”批量补齐。"
                        else -> "歌单目录已保存；本机曲库匹配 0 首，尚未下载歌曲。可在每首歌右边点「下载」逐首保存，或点“下载缺失歌曲”批量补齐。"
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
                        Text(
                            "“${it.playlistName}”正在离线下载（${if (it.waitingForNetwork) "等待 Wi‑Fi" else "${it.processed}/${it.total}"}），完成或暂停后可操作当前歌单。",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.primary,
                        )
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
            }
        }

        if (detail.songs.isEmpty()) {
            item {
                Box(Modifier.fillMaxWidth().padding(top = 24.dp), contentAlignment = Alignment.Center) {
                    Text("这个大歌单还是空的。请到在线歌单中逐首加入。", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        } else {
            item(key = "big-search-${detail.id}") {
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    shape = RoundedCornerShape(16.dp),
                    placeholder = { Text("搜索歌名、歌手或专辑") },
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                )
            }
            item(key = "big-filters-${detail.id}") {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    BigPlaylistFilterChip("全部 ${detail.songs.size}", filter == 0) { filter = 0 }
                    BigPlaylistFilterChip("未离线 $missing", filter == 1) { filter = 1 }
                    BigPlaylistFilterChip("已离线 $offlineAvailable", filter == 2) { filter = 2 }
                }
            }
            item(key = "big-list-count-${detail.id}") {
                Text(
                    "显示 ${filteredSongs.size}/${detail.songs.size} 首",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (filteredSongs.isEmpty()) {
                item(key = "big-no-results-${detail.id}") {
                    Box(Modifier.fillMaxWidth().padding(top = 18.dp), contentAlignment = Alignment.Center) {
                        Text("没有符合条件的歌曲", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            } else {
                itemsIndexed(
                    filteredSongs,
                    key = { _, song -> "song:${song.key}" },
                ) { _, song ->
                    BigPlaylistSongRow(
                        song = song,
                        offline = offline,
                        binding = state.bigPlaylistBindings[song.key],
                        localTracks = state.tracks,
                        pcTracks = state.pcTracks,
                        controlsEnabled = controlsEnabled,
                        onPlay = { onPlay(song.key) },
                        onDownload = { requestSongDownload(song) },
                        onRemove = { onRemoveSong(song) },
                        onBind = { bindingTarget = song },
                    )
                }
            }
        }
    }
}

@Composable
private fun BigPlaylistFilterChip(label: String, selected: Boolean, onClick: () -> Unit) {
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(50),
        color = if (selected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f),
    ) {
        Text(
            label,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            style = MaterialTheme.typography.labelMedium,
            color = if (selected) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun BigPlaylistSongRow(
    song: BigPlaylistSong,
    offline: OfflineBigPlaylist?,
    binding: AudioBinding?,
    localTracks: List<Track>,
    pcTracks: List<PcTrack>,
    controlsEnabled: Boolean,
    onPlay: () -> Unit,
    onDownload: () -> Unit,
    onRemove: () -> Unit,
    onBind: () -> Unit,
) {
    val songOffline = offline?.audio?.containsKey(song.key) == true
    val failure = offline?.failures?.get(song.key)
    val bindingLabel = binding?.let { bindingDisplayName(it, localTracks, pcTracks) }
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
    ) {
        Column(Modifier.padding(start = 12.dp, top = 8.dp, bottom = 8.dp, end = 4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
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
                TextButton(onClick = onPlay, enabled = controlsEnabled) { Text("播放") }
                TextButton(onClick = onRemove, enabled = controlsEnabled) { Text("移除") }
            }
            if (!songOffline && offline != null) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        when {
                            binding != null -> "已手动绑定“${bindingLabel ?: "不可用来源"}”，继续离线下载时会用它。"
                            failure != null -> "未离线：$failure"
                            else -> "未离线：没有可用的完整音频。"
                        },
                        modifier = Modifier.weight(1f),
                        style = MaterialTheme.typography.labelSmall,
                        color = if (failure != null && binding == null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    TextButton(onClick = onDownload, enabled = controlsEnabled) { Text(if (failure != null) "重试" else "下载") }
                    TextButton(onClick = onBind, enabled = controlsEnabled) { Text(if (binding == null) "手动绑定" else "换绑/解除") }
                }
            } else if (binding != null) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "已手动绑定：${bindingLabel ?: "来源不可用"}",
                        modifier = Modifier.weight(1f),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.primary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    TextButton(onClick = onBind, enabled = controlsEnabled) { Text("换绑/解除") }
                }
            }
        }
    }
}

private fun bindingDisplayName(
    binding: AudioBinding,
    localTracks: List<Track>,
    pcTracks: List<PcTrack>,
): String? = when (binding.source) {
    AudioBindingSource.PHONE -> localTracks.firstOrNull { it.mediaId.toString() == binding.mediaId }
        ?.let { "手机本机《${it.title}》" }
    AudioBindingSource.PC -> pcTracks.firstOrNull { it.id == binding.mediaId }
        ?.let { "PC 主库《${it.title}》" }
}

@Composable
private fun ManualBindingDialog(
    song: BigPlaylistSong,
    current: AudioBinding?,
    localTracks: List<Track>,
    pcTracks: List<PcTrack>,
    onDismiss: () -> Unit,
    onSelect: (AudioBinding?) -> Unit,
) {
    var query by remember(song.key) { mutableStateOf(song.title) }
    val localMatches = remember(query, localTracks) {
        localTracks.filter { matchesBindingQuery(query, it.title, it.artist, it.album) }.take(30)
    }
    val pcMatches = remember(query, pcTracks) {
        pcTracks.filter { matchesBindingQuery(query, it.title, it.artist, it.album) }.take(30)
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("手动绑定音频") },
        text = {
            Column(Modifier.heightIn(max = 440.dp).verticalScroll(rememberScrollState())) {
                Text(
                    "为《${song.title}》选择实际对应的音频。手动绑定会覆盖自动匹配。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                    singleLine = true,
                    label = { Text("搜索本机或 PC 曲库") },
                )
                if (current != null) {
                    Text(
                        "当前绑定：${bindingDisplayName(current, localTracks, pcTracks) ?: "来源已不可用"}",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                    TextButton(onClick = { onSelect(null) }) { Text("解除绑定，恢复自动匹配") }
                }
                Text("手机本机（${localMatches.size}）", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(top = 8.dp))
                if (localMatches.isEmpty()) {
                    Text("没有匹配的本机音频。可以清空搜索查看全部本机歌曲。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                localMatches.forEach { track ->
                    BindingCandidate(
                        title = track.title,
                        detail = "${track.artist} · ${track.album}",
                        onClick = { onSelect(AudioBinding(AudioBindingSource.PHONE, track.mediaId.toString())) },
                    )
                }
                Text("PC 主库（${pcMatches.size}）", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(top = 10.dp))
                if (pcMatches.isEmpty()) {
                    Text("没有匹配的 PC 曲库歌曲。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                pcMatches.forEach { track ->
                    BindingCandidate(
                        title = track.title,
                        detail = "${track.artist} · ${track.album}",
                        onClick = { onSelect(AudioBinding(AudioBindingSource.PC, track.id)) },
                    )
                }
                if (localMatches.size == 30 || pcMatches.size == 30) {
                    Text("每个来源最多显示 30 个结果，可用搜索缩小范围。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } },
    )
}

@Composable
private fun BindingCandidate(title: String, detail: String, onClick: () -> Unit) {
    TextButton(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth(),
        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
    ) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.Start) {
            Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                detail,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

private fun matchesBindingQuery(query: String, title: String, artist: String, album: String): Boolean {
    val needle = query.trim()
    if (needle.isEmpty()) return true
    return title.contains(needle, ignoreCase = true) ||
        artist.contains(needle, ignoreCase = true) ||
        album.contains(needle, ignoreCase = true)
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
