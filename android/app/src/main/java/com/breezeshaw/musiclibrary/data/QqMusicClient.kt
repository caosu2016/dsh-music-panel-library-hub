package com.breezeshaw.musiclibrary.data

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class QqStream(val url: String, val filename: String)

/** QQ's public vkey endpoint. Uses the saved web session when present, then falls back to anonymous. */
object QqMusicClient {
    fun songMidFromExternalUrl(url: String): String? =
        url.substringAfterLast('/').substringBefore('?').takeIf { it.matches(Regex("[A-Za-z0-9]+")) }

    private fun parseCookie(cookie: String): Map<String, String> =
        cookie.split(';').mapNotNull { part ->
            val at = part.indexOf('=')
            if (at <= 0) null
            else part.substring(0, at).trim() to part.substring(at + 1).trim()
        }.toMap()

    private fun resolveAnonymous(songMid: String): QqStream = request(songMid, "", "", null)

    private fun request(songMid: String, uin: String, authst: String, cookie: String?): QqStream {
        val comm = JSONObject().put("ct", if (authst.isBlank()) 24 else 19).put("cv", 0).put("uin", uin.ifBlank { "0" }).put("format", "json")
        if (authst.isNotBlank()) comm.put("authst", authst)
        val body = JSONObject()
            .put("comm", comm)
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
                            .put("uin", uin.ifBlank { "0" })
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
        if (!cookie.isNullOrBlank()) connection.setRequestProperty("Cookie", cookie)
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
                throw IllegalStateException("QQ 音乐没有返回完整播放地址（可能需要会员或版权授权）")
            }
            return QqStream(
                url = sip.trimEnd('/') + "/" + purl.trimStart('/'),
                filename = info?.optString("filename").orEmpty(),
            )
        } finally {
            connection.disconnect()
        }
    }

    fun resolveSong(songMid: String, cookie: String? = null): QqStream {
        if (!cookie.isNullOrBlank()) {
            try {
                val values = parseCookie(cookie)
                val loginType = values["login_type"]
                val rawUin = when (loginType) {
                    "2" -> values["wxuin"] ?: values["uin"] ?: values["p_uin"]
                    else -> values["uin"] ?: values["qqmusic_uin"] ?: values["wxuin"] ?: values["p_uin"]
                }
                val uin = rawUin.orEmpty().replace(Regex("[^0-9]"), "").trimStart('0')
                val key = values["qm_keyst"] ?: values["qqmusic_key"] ?: values["music_key"] ?: values["wxskey"].orEmpty()
                if (uin.isNotBlank() && key.isNotBlank()) return request(songMid, uin, key, cookie)
            } catch (_: Exception) {
                // Fall back to the anonymous request for free tracks below.
            }
        }
        return resolveAnonymous(songMid)
    }
}
