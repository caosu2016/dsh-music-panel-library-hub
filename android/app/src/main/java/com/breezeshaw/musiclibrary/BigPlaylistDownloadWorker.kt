package com.breezeshaw.musiclibrary

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.breezeshaw.musiclibrary.data.AudioBinding
import com.breezeshaw.musiclibrary.data.AudioBindingSource
import com.breezeshaw.musiclibrary.data.BigPlaylistBindingStore
import com.breezeshaw.musiclibrary.data.BigPlaylistDownloadJobStore
import com.breezeshaw.musiclibrary.data.BigPlaylistOfflineStore
import com.breezeshaw.musiclibrary.data.BigPlaylistSong
import com.breezeshaw.musiclibrary.data.LibraryDatabase
import com.breezeshaw.musiclibrary.data.LibraryRepository
import com.breezeshaw.musiclibrary.data.NeteaseClient
import com.breezeshaw.musiclibrary.data.OfflineAudio
import com.breezeshaw.musiclibrary.data.OfflineBigPlaylist
import com.breezeshaw.musiclibrary.data.PcServerConfig
import com.breezeshaw.musiclibrary.data.PcSync
import com.breezeshaw.musiclibrary.data.PcTrack
import com.breezeshaw.musiclibrary.data.PcPreferences
import com.breezeshaw.musiclibrary.data.QqMusicClient
import com.breezeshaw.musiclibrary.data.QqSessionStore
import com.breezeshaw.musiclibrary.data.Track
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Long-running WorkManager job for offline copies of big playlists. It runs
 * under a foreground notification, survives leaving the UI, and is retried by
 * WorkManager if Android stops the process. Every completed song is written
 * into [BigPlaylistOfflineStore] before the next progress update.
 */
class BigPlaylistDownloadWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {
    private sealed interface ResolvedOfflineAudio {
        data class Found(val audio: OfflineAudio) : ResolvedOfflineAudio
        data class Missing(val reason: String) : ResolvedOfflineAudio
    }

