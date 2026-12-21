package com.breezeshaw.musiclibrary

import androidx.activity.compose.BackHandler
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
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/**
 * Full player page opened from the mini player. It shows real Media3
 * progress, a seek slider, the actual queue and a sleep timer. Queue rows are
 * shown in their original order; shuffle controls future next/previous order.
 */
@Composable
internal fun NowPlayingScreen(
    state: LibraryUiState,
    onBack: () -> Unit,
    onTogglePlayback: () -> Unit,
    onPrevious: () -> Unit,
    onNext: () -> Unit,
    onSeek: (Long) -> Unit,
    onCyclePlaybackMode: () -> Unit,
    onSelectQueueItem: (Int) -> Unit,
    onSetSleepTimer: (SleepTimerOption) -> Unit,
) {
    val track = state.nowPlaying ?: return
    BackHandler(onBack = onBack)
    var showSleepDialog by remember { mutableStateOf(false) }
    var draggedFraction by remember(track.key) { mutableStateOf<Float?>(null) }
    val duration = state.playbackDurationMs.coerceAtLeast(0L)
    val position = state.playbackPositionMs.coerceIn(0L, if (duration > 0L) duration else Long.MAX_VALUE)
    val displayFraction = draggedFraction
        ?: if (duration > 0L) (position.toFloat() / duration).coerceIn(0f, 1f) else 0f
    val displayPosition = if (draggedFraction != null && duration > 0L) {
        (displayFraction * duration).toLong()
    } else {
        position
    }
    val sleepLabel = when {
        state.sleepTimerOption == SleepTimerOption.OFF -> "睡眠定时 · 关闭"
        state.sleepTimerOption == SleepTimerOption.END_OF_TRACK -> "睡眠定时 · 播完当前曲"
        state.sleepTimerRemainingMs != null -> "睡眠定时 · ${formatPlaybackTime(state.sleepTimerRemainingMs)}"
        else -> "睡眠定时 · ${state.sleepTimerOption.label}"
    }

    Surface(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .padding(horizontal = 18.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TextButton(onClick = onBack) { Text("← 返回") }
                Text(
                    "正在播放",
                    modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center,
                )
                Spacer(Modifier.width(64.dp))
            }
            Box(
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Surface(
                    modifier = Modifier.size(150.dp),
                    shape = RoundedCornerShape(32.dp),
                    color = MaterialTheme.colorScheme.primaryContainer,
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Text(
                            track.title.trim().take(1).ifEmpty { "♪" },
                            style = MaterialTheme.typography.displayLarge,
                            color = MaterialTheme.colorScheme.onPrimaryContainer,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                }
            }
            Spacer(Modifier.height(10.dp))
            Text(
                track.title,
                modifier = Modifier.fillMaxWidth(),
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                track.artist.ifBlank { "未知歌手" },
                modifier = Modifier.fillMaxWidth().padding(top = 2.dp),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                "播放来源：${playbackSourceLabel(track.key)}",
                modifier = Modifier.fillMaxWidth().padding(top = 2.dp),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.primary,
                textAlign = TextAlign.Center,
            )
            Slider(
                value = displayFraction,
                enabled = duration > 0L,
                onValueChange = { draggedFraction = it },
                onValueChangeFinished = {
                    draggedFraction?.let { fraction ->
                        if (duration > 0L) onSeek((fraction * duration).toLong())
                    }
                    draggedFraction = null
                },
                modifier = Modifier.fillMaxWidth().padding(top = 2.dp),
            )
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(formatPlaybackTime(displayPosition), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(if (duration > 0L) formatPlaybackTime(duration) else "--:--", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Row(
                modifier = Modifier.fillMaxWidth().padding(top = 2.dp),
                horizontalArrangement = Arrangement.SpaceEvenly,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TextButton(onClick = onPrevious) { Text("上一首") }
                FilledTonalButton(onClick = onTogglePlayback) { Text(if (state.isPlaying) "暂停" else "播放") }
                TextButton(onClick = onNext) { Text("下一首") }
            }
            Row(
                modifier = Modifier.fillMaxWidth().padding(top = 2.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Surface(
                    onClick = onCyclePlaybackMode,
                    shape = RoundedCornerShape(50),
                    color = MaterialTheme.colorScheme.secondaryContainer,
                    modifier = Modifier.weight(1f),
                ) {
                    Text(
                        "模式 · ${state.playbackMode.label}",
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSecondaryContainer,
                        textAlign = TextAlign.Center,
                    )
                }
                Surface(
                    onClick = { showSleepDialog = true },
                    shape = RoundedCornerShape(50),
                    color = MaterialTheme.colorScheme.secondaryContainer,
                    modifier = Modifier.weight(1f),
                ) {
                    Text(
                        sleepLabel,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSecondaryContainer,
                        textAlign = TextAlign.Center,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            Text(
                "播放队列 · ${state.playbackQueue.size} 首" + if (state.playbackMode == PlaybackMode.SHUFFLE) " · 随机顺序由系统生成，列表按原顺序展示" else "",
                modifier = Modifier.padding(top = 10.dp),
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
            )
            if (state.playbackQueue.isEmpty()) {
                Text(
                    "当前队列暂时没有歌曲信息。",
                    modifier = Modifier.padding(top = 12.dp),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxWidth().weight(1f),
                    contentPadding = PaddingValues(top = 6.dp, bottom = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    itemsIndexed(
                        state.playbackQueue,
                        key = { index, item -> "$index:${item.key}" },
                    ) { index, item ->
                        val selected = index == state.playbackQueueIndex
                        Surface(
                            onClick = { onSelectQueueItem(index) },
                            shape = RoundedCornerShape(12.dp),
                            color = if (selected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.3f),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    "%02d".format(index + 1),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                Spacer(Modifier.width(10.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(
                                        item.title,
                                        style = MaterialTheme.typography.bodyMedium,
                                        fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Text(
                                        item.artist.ifBlank { "未知歌手" },
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                                Text(
                                    if (selected) "正在播" else playbackSourceLabel(item.key),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    if (showSleepDialog) {
        AlertDialog(
            onDismissRequest = { showSleepDialog = false },
            title = { Text("睡眠定时") },
            text = {
                Column {
                    SleepTimerOption.entries.forEach { option ->
                        TextButton(
                            onClick = {
                                showSleepDialog = false
                                onSetSleepTimer(option)
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text((if (state.sleepTimerOption == option) "✓ " else "") + option.label)
                        }
                    }
                    Text(
                        "定时到点或播完当前曲后会暂停播放；之后可正常点击播放继续。",
                        modifier = Modifier.padding(top = 6.dp, start = 8.dp, end = 8.dp),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            },
            confirmButton = {},
            dismissButton = { TextButton(onClick = { showSleepDialog = false }) { Text("取消") } },
        )
    }
}

internal fun playbackSourceLabel(key: String): String = when {
    key.startsWith("offline:") -> "离线文件"
    key.startsWith("local:") -> "手机本机"
    key.startsWith("pc:") -> "PC 主库"
    key.startsWith("netease:") -> "网易云在线"
    key.startsWith("qq:") -> "QQ 音乐在线"
    else -> "播放队列"
}

private fun formatPlaybackTime(milliseconds: Long): String {
    val total = (milliseconds.coerceAtLeast(0L) / 1000L)
    val hours = total / 3600L
    val minutes = (total % 3600L) / 60L
    val seconds = total % 60L
    return if (hours > 0L) "%d:%02d:%02d".format(hours, minutes, seconds) else "%d:%02d".format(minutes, seconds)
}
