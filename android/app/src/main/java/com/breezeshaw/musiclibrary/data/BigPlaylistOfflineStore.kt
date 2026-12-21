package com.breezeshaw.musiclibrary.data

import android.content.Context
import android.net.Uri
import android.os.Environment
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlin.coroutines.coroutineContext

data class OfflineAudio(
    val songKey: String,
    val uri: String,
    /** phone / pc for existing local audio, or netease / qq for downloaded audio. */
    val origin: String,
    val bytes: Long,
    val savedAt: Long,
    val provider: String = "",
    val providerId: String = "",
)

/**
 * A durable, app-private copy of a big playlist's metadata and the audio that
 * is actually available on the phone. A partial package is valid: missing
 * songs are retried by the next download, while songs already saved remain
 * playable without the PC or a Wi-Fi connection.
 */
data class OfflineBigPlaylist(
    val playlist: BigPlaylist,
    val audio: Map<String, OfflineAudio>,
    val failures: Map<String, String> = emptyMap(),
    val savedAt: Long = 0L,
) {
    val offlineSongCount: Int
        get() = playlist.songs.count { audio.containsKey(it.key) }

    val isComplete: Boolean
        get() = playlist.songs.all { audio.containsKey(it.key) }

    fun missingSongs(): List<BigPlaylistSong> = playlist.songs.filterNot { audio.containsKey(it.key) }
}

data class DownloadedAudio(val uri: String, val bytes: Long)

/**
 * Files live under app-private directories. Metadata is written atomically
 * after each song so a killed process does not lose the songs already saved.
 * This is a cache of audio the user explicitly asked to download; it does not
 * bypass platform permissions and only accepts full streams from the clients.
 */
object BigPlaylistOfflineStore {
    const val ORIGIN_PHONE = "phone"
    const val ORIGIN_PC = "pc"
    const val ORIGIN_NETEASE = "netease"
    const val ORIGIN_QQ = "qq"

    private const val INDEX_VERSION = 1
    private val supportedExtensions = setOf("mp3", "flac", "m4a", "mp4", "aac", "ogg", "opus", "wav", "webm")

    private fun metadataDirectory(context: Context): File =
        File(context.filesDir, "big-playlist-offline")

    private fun audioRoot(context: Context): File {
        val base = context.getExternalFilesDir(Environment.DIRECTORY_MUSIC) ?: File(context.filesDir, "music")
        return File(base, "big-playlist-offline")
    }