    override suspend fun doWork(): Result {
        val context = applicationContext
        val job = BigPlaylistDownloadJobStore.read(context)
            ?: return Result.failure(workDataOf(KEY_RESULT_MESSAGE to "没有找到下载任务，请返回大歌单页重新点击下载。"))
        if (job.workId != id.toString()) {
            return Result.failure(workDataOf(KEY_RESULT_MESSAGE to "下载任务已被新的任务替代。"))
        }
        val playlist = job.playlist
        if (playlist.songs.isEmpty()) {
            return Result.success(workDataOf(KEY_RESULT_MESSAGE to "歌单是空的，没有需要保存的音频。"))
        }
        val targetSongs = job.targetSongKeys
            ?.takeIf { it.isNotEmpty() }
            ?.let { keys -> playlist.songs.filter { it.key in keys } }
            ?: playlist.songs
        if (targetSongs.isEmpty()) {
            return Result.failure(workDataOf(KEY_RESULT_MESSAGE to "选中的歌曲已不在歌单里，请重新打开大歌单后再试。"))
        }
        if (context.filesDir.usableSpace < MIN_FREE_BYTES) {
            return Result.failure(workDataOf(KEY_RESULT_MESSAGE to "手机剩余空间不足 200 MB，请清理后重试。"))
        }
        if (job.allowMetered && !hasUsableNetwork(context)) {
            return Result.failure(workDataOf(KEY_RESULT_MESSAGE to "当前没有可用网络，已保存的歌曲会保留；恢复网络后点“继续离线下载”。"))
        }

        val config = PcPreferences.read(context)
        val localTracks = LibraryRepository(context).cachedTracks()
        val pcTracks = LibraryDatabase(context).readRemoteTracks().toMutableList()
        val bindings = BigPlaylistBindingStore.readForPlaylist(context, playlist.id)
        val existing = BigPlaylistOfflineStore.list(context).firstOrNull { it.playlist.id == playlist.id }
        val audio = LinkedHashMap<String, OfflineAudio>()
        val failures = LinkedHashMap<String, String>()
        existing?.audio?.forEach { (key, saved) ->
            if (playlist.songs.any { it.key == key } && BigPlaylistOfflineStore.isUriUsable(context, saved.uri)) {
                audio[key] = saved
            }
        }
        existing?.failures?.forEach { (key, reason) ->
            if (playlist.songs.any { it.key == key } && !audio.containsKey(key)) failures[key] = reason
        }
        for (song in targetSongs) failures.remove(song.key)
        val targetKeys = targetSongs.mapTo(HashSet()) { it.key }

        suspend fun publish(processed: Int, currentTitle: String = "") {
            val targetAudio = audio.filterKeys { it in targetKeys }
            val progress = downloadProgressData(playlist.id, playlist.name, processed, targetSongs.size, targetAudio, currentTitle)
            setProgress(progress)
            setForeground(foregroundInfo(playlist.name, processed, targetSongs.size, currentTitle))
        }

        suspend fun saveLatest(): OfflineBigPlaylist {
            val latest = OfflineBigPlaylist(playlist, audio.toMap(), failures.toMap(), System.currentTimeMillis())
            return withContext(Dispatchers.IO) {
                BigPlaylistOfflineStore.save(context, latest).also { BigPlaylistOfflineStore.cleanup(context, it) }
            }
        }

        try {
            setForeground(foregroundInfo(playlist.name, 0, targetSongs.size, "准备离线文件…"))
            saveLatest()
            publish(0, "准备离线文件…")
            for ((index, song) in targetSongs.withIndex()) {
                currentCoroutineContext().ensureActive()
                if (audio.containsKey(song.key)) {
                    failures.remove(song.key)
                    publish(index + 1, song.title)
                    continue
                }
                if (context.filesDir.usableSpace < RESERVED_FREE_BYTES) {
                    for (remaining in targetSongs.drop(index)) {
                        if (!audio.containsKey(remaining.key)) {
                            failures[remaining.key] = "手机剩余空间不足，离线下载已停止。清理空间后点“继续离线下载”可只补缺失歌曲。"
                        }
                    }
                    saveLatest()
                    publish(index, song.title)
                    break
                }
                if (job.allowMetered && !hasUsableNetwork(context)) {
                    return Result.failure(
                        workDataOf(
                            KEY_RESULT_MESSAGE to
                                "网络已断开：已保存 ${audio.size}/${playlist.songs.size} 首，恢复网络后点“继续离线下载”可接着下。",
                        ),
                    )
                }
                publish(index, song.title)
                val newAudio = withContext(Dispatchers.IO) {
                    resolveOfflineAudio(context, playlist.id, song, localTracks, pcTracks, bindings, config)
                }
                if (newAudio.first != null) {
                    audio[song.key] = newAudio.first!!
                    failures.remove(song.key)
                } else {
                    failures[song.key] = newAudio.second ?: "没有可用的完整音频来源"
                }
                saveLatest()
                publish(index + 1, song.title)
            }
            saveLatest()
            if (job.targetSongKeys != null) {
                val ok = targetSongs.count { audio.containsKey(it.key) }
                val message = if (targetSongs.size == 1) {
                    val song = targetSongs.first()
                    if (audio.containsKey(song.key)) {
                        "《${song.title}》已保存到手机，可离线播放。"
                    } else {
                        "《${song.title}》未能离线：${failures[song.key] ?: "没有可用的完整音频"}。可稍后重试，或手动绑定本地/PC 音频。"
                    }
                } else {
                    val names = targetSongs.filter { !audio.containsKey(it.key) }.take(3).joinToString("、") { "《${it.title}》" }
                    "选中的 ${targetSongs.size} 首已处理：$ok 首离线成功，${targetSongs.size - ok} 首未完成。" +
                        (if (names.isNotEmpty()) "例如 $names。" else "")
                }
                return Result.success(workDataOf(KEY_RESULT_MESSAGE to message))
            }
            val phoneCount = audio.values.count { it.origin == BigPlaylistOfflineStore.ORIGIN_PHONE }
            val pcCount = audio.values.count { it.origin == BigPlaylistOfflineStore.ORIGIN_PC }
            val downloadCount = audio.size - phoneCount - pcCount
            val origins = buildList {
                if (phoneCount > 0) add("手机已有 $phoneCount")
                if (pcCount > 0) add("PC 离线 $pcCount")
                if (downloadCount > 0) add("在线下载 $downloadCount")
            }.joinToString("、").ifEmpty { "无" }
            val missing = playlist.songs.size - audio.size
            val failedNames = playlist.songs.filter { it.key in failures }.take(3).joinToString("、") { "《${it.title}》" }
            val message = if (missing == 0) {
                "离线保存完成：${audio.size}/${playlist.songs.size} 首（$origins），可离开 PC 和 Wi‑Fi 播放。"
            } else {
                "离线保存 ${audio.size}/${playlist.songs.size} 首（$origins），还有 $missing 首未完成。" +
                    (if (failedNames.isNotEmpty()) "例如 $failedNames；" else "") +
                    "点“继续离线下载”只重试缺失的歌曲。"
            }
            return Result.success(workDataOf(KEY_RESULT_MESSAGE to message))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            return Result.failure(
                workDataOf(
                    KEY_RESULT_MESSAGE to "离线下载中断：${error.message ?: "未知错误"}。已保存的歌曲会保留，可继续下载。",
                ),
            )
        }
    }

