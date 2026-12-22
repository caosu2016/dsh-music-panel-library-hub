package com.breezeshaw.musiclibrary.data

import android.content.Context
import android.net.Uri
import android.os.Environment
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.io.File
import java.util.concurrent.TimeUnit

data class PcTrack(
    val id: String,
    val title: String,
    val artist: String,
    val album: String,
    val albumId: String,
    val artistId: String,
    val durationMs: Long,
    val trackNumber: Int,
    val year: Int,
    val suffix: String,
    val contentType: String,
    val sizeBytes: Long,
    val bitRate: Int,
    val path: String,
    val starred: Boolean,
    val coverArt: String,
    val offlinePath: String? = null,
    val offlineSize: Long = 0,
    val offlineAt: Long = 0,
)

data class PcServerConfig(
    val server: String,
    val username: String,
    val password: String,
)

data class PcServerInfo(
    val type: String,
    val serverVersion: String,
)

data class PcPlaylist(
    val id: String,
    val name: String,
    val songCount: Int,
    val songIds: List<String>,
    val changed: String = "",
)

data class BigPlaylistSummary(
    val id: String,
    val name: String,
    val songCount: Int,
    val updatedAt: Long = 0,
)

data class BigPlaylistSong(
    val key: String,
    val provider: String,
    val id: String,
    val title: String,
    val artist: String,
    val album: String,
    val durationMs: Long,
    val coverUrl: String,
    val externalUrl: String,
    val alternates: List<OnlineSong> = emptyList(),
) {
    fun toOnlineSong(): OnlineSong = OnlineSong(
        provider = provider,
        id = id,
        title = title,
        artist = artist,
        album = album,
        durationMs = durationMs,
        coverUrl = coverUrl,
        externalUrl = externalUrl,
    )
}

data class BigPlaylist(
    val id: String,
    val name: String,
    val songs: List<BigPlaylistSong>,
    val updatedAt: Long = 0,
)

data class BigPlaylistChange(
    val playlist: BigPlaylist,
    val added: Int = 0,
    val duplicates: Int = 0,
    val removed: Int = 0,
    val merged: Int = 0,
)

data class OnlinePlaylistSummary(
    val provider: String,
    val id: String,
    val name: String,
    val trackCount: Int,
    val creator: String = "",
    val isOwned: Boolean = false,
    val isLike: Boolean = false,
)

data class OnlineSong(
    val provider: String,
    val id: String,
    val title: String,
    val artist: String,
    val album: String,
    val durationMs: Long,
    val coverUrl: String,
    val externalUrl: String,
)

data class OnlinePlaylistDetail(
    val provider: String,
    val id: String,
    val name: String,
    val trackCount: Int,
    val songs: List<OnlineSong>,
    val truncated: Boolean,
)

data class OnlineImportResult(
    val imported: Boolean,
    val reason: String,
    val sourceName: String,
    val playlistId: String,
    val playlistName: String,
    val total: Int,
    val matchedCount: Int,
    val unmatchedCount: Int,
    val unmatchedTitles: List<String>,
)

data class AppUpdateInfo(
    val versionCode: Int,
    val versionName: String,
    val sha256: String,
    val size: Long,
    val notes: String = "",
)

class PcSyncException(message: String) : Exception(message)

object PcPreferences {
    private const val FILE = "pc_library"
    private const val KEY_SERVER = "server"
    private const val KEY_USER = "username"
    private const val KEY_PASSWORD = "password"
    private const val KEY_LAST_SYNC = "last_sync"
    private const val KEY_LAST_COUNT = "last_count"

    fun read(context: Context): PcServerConfig? {
        val prefs = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)
        val server = prefs.getString(KEY_SERVER, "").orEmpty()
        val username = prefs.getString(KEY_USER, "").orEmpty()
        val password = prefs.getString(KEY_PASSWORD, "").orEmpty()
        if (server.isEmpty() || username.isEmpty() || password.isEmpty()) return null
        return PcServerConfig(server, username, password)
    }

    fun save(context: Context, config: PcServerConfig) {
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit()
            .putString(KEY_SERVER, config.server)
            .putString(KEY_USER, config.username)
            .putString(KEY_PASSWORD, config.password)
            .apply()
    }

    fun clear(context: Context) {
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().clear().apply()
    }

    fun lastSync(context: Context): Long =
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE).getLong(KEY_LAST_SYNC, 0L)

    fun lastCount(context: Context): Int =
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE).getInt(KEY_LAST_COUNT, 0)

    fun markSynced(context: Context, tracks: Int, at: Long = System.currentTimeMillis()) {
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit()
            .putLong(KEY_LAST_SYNC, at)
            .putInt(KEY_LAST_COUNT, tracks)
            .apply()
    }
}

