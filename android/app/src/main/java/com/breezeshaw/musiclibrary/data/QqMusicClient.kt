package com.breezeshaw.musiclibrary.data

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class QqStream(val url: String, val filename: String)

/** POC: QQ's public vkey endpoint, only for tracks the anonymous caller may play. */
object QqMusicClient {
    fun songMidFromExternalUrl(url: String): String? =
        url.substringAfterLast('/').substringBefore('?').takeIf { it.matches(Regex("[A-Za-z0-9]+")) }

    fun resolveSong(songMid: String): QqStream {
        val body = JSONObject()
            .put("comm", JSONObject().put("ct", 24).put("cv", 0).put("uin", "0"))
            .put(
                "req_0",
                JSONObject()
                    .put("module", "vkey.GetVkeyServer")
                    .put("method", "CgiGetVkey")
                    .put(
                        "param",
                        JSONObject()
                            .put("guid", "10000")
                            .put("songmid", JSONArray().put(songMid))
                            .put("songtype", JSONArray().put(0))
                            .put("uin", "0")
                            .put("loginflag", 1)
                            .put("platform", "20"),
                    ),
            )
        val connection = URL("https://u.y.qq.com/cgi-bin/musicu.fcg").openConnection() as HttpURLConnection
        connection.connectTimeout = 10_000
        connection.readTimeout = 25_000
        connection.requestMethod = "POST"
        connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/json")
        connection.setRequestProperty("User-Agent", "Mozilla/5.0")
        connection.setRequestProperty("Referer", "https://y.qq.com/")
        try {
            connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val status = connection.responseCode
            val text = (if (status in 200..299) connection.inputStream else connection.errorStream)
                ?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            val json = try { JSONObject(text) } catch (_: Exception) { JSONObject() }
            val data = json.optJSONObject("req_0")?.optJSONObject("data")
            val info = data?.optJSONArray("midurlinfo")?.optJSONObject(0)
            val purl = info?.optString("purl").orEmpty()
            val sip = data?.optJSONArray("sip")?.optString(0).orEmpty()
            if (status !in 200..299 || purl.isBlank() || sip.isBlank()) {
                throw IllegalStateException("QQ 音乐未向未登录请求返回完整播放地址（可能需要登录或会员）")
            }
            return QqStream(
                url = sip.trimEnd('/') + "/" + purl.trimStart('/'),
                filename = info?.optString("filename").orEmpty(),
            )
        } finally {
            connection.disconnect()
        }
    }
}