    private suspend fun resolveOfflineAudio(
        context: Context,
        playlistId: String,
        song: BigPlaylistSong,
        localTracks: List<Track>,
        pcTracks: MutableList<PcTrack>,
        bindings: Map<String, AudioBinding>,
        config: PcServerConfig?,
    ): Pair<OfflineAudio?, String?> {
        val errors = ArrayList<String>()
        val binding = bindings[song.key]
        if (binding != null) {
            try {
                when (binding.source) {
                    AudioBindingSource.PHONE -> {
                        val track = localTracks.firstOrNull { it.mediaId.toString() == binding.mediaId }
                        if (track != null && BigPlaylistOfflineStore.isUriUsable(context, track.uri)) {
                            return OfflineAudio(
                                songKey = song.key,
                                uri = track.uri,
                                origin = BigPlaylistOfflineStore.ORIGIN_PHONE,
                                bytes = track.sizeBytes,
                                savedAt = System.currentTimeMillis(),
                                provider = BigPlaylistOfflineStore.ORIGIN_PHONE,
                                providerId = track.mediaId.toString(),
                            ) to null
                        }
                        errors += "手动绑定的手机音频已不可用（可能已删除或被移出曲库）"
                    }
                    AudioBindingSource.PC -> {
                        val track = pcTracks.firstOrNull { it.id == binding.mediaId }
                        if (track != null) {
                            val pcAudio = offlineFromPcTrack(context, song.key, track, config, pcTracks)
                            if (pcAudio != null) return pcAudio to null
                        }
                        errors += "手动绑定的 PC 曲目已不在主库或无法下载"
                    }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                errors += "手动绑定：${error.message ?: "读取失败"}"
            }
        }

        val candidates = listOf(song.toOnlineSong()) + song.alternates
        for (candidate in candidates) {
            try {
                matchPhoneTrack(candidate, localTracks)?.let { local ->
                    if (BigPlaylistOfflineStore.isUriUsable(context, local.uri)) {
                        return OfflineAudio(
                            songKey = song.key,
                            uri = local.uri,
                            origin = BigPlaylistOfflineStore.ORIGIN_PHONE,
                            bytes = local.sizeBytes,
                            savedAt = System.currentTimeMillis(),
                            provider = BigPlaylistOfflineStore.ORIGIN_PHONE,
                            providerId = local.mediaId.toString(),
                        ) to null
                    }
                }
                matchPcTrack(candidate, pcTracks)?.let { pcTrack ->
                    val pcAudio = withContext(Dispatchers.IO) {
                        offlineFromPcTrack(context, song.key, pcTrack, config, pcTracks)
                    }
                    if (pcAudio != null) return pcAudio to null
                }
                when (candidate.provider) {
                    "netease" -> {
                        val stream = withContext(Dispatchers.IO) { NeteaseClient.resolveSong(context, candidate.id) }
                        if (stream.trialOnly) throw IllegalStateException("平台只返回试听片段")
                        val downloaded = BigPlaylistOfflineStore.downloadAudio(
                            context,
                            playlistId,
                            song.key,
                            stream.url,
                            NeteaseClient.requestHeaders(context),
                        )
                        return OfflineAudio(
                            songKey = song.key,
                            uri = downloaded.uri,
                            origin = BigPlaylistOfflineStore.ORIGIN_NETEASE,
                            bytes = downloaded.bytes,
                            savedAt = System.currentTimeMillis(),
                            provider = "netease",
                            providerId = candidate.id,
                        ) to null
                    }
                    "qq" -> {
                        val mid = QqMusicClient.songMidFromExternalUrl(candidate.externalUrl)
                            ?: throw IllegalStateException("QQ 歌曲链接里缺少 songmid")
                        val stream = withContext(Dispatchers.IO) {
                            QqMusicClient.resolveSong(mid, QqSessionStore.read(context))
                        }
                        val downloaded = BigPlaylistOfflineStore.downloadAudio(
                            context,
                            playlistId,
                            song.key,
                            stream.url,
                            mapOf("User-Agent" to "Mozilla/5.0", "Referer" to "https://y.qq.com/"),
                        )
                        return OfflineAudio(
                            songKey = song.key,
                            uri = downloaded.uri,
                            origin = BigPlaylistOfflineStore.ORIGIN_QQ,
                            bytes = downloaded.bytes,
                            savedAt = System.currentTimeMillis(),
                            provider = "qq",
                            providerId = candidate.id,
                        ) to null
                    }
                    else -> throw IllegalStateException("暂不支持这个音乐平台的离线下载")
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                val platform = when (candidate.provider) {
                    "qq" -> "QQ 音乐"
                    "netease" -> "网易云音乐"
                    else -> candidate.provider
                }
                errors += "$platform：${error.message ?: "下载失败"}"
            }
        }
        return null to errors.distinct().joinToString("；").take(320).ifBlank { "没有可用的完整音频来源" }
    }

    private suspend fun offlineFromPcTrack(
        context: Context,
        songKey: String,
        track: PcTrack,
        config: PcServerConfig?,
        pcTracks: MutableList<PcTrack>,
    ): OfflineAudio? {
        val existingPath = track.offlinePath?.takeIf { path -> File(path).let { it.isFile && it.length() > 0L } }
        if (existingPath != null) {
            return OfflineAudio(
                songKey = songKey,
                uri = Uri.fromFile(File(existingPath)).toString(),
                origin = BigPlaylistOfflineStore.ORIGIN_PC,
                bytes = File(existingPath).length(),
                savedAt = System.currentTimeMillis(),
                provider = BigPlaylistOfflineStore.ORIGIN_PC,
                providerId = track.id,
            )
        }
        if (config == null) return null
        val saved = withContext(Dispatchers.IO) { PcSync.download(context, config, track) }
        pcTracks[pcTracks.indexOfFirst { it.id == saved.id }] = saved
        val path = saved.offlinePath ?: return null
        if (!File(path).let { it.isFile && it.length() > 0L }) return null
        return OfflineAudio(
            songKey = songKey,
            uri = Uri.fromFile(File(path)).toString(),
            origin = BigPlaylistOfflineStore.ORIGIN_PC,
            bytes = File(path).length(),
            savedAt = System.currentTimeMillis(),
            provider = BigPlaylistOfflineStore.ORIGIN_PC,
            providerId = saved.id,
        )
    }

    private fun foregroundInfo(playlistName: String, processed: Int, total: Int, current: String): ForegroundInfo {
        val context = applicationContext
        val manager = context.getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.getNotificationChannel(CHANNEL_ID) == null) {
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "离线下载", NotificationManager.IMPORTANCE_LOW).apply {
                    description = "显示大歌单离线保存进度"
                    setShowBadge(false)
                },
            )
        }
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            context,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val text = if (processed >= total) "正在收尾…" else "$processed/$total${if (current.isNotBlank()) " · $current" else ""}"
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("独乐库 · 离线保存")
            .setContentText(playlistName)
            .setSubText(text)
            .setProgress(total.coerceAtLeast(1), processed.coerceIn(0, total.coerceAtLeast(1)), false)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setContentIntent(pendingIntent)
            .build()
        return ForegroundInfo(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    }