fun normalizePcServer(value: String): String {
    val trimmed = value.trim().trimEnd('/')
    if (trimmed.isEmpty()) throw PcSyncException("请填写 PC 主库地址")
    val withScheme = if (trimmed.startsWith("http://", true) || trimmed.startsWith("https://", true)) trimmed else "http://$trimmed"
    val url = try { URL(withScheme) } catch (error: Exception) { throw PcSyncException("PC 主库地址无效") }
    if (url.protocol != "http" && url.protocol != "https") throw PcSyncException("只支持 http 或 https 地址")
    if (url.host.isNullOrBlank()) throw PcSyncException("PC 主库地址无效")
    return withScheme.trimEnd('/')
}

private fun md5Hex(text: String): String {
    val bytes = MessageDigest.getInstance("MD5").digest(text.toByteArray(Charsets.UTF_8))
    return bytes.joinToString("") { "%02x".format(it) }
}

private fun sha256Hex(text: String): String {
    val bytes = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
    return bytes.joinToString("") { "%02x".format(it) }
}

/** Minimal Subsonic/Navidrome client. Passwords are never put in a URL. */
class SubsonicClient(config: PcServerConfig) {
    private val server = normalizePcServer(config.server)
    private val username = config.username
    private val salt = "breeze" + System.currentTimeMillis().toString(16)
    private val token = md5Hex(config.password + salt)

    fun endpoint(view: String, parameters: Map<String, String> = emptyMap()): String {
        val query = ArrayList<String>()
        query += "u=${enc(username)}"
        query += "t=$token"
        query += "s=${enc(salt)}"
        query += "v=1.16.1"
        query += "c=BreezeMusic"
        query += "f=json"
        for ((key, value) in parameters) query += "${enc(key)}=${enc(value)}"
        return "$server/rest/$view?${query.joinToString("&")}"
    }

    private fun enc(value: String): String = URLEncoder.encode(value, "UTF-8")

    private fun requestJson(
        view: String,
        parameters: Map<String, String> = emptyMap(),
        connectTimeoutMs: Int = 8_000,
        readTimeoutMs: Int = 25_000,
    ): JSONObject {
        val address = endpoint(view, parameters)
        val connection = URL(address).openConnection() as HttpURLConnection
        connection.connectTimeout = connectTimeoutMs
        connection.readTimeout = readTimeoutMs
        connection.requestMethod = "GET"
        connection.setRequestProperty("Accept", "application/json")
        connection.setRequestProperty("User-Agent", "BreezeMusic/0.1")
        try {
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (status !in 200..299) throw PcSyncException("服务器返回 HTTP $status")
            val root = try { JSONObject(text) } catch (error: Exception) { throw PcSyncException("服务器没有返回有效的 Subsonic JSON") }
            val response = root.optJSONObject("subsonic-response") ?: throw PcSyncException("不是 Subsonic/Navidrome 服务响应")
            if (response.optString("status") != "ok") {
                val message = response.optJSONObject("error")?.optString("message").orEmpty()
                throw PcSyncException(message.ifEmpty { "PC 主库拒绝了登录，请检查用户名和密码" })
            }
            return response
        } catch (error: PcSyncException) {
            throw error
        } catch (error: Exception) {
            throw PcSyncException("连接 PC 主库失败：${error.message ?: "请检查是否连接同一 Wi‑Fi、地址和端口是否正确"}")
        } finally {
            connection.disconnect()
        }
    }

    fun ping(connectTimeoutMs: Int = 8_000, readTimeoutMs: Int = 25_000): PcServerInfo {
        val response = requestJson(
            "ping.view",
            connectTimeoutMs = connectTimeoutMs,
            readTimeoutMs = readTimeoutMs,
        )
        return PcServerInfo(
            type = response.optString("type", "navidrome"),
            serverVersion = response.optString("serverVersion", ""),
        )
    }

