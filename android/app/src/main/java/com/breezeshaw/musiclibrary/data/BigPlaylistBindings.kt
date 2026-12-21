package com.breezeshaw.musiclibrary.data

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

enum class AudioBindingSource(val storageValue: String) {
    PHONE("phone"),
    PC("pc");

    companion object {
        fun fromStored(value: String?): AudioBindingSource? =
            entries.firstOrNull { it.storageValue == value }
    }
}

/** A user-chosen source for one playlist row, overriding automatic metadata matching. */
data class AudioBinding(
    val source: AudioBindingSource,
    val mediaId: String,
)

/**
 * Persistent per-playlist overrides. Keys are the provider:id song keys from
 * the big playlist, values point at one phone MediaStore track or one PC track.
 * Bindings contain no audio or credentials and are local to this device.
 */
object BigPlaylistBindingStore {
    private const val FILE_NAME = "big-playlist-bindings.json"
    private const val VERSION = 1
    private val lock = Any()

    private fun file(context: Context): File = File(context.filesDir, FILE_NAME)

    private fun readRoot(context: Context): JSONObject {
        val file = file(context)
        if (!file.isFile) return JSONObject()
        return runCatching { JSONObject(file.readText(Charsets.UTF_8)) }.getOrElse { JSONObject() }
    }

    fun readForPlaylist(context: Context, playlistId: String): Map<String, AudioBinding> = synchronized(lock) {
        val rows = readRoot(context).optJSONObject("playlists")?.optJSONObject(playlistId) ?: return emptyMap()
        val result = LinkedHashMap<String, AudioBinding>()
        for (key in rows.keys()) {
            val row = rows.optJSONObject(key) ?: continue
            val source = AudioBindingSource.fromStored(row.optString("source")) ?: continue
            val mediaId = row.optString("id")
            if (mediaId.isNotBlank()) result[key] = AudioBinding(source, mediaId)
        }
        result
    }

    fun setBinding(context: Context, playlistId: String, songKey: String, binding: AudioBinding?) = synchronized(lock) {
        val root = readRoot(context)
        val playlists = root.optJSONObject("playlists") ?: JSONObject()
        val rows = playlists.optJSONObject(playlistId) ?: JSONObject()
        if (binding == null) {
            rows.remove(songKey)
        } else {
            rows.put(
                songKey,
                JSONObject()
                    .put("source", binding.source.storageValue)
                    .put("id", binding.mediaId),
            )
        }
        if (rows.length() == 0) playlists.remove(playlistId) else playlists.put(playlistId, rows)
        root.put("version", VERSION).put("playlists", playlists)
        writeAtomic(file(context), root.toString().toByteArray(Charsets.UTF_8))
    }

    fun clearPlaylist(context: Context, playlistId: String) = synchronized(lock) {
        val root = readRoot(context)
        val playlists = root.optJSONObject("playlists") ?: return@synchronized
        playlists.remove(playlistId)
        root.put("playlists", playlists)
        writeAtomic(file(context), root.toString().toByteArray(Charsets.UTF_8))
    }

    private fun writeAtomic(file: File, bytes: ByteArray) {
        file.parentFile?.mkdirs()
        val temporary = File(file.parentFile, "${file.name}.tmp")
        try {
            FileOutputStream(temporary).use { output ->
                output.write(bytes)
                output.fd.sync()
            }
            if (!temporary.renameTo(file)) {
                if (file.exists() && !file.delete()) throw IOException("无法替换手动绑定")
                if (!temporary.renameTo(file)) throw IOException("无法保存手动绑定")
            }
        } catch (error: Exception) {
            temporary.delete()
            throw error
        }
    }
}