    private fun hasUsableNetwork(context: Context): Boolean {
        return try {
            val connectivity = context.getSystemService(ConnectivityManager::class.java) ?: return false
            val network = connectivity.activeNetwork ?: return false
            val capabilities = connectivity.getNetworkCapabilities(network) ?: return false
            capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        } catch (_: Exception) {
            false
        }
    }

    companion object {
        const val UNIQUE_WORK_NAME = "big_playlist_offline_download"
        const val WORK_TAG = "big_playlist_offline_download"
        const val KEY_RESULT_MESSAGE = "result_message"
        const val KEY_PLAYLIST_ID = "playlist_id"
        const val KEY_PLAYLIST_NAME = "playlist_name"
        const val KEY_PROCESSED = "processed"
        const val KEY_TOTAL = "total"
        const val KEY_AVAILABLE = "available"
        const val KEY_BYTES = "bytes"
        const val KEY_CURRENT_TITLE = "current_title"

        private const val CHANNEL_ID = "offline_download"
        private const val NOTIFICATION_ID = 7001
        private const val MIN_FREE_BYTES = 200L * 1024 * 1024
        private const val RESERVED_FREE_BYTES = 100L * 1024 * 1024

        fun buildRequest(allowMetered: Boolean): OneTimeWorkRequest {
            val constraints = Constraints.Builder()
                // CONNECTED also waits for Android's validated Internet flag.
                // On a phone with a usable but unvalidated network (captive
                // portal, emulator ADB reverse) an explicit "use mobile data"
                // must still be able to run; the worker checks real
                // connectivity for this path itself.
                .setRequiredNetworkType(if (allowMetered) NetworkType.NOT_REQUIRED else NetworkType.UNMETERED)
                .build()
            return OneTimeWorkRequestBuilder<BigPlaylistDownloadWorker>()
                .setConstraints(constraints)
                .setBackoffCriteria(androidx.work.BackoffPolicy.LINEAR, 30, TimeUnit.SECONDS)
                .addTag(WORK_TAG)
                .build()
        }

        private fun downloadProgressData(
            playlistId: String,
            playlistName: String,
            processed: Int,
            total: Int,
            audio: Map<String, OfflineAudio>,
            currentTitle: String,
        ): Data = workDataOf(
            KEY_PLAYLIST_ID to playlistId,
            KEY_PLAYLIST_NAME to playlistName,
            KEY_PROCESSED to processed,
            KEY_TOTAL to total,
            KEY_AVAILABLE to audio.size,
            KEY_BYTES to audio.values.sumOf { it.bytes },
            KEY_CURRENT_TITLE to currentTitle,
        )
    }
}