    /** Subsonic search3 with an empty query enumerates the whole indexed library in pages. */
    fun fetchAllSongs(pageSize: Int = 500): List<PcTrack> {
        val tracks = ArrayList<PcTrack>()
        var offset = 0
        while (true) {
            val response = requestJson(
                "search3.view",
                mapOf(
                    "query" to "",
                    "songCount" to pageSize.toString(),
                    "songOffset" to offset.toString(),
                    "albumCount" to "0",
                    "artistCount" to "0",
                ),
            )
            val songs = response.optJSONObject("searchResult3")?.optJSONArray("song")
            if (songs == null) break
            for (index in 0 until songs.length()) {
                val song = songs.optJSONObject(index) ?: continue
                tracks += PcTrack(
                    id = song.optString("id"),
                    title = song.optString("title").ifBlank { "未知歌曲" },
                    artist = song.optString("artist").ifBlank { "未知歌手" },
                    album = song.optString("album").ifBlank { "未知专辑" },
                    albumId = song.optString("albumId"),
                    artistId = song.optString("artistId"),
                    durationMs = song.optLong("duration") * 1000L,
                    trackNumber = song.optInt("track"),
                    year = song.optInt("year"),
                    suffix = song.optString("suffix"),
                    contentType = song.optString("contentType"),
                    sizeBytes = song.optLong("size"),
                    bitRate = song.optInt("bitRate"),
                    path = song.optString("path"),
                    // OpenSubsonic serializes starred as a timestamp, not a boolean.
                    starred = !song.isNull("starred") && song.optString("starred").isNotEmpty(),
                    coverArt = song.optString("coverArt"),
                )
            }
            if (songs.length() < pageSize) break
            offset += songs.length()
            if (offset > 200_000) break
        }
        return tracks
    }

    /** Fetch playlists and their ordered song ids from the hub. */
    fun fetchPlaylists(): List<PcPlaylist> {
        val response = requestJson("getPlaylists.view")
        val summaries = response.optJSONObject("playlists")?.optJSONArray("playlist") ?: return emptyList()
        val result = ArrayList<PcPlaylist>()
        for (index in 0 until summaries.length()) {
            val summary = summaries.optJSONObject(index) ?: continue
            val id = summary.optString("id")
            if (id.isEmpty()) continue
            val detail = requestJson("getPlaylist.view", mapOf("id" to id)).optJSONObject("playlist") ?: summary
            val entries = detail.optJSONArray("entry")
            val songIds = ArrayList<String>()
            if (entries != null) {
                for (entryIndex in 0 until entries.length()) {
                    val songId = entries.optJSONObject(entryIndex)?.optString("id").orEmpty()
                    if (songId.isNotEmpty()) songIds += songId
                }
            }
            result += PcPlaylist(
                id = id,
                name = detail.optString("name").ifBlank { "未命名歌单" },
                songCount = songIds.size,
                songIds = songIds,
                changed = detail.optString("changed"),
            )
        }
        return result
    }

    fun addSongToPlaylist(playlistId: String, songId: String) {
        requestJson("updatePlaylist.view", mapOf("playlistId" to playlistId, "songIdToAdd" to songId))
    }

    fun removeSongFromPlaylist(playlistId: String, songId: String) {
        // Navidrome follows the classic Subsonic API here: removal is by
        // current playlist index, not by song id. songIdToRemove is silently
        // ignored by Navidrome 0.65, so resolve the position first.
        val playlist = fetchPlaylists().firstOrNull { it.id == playlistId }
            ?: throw IllegalStateException("歌单不存在或已被删除")
        val index = playlist.songIds.indexOf(songId)
        if (index < 0) return
        requestJson("updatePlaylist.view", mapOf("playlistId" to playlistId, "songIndexToRemove" to index.toString()))
    }

    fun createPlaylist(name: String, firstSongId: String) {
        requestJson("createPlaylist.view", mapOf("name" to name, "songId" to firstSongId))
    }

    fun renamePlaylist(playlistId: String, name: String) {
        requestJson("updatePlaylist.view", mapOf("playlistId" to playlistId, "name" to name))
    }

    fun deletePlaylist(playlistId: String) {
        requestJson("deletePlaylist.view", mapOf("id" to playlistId))
    }

    fun streamUrl(songId: String, maxBitRate: Int = 0): String = endpoint(
        "stream.view",
        buildMap {
            put("id", songId)
            // The phone's ExoPlayer supports FLAC/MP3 directly. Asking for the
            // original bytes also works before FFmpeg is installed on the hub.
            put("format", "raw")
            if (maxBitRate > 0) put("maxBitRate", maxBitRate.toString())
        },
    )

