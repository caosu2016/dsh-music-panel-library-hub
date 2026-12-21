package com.breezeshaw.musiclibrary.data

import org.json.JSONObject
import android.content.Context
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

data class NeteaseStream(
    val url: String,
    val trialOnly: Boolean,
    val bitrate: Int,
    val size: Long,
)

/**
 * Narrow mobile playback POC: the native app resolves a NetEase public stream
 * URL itself and hands it directly to its existing ExoPlayer.
 *
 * This is deliberately limited to freely playable full tracks. A preview-only
 * response is reported, never silently treated as full playback.
 */
object NeteaseClient {
    private const val USER_AGENT = "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36"

    /** Headers needed both for resolving a stream and for downloading its bytes. */
    fun requestHeaders(context: Context): Map<String, String> = buildMap {
        put("User-Agent", USER_AGENT)
        put("Referer", "https://music.163.com/")
        NeteaseSessionStore.read(context)?.takeIf { it.isNotBlank() }?.let { put("Cookie", it) }
    }

    fun resolveSong(context: Context, id: String): NeteaseStream {
        val ids = URLEncoder.encode("[$id]", Charsets.UTF_8.name())
        val connection = URL("https://music.163.com/api/song/enhance/player/url/v1?encodeType=mp3&level=standard&ids=$ids")
            .openConnection() as HttpURLConnection
        connection.connectTimeout = 10_000
        connection.readTimeout = 25_000
        for ((name, value) in requestHeaders(context)) connection.setRequestProperty(name, value)
        try {
            val status = connection.responseCode
            val text = (if (status in 200..299) connection.inputStream else connection.errorStream)
                ?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            val json = try { JSONObject(text) } catch (_: Exception) { JSONObject() }
            val data = json.optJSONArray("data")?.optJSONObject(0)
            val url = data?.optString("url").orEmpty()
            if (status !in 200..299 || json.optInt("code") != 200 || url.isEmpty()) {
                throw IllegalStateException("网易云没有返回可播放地址（可能需要登录或会员）")
            }
            val trial = !data!!.isNull("freeTrialInfo")
            return NeteaseStream(
                url = url,
                trialOnly = trial,
                bitrate = data.optInt("br"),
                size = data.optLong("size"),
            )
        } finally {
            connection.disconnect()
        }
    }
}
