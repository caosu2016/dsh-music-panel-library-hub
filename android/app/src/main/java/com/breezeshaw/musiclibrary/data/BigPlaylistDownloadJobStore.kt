package com.breezeshaw.musiclibrary.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/** Snapshot of the job shown in the UI; lets a queued WorkManager task survive process death. */
data class PendingDownloadJob(
    val workId: String,
    val playlist: BigPlaylist,
    val allowMetered: Boolean,
    val createdAt: Long,
    /** Null means the whole playlist; a set restricts the job to those song rows. */
    val targetSongKeys: Set<String>? = null,
)

object BigPlaylistDownloadJobStore {
    private const val FILE_NAME = "download-job.json"
    private const val VERSION = 1
    private val lock = Any()

    // Keep the job file outside the offline-index directory: the latter
    // scans every *.json as an offline package.
    private fun file(context: Context): File = File(context.filesDir, FILE_NAME)

    fun read(context: Context): PendingDownloadJob? = synchronized(lock) {
        val file = file(context)
        if (!file.isFile) return null
        return runCatching {
            val root = JSONObject(file.readText(Charsets.UTF_8))
            val workId = root.optString("workId")
            val playlistRow = root.optJSONObject("playlist") ?: throw IOException("下载任务缺少歌单")
            val playlist = BigPlaylistOfflineStore.decodePlaylist(playlistRow)
            if (workId.isBlank() || playlist.id.isBlank()) throw IOException("下载任务无权识别")
            val targetKeys = root.optJSONArray("targetSongKeys")?.let { rows ->
                buildSet {
                    for (index in 0 until rows.length()) {
                        val key = rows.optString(index)
                        if (key.isNotBlank()) add(key)
                    }
                }.takeIf { it.isNotEmpty() }
            }
            PendingDownloadJob(
                workId = workId,
                playlist = playlist,
                allowMetered = root.optBoolean("allowMetered"),
                createdAt = root.optLong("createdAt"),
                targetSongKeys = targetKeys,
            )
        }.getOrNull()
    }

    fun save(context: Context, job: PendingDownloadJob) = synchronized(lock) {
        val file = file(context)
        file.parentFile?.mkdirs()
        val root = JSONObject()
            .put("version", VERSION)
            .put("workId", job.workId)
            .put("allowMetered", job.allowMetered)
            .put("createdAt", job.createdAt)
            .put("playlist", BigPlaylistOfflineStore.encodePlaylist(job.playlist))
        if (job.targetSongKeys != null) {
            val keys = JSONArray()
            for (key in job.targetSongKeys) keys.put(key)
            root.put("targetSongKeys", keys)
        }
        val temporary = File(file.parentFile, "${file.name}.tmp")
        try {
            FileOutputStream(temporary).use { output ->
                output.write(root.toString().toByteArray(Charsets.UTF_8))
                output.fd.sync()
            }
            if (!temporary.renameTo(file)) {
                if (file.exists() && !file.delete()) throw IOException("无法替换下载任务")
                if (!temporary.renameTo(file)) throw IOException("无法保存下载任务")
            }
        } catch (error: Exception) {
            temporary.delete()
            throw error
        }
    }

    fun clear(context: Context) = synchronized(lock) {
        val file = file(context)
        if (file.exists()) file.delete()
    }
}