    fun setStarred(songId: String, starred: Boolean) {
        requestJson(if (starred) "star.view" else "unstar.view", mapOf("id" to songId))
    }
}

object PcSync {
    fun test(config: PcServerConfig): PcServerInfo = SubsonicClient(config).ping()

    /**
     * Quick reachability check for playback source selection. On cellular the
     * LAN Subsonic address can be unreachable, so callers must not hand PC
     * stream URLs to ExoPlayer without first knowing the host is usable.
     * Returns false for both a network error and an authentication error.
     */
    fun isReachable(config: PcServerConfig, timeoutMs: Int = 2_500): Boolean = try {
        SubsonicClient(config).ping(connectTimeoutMs = timeoutMs, readTimeoutMs = timeoutMs)
        true
    } catch (_: Exception) {
        false
    }

    fun sync(context: Context, config: PcServerConfig): List<PcTrack> {
        val client = SubsonicClient(config)
        client.ping()
        val tracks = client.fetchAllSongs()
        val database = LibraryDatabase(context.applicationContext)
        database.replaceRemoteTracks(tracks)
        PcPreferences.markSynced(context.applicationContext, tracks.size)
        // Return the joined view so existing offline-file markers survive a
        // catalog refresh in the in-memory UI state.
        return database.readRemoteTracks()
    }

    fun fetchPlaylists(config: PcServerConfig): List<PcPlaylist> =
        SubsonicClient(config).fetchPlaylists()

    fun addSongToPlaylist(config: PcServerConfig, playlistId: String, songId: String): List<PcPlaylist> {
        val client = SubsonicClient(config)
        client.addSongToPlaylist(playlistId, songId)
        return client.fetchPlaylists()
    }

    fun createPlaylistWithSong(config: PcServerConfig, name: String, songId: String): List<PcPlaylist> {
        val client = SubsonicClient(config)
        client.createPlaylist(name, songId)
        return client.fetchPlaylists()
    }

    fun renamePlaylist(config: PcServerConfig, playlistId: String, name: String): List<PcPlaylist> {
        val client = SubsonicClient(config)
        client.renamePlaylist(playlistId, name)
        return client.fetchPlaylists()
    }

    fun removeSongFromPlaylist(config: PcServerConfig, playlistId: String, songId: String): List<PcPlaylist> {
        val client = SubsonicClient(config)
        client.removeSongFromPlaylist(playlistId, songId)
        return client.fetchPlaylists()
    }

    fun deletePlaylist(config: PcServerConfig, playlistId: String): List<PcPlaylist> {
        val client = SubsonicClient(config)
        client.deletePlaylist(playlistId)
        return client.fetchPlaylists()
    }

    private fun hubRequest(
        config: PcServerConfig,
        pathAndQuery: String,
        method: String = "GET",
        body: JSONObject? = null,
    ): JSONObject {
        val base = URL(normalizePcServer(config.server))
        val connection = URL("${base.protocol}://${base.host}:4534$pathAndQuery").openConnection() as HttpURLConnection
        connection.connectTimeout = 10_000
        connection.readTimeout = 150_000
        connection.requestMethod = method
        connection.setRequestProperty("x-breeze-upload", sha256Hex(config.password + "breeze-upload-v1"))
        if (body != null) {
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json; charset=UTF-8")
        }
        try {
            if (body != null) connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val status = connection.responseCode
            val text = (if (status in 200..299) connection.inputStream else connection.errorStream)
                ?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            val json = try { JSONObject(text) } catch (error: Exception) { JSONObject() }
            if (status !in 200..299 || !json.optBoolean("ok")) {
                throw PcSyncException(json.optString("error").ifEmpty { "PC Hub 请求失败（HTTP $status）" })
            }
            return json
        } finally {
            connection.disconnect()
        }
    }

