package com.breezeshaw.musiclibrary.data

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

data class NeteaseQrStart(val key: String, val url: String)
data class NeteaseQrCheck(val code: Int, val message: String, val cookie: String?)

object NeteaseAuthClient {
    private const val USER_AGENT = "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36"

    private fun get(url: String): Pair<Int, String> {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.connectTimeout = 10_000
        connection.readTimeout = 20_000
        connection.setRequestProperty("User-Agent", USER_AGENT)
        connection.setRequestProperty("Referer", "https://music.163.com/")
        try {
            val status = connection.responseCode
            val text = (if (status in 200..299) connection.inputStream else connection.errorStream)
                ?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            return status to text
        } finally {
            connection.disconnect()
        }
    }

    fun requestQr(): NeteaseQrStart {
        val (status, text) = get("https://music.163.com/api/login/qrcode/unikey?type=3")
        val json = JSONObject(text)
        val key = json.optString("unikey")
        if (status !in 200..299 || json.optInt("code") != 200 || key.isBlank()) {
            throw IllegalStateException("网易云没有生成登录二维码")
        }
        return NeteaseQrStart(key, "https://music.163.com/login?codekey=" + URLEncoder.encode(key, "UTF-8"))
    }

    fun checkQr(key: String): NeteaseQrCheck {
        val (status, text) = get(
            "https://music.163.com/api/login/qrcode/client/login?type=3&key=" + URLEncoder.encode(key, "UTF-8"),
        )
        val json = JSONObject(text)
        val cookie = json.optString("cookie").takeIf { it.isNotBlank() }
        return NeteaseQrCheck(
            code = json.optInt("code", if (status in 200..299) 0 else -status),
            message = json.optString("message"),
            cookie = cookie,
        )
    }
}