    private fun sha256(value: String): String =
        MessageDigest.getInstance("SHA-256")
            .digest(value.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    private fun dirName(playlistId: String): String = sha256(playlistId).take(24)

    private fun metadataFile(context: Context, playlistId: String): File =
        File(metadataDirectory(context), "${dirName(playlistId)}.json")

    private fun audioDirectory(context: Context, playlistId: String): File =
        File(audioRoot(context), dirName(playlistId))

    fun list(context: Context, verifyAudio: Boolean = true): List<OfflineBigPlaylist> {
        val directory = metadataDirectory(context)
        if (!directory.isDirectory) return emptyList()
        return directory.listFiles()
            ?.filter { it.isFile && it.name.endsWith(".json") && it.name != "download-job.json" }
            ?.mapNotNull { file -> runCatching { decode(file.readText(Charsets.UTF_8)) }.getOrNull() }
            ?.map { saved ->
                if (!verifyAudio) saved
                else saved.copy(audio = saved.audio.filter { isUriUsable(context, it.value.uri) })
            }
            ?.sortedByDescending { it.savedAt }
            ?: emptyList()
    }

    fun save(context: Context, offline: OfflineBigPlaylist): OfflineBigPlaylist {
        val file = metadataFile(context, offline.playlist.id)
        writeAtomic(file, encode(offline).toString().toByteArray(Charsets.UTF_8))
        return offline
    }

    /** Remove old download fragments/files that are no longer referenced by this package. */
    fun cleanup(context: Context, offline: OfflineBigPlaylist) {
        val directory = audioDirectory(context, offline.playlist.id)
        if (!directory.isDirectory) return
        val keep = offline.audio.values.mapNotNull { filePath(it.uri)?.let { path -> runCatching { File(path).canonicalPath }.getOrNull() } }.toSet()
        directory.listFiles()?.forEach { file ->
            if (!file.isFile) return@forEach
            val canonical = runCatching { file.canonicalPath }.getOrNull()
            if (canonical == null || canonical !in keep) file.delete()
        }
    }

    /** Remove the offline copy, never the PC playlist or phone-local originals. */
    fun delete(context: Context, playlistId: String) {
        val metadata = metadataFile(context, playlistId)
        if (metadata.exists() && !metadata.delete()) throw IOException("无法删除离线歌单目录")
        val directory = audioDirectory(context, playlistId)
        if (directory.exists() && !directory.deleteRecursively()) {
            throw IOException("无法删除离线音频，请稍后重试")
        }
    }

    fun isUriUsable(context: Context, uri: String): Boolean = try {
        val parsed = Uri.parse(uri)
        when (parsed.scheme?.lowercase()) {
            "file" -> parsed.path?.let { File(it).isFile && File(it).length() > 0L } == true
            "content" -> context.contentResolver.openFileDescriptor(parsed, "r")?.use { true } == true
            else -> false
        }
    } catch (_: Exception) {
        false
    }

    private fun filePath(uri: String): String? = if (uri.startsWith("file:")) Uri.parse(uri).path else null

    private fun writeAtomic(file: File, bytes: ByteArray) {
        file.parentFile?.mkdirs()
        val temporary = File(file.parentFile, "${file.name}.tmp")
        try {
            FileOutputStream(temporary).use { output ->
                output.write(bytes)
                output.fd.sync()
            }
            if (!temporary.renameTo(file)) {
                if (file.exists() && !file.delete()) throw IOException("无法替换旧离线索引")
                if (!temporary.renameTo(file)) throw IOException("无法保存离线歌单索引")
            }
        } catch (error: Exception) {
            temporary.delete()
            throw error
        }
    }

    /**
     * Download one complete audio response into playlist-private storage.
     * Blocking network reads run on Dispatchers.IO; cancellation is checked
     * between reads so pausing a 279-song package takes effect promptly.
     */
    suspend fun downloadAudio(
        context: Context,
        playlistId: String,
        songKey: String,
        url: String,
        headers: Map<String, String>,
    ): DownloadedAudio = withContext(Dispatchers.IO) {
        val directory = audioDirectory(context, playlistId).apply { mkdirs() }
        val safeKey = sha256(songKey).take(24)
        val partial = File(directory, "$safeKey.part")
        partial.delete()
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.connectTimeout = 15_000
        connection.readTimeout = 75_000
        connection.instanceFollowRedirects = true
        connection.setRequestProperty("Accept", "*/*")
        for ((name, value) in headers) if (value.isNotBlank()) connection.setRequestProperty(name, value)
        try {
            val status = connection.responseCode
            if (status !in 200..299) throw IOException("音频服务器返回 HTTP $status")
            val contentType = connection.contentType?.substringBefore(';')?.trim()?.lowercase().orEmpty()
            if (contentType.isNotEmpty() &&
                !contentType.startsWith("audio/") &&
                contentType != "application/octet-stream" &&
                contentType != "binary/octet-stream" &&
                contentType != "video/mp4"
            ) {
                throw IOException("服务器返回的不是音频（$contentType）")
            }
            val extension = audioExtension(contentType, url)
            val target = File(directory, "$safeKey.$extension")
            val contextForRead = coroutineContext
            var total = 0L
            connection.inputStream.use { input ->
                FileOutputStream(partial).use { output ->
                    val buffer = ByteArray(128 * 1024)
                    while (true) {
                        contextForRead.ensureActive()
                        val read = input.read(buffer)
                        if (read < 0) break
                        if (read == 0) continue
                        output.write(buffer, 0, read)
                        total += read
                    }
                    output.fd.sync()
                }
            }
            if (total <= 0L) throw IOException("下载的音频是空文件")
            if (target.exists() && !target.delete()) throw IOException("无法替换旧离线音频")
            if (!partial.renameTo(target)) throw IOException("无法保存离线音频")
            DownloadedAudio(Uri.fromFile(target).toString(), total)
        } catch (cancelled: CancellationException) {
            partial.delete()
            throw cancelled
        } catch (error: IOException) {
            partial.delete()
            throw error
        } catch (error: Exception) {
            partial.delete()
            throw IOException(error.message ?: "下载音频失败", error)
        } finally {
            connection.disconnect()
        }
    }

    private fun audioExtension(contentType: String, url: String): String {
        val fromType = when (contentType) {
            "audio/mpeg", "audio/mp3" -> "mp3"
            "audio/flac", "audio/x-flac" -> "flac"
            "audio/mp4", "audio/x-m4a", "audio/m4a", "video/mp4" -> "m4a"
            "audio/aac" -> "aac"
            "audio/ogg" -> "ogg"
            "audio/opus" -> "opus"
            "audio/wav", "audio/x-wav", "audio/wave" -> "wav"
            "audio/webm" -> "webm"
            else -> null
        }
        if (fromType != null) return fromType
        val clean = url.substringBefore('?').substringBefore('#')
        val fromUrl = clean.substringAfterLast('/').substringAfterLast('.', "").lowercase()
        return fromUrl.takeIf { it in supportedExtensions } ?: "audio"
    }

    private fun encode(offline: OfflineBigPlaylist): JSONObject {
        val audio = JSONArray()
        for (entry in offline.audio.values.sortedBy { it.songKey }) {
            audio.put(
                JSONObject()
                    .put("songKey", entry.songKey)
                    .put("uri", entry.uri)
                    .put("origin", entry.origin)
                    .put("bytes", entry.bytes)
                    .put("savedAt", entry.savedAt)
                    .put("provider", entry.provider)
                    .put("providerId", entry.providerId),
            )
        }
        val failures = JSONObject()
        for ((key, reason) in offline.failures) failures.put(key, reason)
        return JSONObject()
            .put("version", INDEX_VERSION)
            .put("savedAt", offline.savedAt)
            .put("playlist", encodePlaylist(offline.playlist))
            .put("audio", audio)
            .put("failures", failures)
    }

    internal fun encodePlaylist(playlist: BigPlaylist): JSONObject {
        val songs = JSONArray()
        for (song in playlist.songs) {
            val row = JSONObject()
                .put("key", song.key)
                .put("provider", song.provider)
                .put("id", song.id)
                .put("title", song.title)
                .put("artist", song.artist)
                .put("album", song.album)
                .put("durationMs", song.durationMs)
                .put("coverUrl", song.coverUrl)
                .put("externalUrl", song.externalUrl)
            val alternates = JSONArray()
            for (alternate in song.alternates) alternates.put(encodeOnlineSong(alternate))
            row.put("alternates", alternates)
            songs.put(row)
        }
        return JSONObject()
            .put("id", playlist.id)
            .put("name", playlist.name)
            .put("updatedAt", playlist.updatedAt)
            .put("songs", songs)
    }

    private fun encodeOnlineSong(song: OnlineSong): JSONObject = JSONObject()
        .put("provider", song.provider)
        .put("id", song.id)
        .put("title", song.title)
        .put("artist", song.artist)
        .put("album", song.album)
        .put("durationMs", song.durationMs)
        .put("coverUrl", song.coverUrl)
        .put("externalUrl", song.externalUrl)

    private fun decode(text: String): OfflineBigPlaylist {
        val root = JSONObject(text)
        val playlist = decodePlaylist(root.optJSONObject("playlist") ?: throw IOException("离线索引缺少歌单"))
        return OfflineBigPlaylist(
            playlist = playlist,
            audio = decodeAudio(root, playlist),
            failures = decodeFailures(root),
            savedAt = root.optLong("savedAt"),
        )
    }

    internal fun decodePlaylist(playlistRow: JSONObject): BigPlaylist {
        val songs = ArrayList<BigPlaylistSong>()
        val songRows = playlistRow.optJSONArray("songs") ?: JSONArray()
        for (index in 0 until songRows.length()) {
            val row = songRows.optJSONObject(index) ?: continue
            val alternates = ArrayList<OnlineSong>()
            val alternateRows = row.optJSONArray("alternates") ?: JSONArray()
            for (alternateIndex in 0 until alternateRows.length()) {
                val alternate = alternateRows.optJSONObject(alternateIndex) ?: continue
                val provider = alternate.optString("provider")
                val id = alternate.optString("id")
                if (provider.isBlank() || id.isBlank()) continue
                alternates += decodeOnlineSong(alternate, provider, id)
            }
            songs += BigPlaylistSong(
                key = row.optString("key"),
                provider = row.optString("provider"),
                id = row.optString("id"),
                title = row.optString("title").ifBlank { "未命名歌曲" },
                artist = row.optString("artist").ifBlank { "未知歌手" },
                album = row.optString("album"),
                durationMs = row.optLong("durationMs"),
                coverUrl = row.optString("coverUrl"),
                externalUrl = row.optString("externalUrl"),
                alternates = alternates,
            )
        }
        val playlist = BigPlaylist(
            id = playlistRow.optString("id"),
            name = playlistRow.optString("name").ifBlank { "未命名大歌单" },
            songs = songs,
            updatedAt = playlistRow.optLong("updatedAt"),
        )
        if (playlist.id.isBlank()) throw IOException("离线索引缺少歌单 ID")
        return playlist
    }

    private fun decodeAudio(root: JSONObject, playlist: BigPlaylist): Map<String, OfflineAudio> {
        val audio = LinkedHashMap<String, OfflineAudio>()
        val audioRows = root.optJSONArray("audio") ?: JSONArray()
        for (index in 0 until audioRows.length()) {
            val row = audioRows.optJSONObject(index) ?: continue
            val key = row.optString("songKey")
            val uri = row.optString("uri")
            if (key.isBlank() || uri.isBlank() || playlist.songs.none { it.key == key }) continue
            audio[key] = OfflineAudio(
                songKey = key,
                uri = uri,
                origin = row.optString("origin"),
                bytes = row.optLong("bytes"),
                savedAt = row.optLong("savedAt"),
                provider = row.optString("provider"),
                providerId = row.optString("providerId"),
            )
        }
        return audio
    }

    private fun decodeFailures(root: JSONObject): Map<String, String> {
        val failures = LinkedHashMap<String, String>()
        val failureRows = root.optJSONObject("failures")
        if (failureRows != null) {
            for (key in failureRows.keys()) failures[key] = failureRows.optString(key)
        }
        return failures
    }

    private fun decodeOnlineSong(row: JSONObject, provider: String, id: String): OnlineSong = OnlineSong(
        provider = provider,
        id = id,
        title = row.optString("title").ifBlank { "未命名歌曲" },
        artist = row.optString("artist").ifBlank { "未知歌手" },
        album = row.optString("album"),
        durationMs = row.optLong("durationMs"),
        coverUrl = row.optString("coverUrl"),
        externalUrl = row.optString("externalUrl"),
    )
}