    fun fetchOnlinePlaylists(config: PcServerConfig, provider: String): List<OnlinePlaylistSummary> {
        val json = hubRequest(config, "/online/playlists?provider=" + URLEncoder.encode(provider, "UTF-8"))
        val rows = json.optJSONArray("playlists") ?: JSONArray()
        val result = ArrayList<OnlinePlaylistSummary>()
        for (index in 0 until rows.length()) {
            val row = rows.optJSONObject(index) ?: continue
            val id = row.optString("id")
            if (id.isEmpty()) continue
            result += OnlinePlaylistSummary(
                provider = row.optString("provider").ifEmpty { provider },
                id = id,
                name = row.optString("name").ifBlank { "未命名歌单" },
                trackCount = row.optInt("trackCount"),
                creator = row.optString("creator"),
                isOwned = row.optBoolean("isOwned"),
                isLike = row.optBoolean("isLike"),
            )
        }
        return result
    }

    fun fetchOnlinePlaylist(config: PcServerConfig, provider: String, playlistId: String): OnlinePlaylistDetail {
        val json = hubRequest(
            config,
            "/online/playlist?provider=" + URLEncoder.encode(provider, "UTF-8") + "&id=" + URLEncoder.encode(playlistId, "UTF-8"),
        )
        val playlist = json.optJSONObject("playlist") ?: JSONObject()
        val rows = playlist.optJSONArray("songs") ?: JSONArray()
        val songs = ArrayList<OnlineSong>()
        for (index in 0 until rows.length()) {
            val row = rows.optJSONObject(index) ?: continue
            songs += OnlineSong(
                provider = row.optString("provider").ifEmpty { provider },
                id = row.optString("id"),
                title = row.optString("title").ifBlank { "未命名歌曲" },
                artist = row.optString("artist").ifBlank { "未知歌手" },
                album = row.optString("album"),
                durationMs = row.optLong("durationMs"),
                coverUrl = row.optString("coverUrl"),
                externalUrl = row.optString("externalUrl"),
            )
        }
        return OnlinePlaylistDetail(
            provider = playlist.optString("provider").ifEmpty { provider },
            id = playlist.optString("id").ifEmpty { playlistId },
            name = playlist.optString("name").ifBlank { "未命名歌单" },
            trackCount = playlist.optInt("trackCount", songs.size),
            songs = songs,
            truncated = playlist.optBoolean("truncated"),
        )
    }

    /**
     * Ask the PC plugin to match an online playlist against local Navidrome
     * tracks and create a real local playlist from the matches. Missing tracks
     * are reported, never downloaded or fabricated locally.
     */
    fun importOnlinePlaylist(config: PcServerConfig, provider: String, playlistId: String, name: String = ""): OnlineImportResult {
        val json = hubRequest(
            config,
            "/online/import?provider=" + URLEncoder.encode(provider, "UTF-8") +
                "&id=" + URLEncoder.encode(playlistId, "UTF-8") +
                if (name.isBlank()) "" else "&name=" + URLEncoder.encode(name.trim(), "UTF-8"),
            method = "POST",
        )
        val titles = ArrayList<String>()
        val unmatched = json.optJSONArray("unmatched") ?: JSONArray()
        for (index in 0 until unmatched.length()) {
            val row = unmatched.optJSONObject(index)
            titles += row?.optString("title").orEmpty().ifBlank { "未知曲目" }
        }
        return OnlineImportResult(
            imported = json.optBoolean("imported"),
            reason = json.optString("reason"),
            sourceName = json.optString("sourceName"),
            playlistId = json.optString("playlistId"),
            playlistName = json.optString("playlistName"),
            total = json.optInt("total"),
            matchedCount = json.optInt("matchedCount"),
            unmatchedCount = json.optInt("unmatchedCount"),
            unmatchedTitles = titles,
        )
    }

    private fun bigPlaylistSong(row: JSONObject): BigPlaylistSong = BigPlaylistSong(
        key = row.optString("key"),
        provider = row.optString("provider"),
        id = row.optString("id"),
        title = row.optString("title").ifBlank { "未命名歌曲" },
        artist = row.optString("artist").ifBlank { "未知歌手" },
        album = row.optString("album"),
        durationMs = row.optLong("durationMs"),
        coverUrl = row.optString("coverUrl"),
        externalUrl = row.optString("externalUrl"),
        alternates = row.optJSONArray("alternates")?.let { rows ->
            val list = ArrayList<OnlineSong>()
            for (index in 0 until rows.length()) {
                val alt = rows.optJSONObject(index) ?: continue
                val provider = alt.optString("provider")
                val id = alt.optString("id")
                if (provider.isBlank() || id.isBlank()) continue
                list += OnlineSong(
                    provider = provider,
                    id = id,
                    title = alt.optString("title").ifBlank { "未命名歌曲" },
                    artist = alt.optString("artist").ifBlank { "未知歌手" },
                    album = alt.optString("album"),
                    durationMs = alt.optLong("durationMs"),
                    coverUrl = alt.optString("coverUrl"),
                    externalUrl = alt.optString("externalUrl"),
                )
            }
            list
        } ?: emptyList(),
    )

    private fun bigPlaylist(row: JSONObject): BigPlaylist {
        val rows = row.optJSONArray("songs") ?: JSONArray()
        val songs = ArrayList<BigPlaylistSong>()
        for (index in 0 until rows.length()) {
            val song = rows.optJSONObject(index) ?: continue
            songs += bigPlaylistSong(song)
        }
        return BigPlaylist(
            id = row.optString("id"),
            name = row.optString("name").ifBlank { "未命名大歌单" },
            songs = songs,
            updatedAt = row.optLong("updatedAt"),
        )
    }

    fun fetchBigPlaylists(config: PcServerConfig): List<BigPlaylistSummary> {
        val rows = hubRequest(config, "/big-playlists").optJSONArray("playlists") ?: JSONArray()
        val result = ArrayList<BigPlaylistSummary>()
        for (index in 0 until rows.length()) {
            val row = rows.optJSONObject(index) ?: continue
            val id = row.optString("id")
            if (id.isEmpty()) continue
            result += BigPlaylistSummary(
                id = id,
                name = row.optString("name").ifBlank { "未命名大歌单" },
                songCount = row.optInt("songCount"),
                updatedAt = row.optLong("updatedAt"),
            )
        }
        return result
    }

    fun fetchBigPlaylist(config: PcServerConfig, playlistId: String): BigPlaylist {
        val json = hubRequest(
            config,
            "/big-playlist?id=" + URLEncoder.encode(playlistId, "UTF-8"),
        )
        return bigPlaylist(json.optJSONObject("playlist") ?: JSONObject())
    }

    fun addSongToBigPlaylist(
        config: PcServerConfig,
        playlistId: String,
        song: OnlineSong,
    ): BigPlaylistChange {
        val row = JSONObject()
            .put("provider", song.provider)
            .put("id", song.id)
            .put("title", song.title)
            .put("artist", song.artist)
            .put("album", song.album)
            .put("durationMs", song.durationMs)
            .put("coverUrl", song.coverUrl)
            .put("externalUrl", song.externalUrl)
        val body = JSONObject()
            .put("id", playlistId)
            .put("songs", JSONArray().put(row))
        val json = hubRequest(config, "/big-playlist/songs/add", "POST", body)
        return BigPlaylistChange(
            playlist = bigPlaylist(json.optJSONObject("playlist") ?: JSONObject()),
            added = json.optInt("added"),
            duplicates = json.optInt("duplicates"),
            merged = json.optInt("merged"),
        )
    }

    fun removeSongFromBigPlaylist(
        config: PcServerConfig,
        playlistId: String,
        songKey: String,
    ): BigPlaylistChange {
        val body = JSONObject()
            .put("id", playlistId)
            .put("keys", JSONArray().put(songKey))
        val json = hubRequest(config, "/big-playlist/songs/remove", "POST", body)
        return BigPlaylistChange(
            playlist = bigPlaylist(json.optJSONObject("playlist") ?: JSONObject()),
            removed = json.optInt("removed"),
        )
    }

    fun fetchLatestApp(config: PcServerConfig): AppUpdateInfo {
        val json = hubRequest(config, "/app/latest.json")
        val versionCode = json.optInt("versionCode", -1)
        val versionName = json.optString("versionName")
        val sha256 = json.optString("sha256").lowercase()
        val size = json.optLong("size", -1)
        if (versionCode <= 0 || versionName.isBlank() || !sha256.matches(Regex("[0-9a-f]{64}")) || size <= 0) {
            throw PcSyncException("PC 返回的更新清单不完整")
        }
        return AppUpdateInfo(
            versionCode = versionCode,
            versionName = versionName,
            sha256 = sha256,
            size = size,
            notes = json.optString("notes"),
        )
    }

    private fun fileSha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().buffered().use { input ->
            val buffer = ByteArray(128 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                digest.update(buffer, 0, read)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    /**
     * Download a newer signed APK from the authenticated PC Hub and verify its
     * size and SHA-256 before exposing it to the PackageInstaller session.
     */
    fun downloadAppUpdate(context: Context, config: PcServerConfig, info: AppUpdateInfo): File {
        val directory = File(context.cacheDir, "updates").apply { mkdirs() }
        val target = File(directory, "shiyinku-${info.versionCode}.apk")
        if (target.length() == info.size && fileSha256(target) == info.sha256) return target
        val part = File(directory, "shiyinku-${info.versionCode}.apk.part")
        part.delete()
        val base = URL(normalizePcServer(config.server))
        val connection = URL("${base.protocol}://${base.host}:4534/app/apk").openConnection() as HttpURLConnection
        connection.connectTimeout = 10_000
        connection.readTimeout = 300_000
        connection.setRequestProperty("x-breeze-upload", sha256Hex(config.password + "breeze-upload-v1"))
        try {
            val status = connection.responseCode
            if (status != HttpURLConnection.HTTP_OK) throw PcSyncException("下载 APK 失败（HTTP $status）")
            val digest = MessageDigest.getInstance("SHA-256")
            var total = 0L
            connection.inputStream.use { input ->
                part.outputStream().buffered().use { output ->
                    val buffer = ByteArray(128 * 1024)
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        output.write(buffer, 0, read)
                        digest.update(buffer, 0, read)
                        total += read
                    }
                }
            }
            val actual = digest.digest().joinToString("") { "%02x".format(it) }
            if (total != info.size) throw PcSyncException("更新包大小不匹配（得到 $total，应为 ${info.size}）")
            if (actual != info.sha256) throw PcSyncException("更新包 SHA-256 校验失败，已丢弃下载文件")
            if (target.exists()) target.delete()
            if (!part.renameTo(target)) throw PcSyncException("无法保存更新包")
            return target
        } catch (error: PcSyncException) {
            part.delete()
            throw error
        } catch (error: Exception) {
            part.delete()
            throw PcSyncException("下载更新失败：${error.message ?: "网络中断"}")
        } finally {
            connection.disconnect()
        }
    }

    fun streamUrl(context: Context, songId: String): String? {
        val config = PcPreferences.read(context) ?: return null
        return SubsonicClient(config).streamUrl(songId)
    }

    fun setStarred(context: Context, config: PcServerConfig, songId: String, starred: Boolean): List<PcTrack> {
        SubsonicClient(config).setStarred(songId, starred)
        val app = context.applicationContext
        LibraryDatabase(app).setRemoteStarred(songId, starred)
        return LibraryDatabase(app).readRemoteTracks()
    }

    /**
     * Download the original bytes to app-private storage. The file is not
     * placed in the public Music collection, so a library rescan cannot
     * mistake it for a second, phone-local copy.
     */
    fun download(context: Context, config: PcServerConfig, track: PcTrack): PcTrack {
        val app = context.applicationContext
        val directory = File(app.getExternalFilesDir(Environment.DIRECTORY_MUSIC) ?: File(app.filesDir, "music"), "offline")
        if (!directory.exists()) directory.mkdirs()
        val suffix = track.suffix.takeIf { it.matches(Regex("[A-Za-z0-9]{1,8}")) } ?: "audio"
        val safeId = track.id.replace(Regex("[^A-Za-z0-9._-]"), "_")
        val target = File(directory, "$safeId.$suffix")
        val part = File(directory, "$safeId.part")
        val client = SubsonicClient(config)
        val address = client.endpoint("download.view", mapOf("id" to track.id))
        val connection = URL(address).openConnection() as HttpURLConnection
        connection.connectTimeout = 10_000
        connection.readTimeout = 60_000
        connection.setRequestProperty("User-Agent", "BreezeMusic/0.1")
        try {
            val status = connection.responseCode
            if (status !in 200..299) throw PcSyncException("下载“${track.title}”失败：HTTP $status")
            var total = 0L
            connection.inputStream.use { input ->
                part.outputStream().buffered().use { output ->
                    val buffer = ByteArray(128 * 1024)
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        output.write(buffer, 0, read)
                        total += read
                    }
                }
            }
            if (total <= 0L) throw PcSyncException("下载“${track.title}”得到空文件")
            if (track.sizeBytes > 0 && total != track.sizeBytes) {
                throw PcSyncException("下载“${track.title}”大小不匹配（得到 $total，应为 ${track.sizeBytes}）")
            }
            if (target.exists()) target.delete()
            if (!part.renameTo(target)) throw PcSyncException("无法保存离线文件")
            val at = System.currentTimeMillis()
            LibraryDatabase(app).markOffline(track.id, target.absolutePath, total, at)
            return track.copy(offlinePath = target.absolutePath, offlineSize = total, offlineAt = at)
        } catch (error: PcSyncException) {
            part.delete()
            throw error
        } catch (error: Exception) {
            part.delete()
            throw PcSyncException("下载“${track.title}”失败：${error.message ?: "网络中断"}")
        } finally {
            connection.disconnect()
        }
    }

    private fun audioExtension(mimeType: String): String = when (mimeType.lowercase()) {
        "audio/mpeg", "audio/mp3" -> "mp3"
        "audio/flac", "audio/x-flac" -> "flac"
        "audio/mp4", "audio/x-m4a", "audio/m4a" -> "m4a"
        "audio/aac" -> "aac"
        "audio/wav", "audio/x-wav", "audio/wave" -> "wav"
        "audio/ogg" -> "ogg"
        "audio/opus" -> "opus"
        "audio/webm" -> "webm"
        else -> "mp3"
    }

    /**
     * Send a phone-created audio file to the hub's authenticated upload inbox.
     * The companion service places it in the Navidrome library folder and waits
     * for the scan, so an immediate PcSync.sync sees the new track.
     */
    fun upload(context: Context, config: PcServerConfig, track: Track): Boolean {
        val base = URL(normalizePcServer(config.server))
        val upload = URL("${base.protocol}://${base.host}:4534/upload?name=" + URLEncoder.encode("${track.title}.${audioExtension(track.mimeType)}", "UTF-8"))
        val token = sha256Hex(config.password + "breeze-upload-v1")
        val connection = upload.openConnection() as HttpURLConnection
        connection.connectTimeout = 10_000
        connection.readTimeout = 90_000
        connection.requestMethod = "POST"
        connection.doOutput = true
        connection.setChunkedStreamingMode(131_072)
        connection.setRequestProperty("x-breeze-upload", token)
        connection.setRequestProperty("Content-Type", track.mimeType.ifBlank { "application/octet-stream" })
        try {
            connection.outputStream.buffered().use { output ->
                val input = context.contentResolver.openInputStream(Uri.parse(track.uri))
                    ?: throw PcSyncException("无法读取本机音频“${track.title}”")
                input.use { source -> source.copyTo(output, 131_072) }
            }
            val status = connection.responseCode
            val text = (if (status in 200..299) connection.inputStream else connection.errorStream)
                ?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            val json = try { JSONObject(text) } catch (error: Exception) { JSONObject() }
            if (status == 401) throw PcSyncException("PC 上传服务拒绝凭据；请确认 PC 端上传服务使用同一个管理员密码配置")
            if (status !in 200..299 || !json.optBoolean("ok")) {
                throw PcSyncException("上传“${track.title}”失败：${json.optString("error").ifEmpty { "PC 上传服务返回 HTTP $status" }}")
            }
            return json.optBoolean("scanCompleted")
        } catch (error: PcSyncException) {
            throw error
        } catch (error: Exception) {
            throw PcSyncException("上传“${track.title}”失败：${error.message ?: "请确认 PC 在线、处于同一 Wi‑Fi 且上传端口 4534 已放行"}")
        } finally {
            connection.disconnect()
        }
    }
}

class PcSyncWorker(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val config = PcPreferences.read(applicationContext) ?: return@withContext Result.success()
        try {
            val tracks = PcSync.sync(applicationContext, config)
            Result.success(androidx.work.workDataOf("tracks" to tracks.size))
        } catch (error: Exception) {
            if (runAttemptCount < 3) Result.retry() else Result.failure()
        }
    }

    companion object {
        const val UNIQUE_NAME = "pc_library_periodic_sync"

        fun schedule(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.UNMETERED)
                .build()
            val request = PeriodicWorkRequestBuilder<PcSyncWorker>(12, TimeUnit.HOURS, 1, TimeUnit.HOURS)
                .setConstraints(constraints)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                UNIQUE_NAME,
                ExistingPeriodicWorkPolicy.UPDATE,
                request,
            )
        }

        fun cancel(context: Context) {
            WorkManager.getInstance(context).cancelUniqueWork(UNIQUE_NAME)
        }
    }
}
