package com.breezeshaw.musiclibrary

import android.annotation.SuppressLint
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import com.breezeshaw.musiclibrary.data.NeteaseSessionStore

/**
 * Same-device NetEase login: the official login page is shown in an in-App
 * WebView, so the user can use the phone number/SMS form on this phone.
 * Only the official site's WebView cookie is read after login.
 */
class NeteaseWebLoginActivity : ComponentActivity() {
    private lateinit var webView: WebView
    private val handler = Handler(Looper.getMainLooper())
    private var loginSaved = false
    private var loadStarted = false

    private val checkCookie = object : Runnable {
        override fun run() {
            if (!loadStarted || loginSaved || isFinishing) return
            val cookie = CookieManager.getInstance().getCookie("https://music.163.com").orEmpty()
            if (cookie.contains("MUSIC_U=")) {
                loginSaved = true
                CookieManager.getInstance().flush()
                NeteaseSessionStore.save(applicationContext, cookie)
                setResult(RESULT_OK)
                Toast.makeText(applicationContext, "网易云登录已保存", Toast.LENGTH_SHORT).show()
                finish()
                return
            }
            handler.postDelayed(this, 1000)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        CookieManager.getInstance().setAcceptCookie(true)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.WHITE)
            fitsSystemWindows = true
        }
        val top = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(42, 24, 24, 12)
            gravity = android.view.Gravity.CENTER_VERTICAL
        }
        top.addView(TextView(this).apply {
            text = "网易云音乐官网登录"
            textSize = 22f
            setTextColor(Color.BLACK)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        top.addView(Button(this).apply {
            text = "取消"
            setOnClickListener { finish() }
        })
        root.addView(top)
        root.addView(TextView(this).apply {
            text = "在下方网易云官方页面用手机号/验证码或账号登录。登录成功会自动保存并返回独乐库。"
            textSize = 14f
            setTextColor(Color.DKGRAY)
            setPadding(42, 4, 42, 14)
        })
        webView = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.javaScriptCanOpenWindowsAutomatically = false
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val scheme = request?.url?.scheme
                    return scheme != "https" && scheme != "http"
                }
            }
        }
        root.addView(webView)
        setContentView(root)
        // An explicit login/re-login must not immediately reuse an old WebView
        // cookie. The encrypted app session stays intact until a fresh login
        // succeeds, so cancelling this screen leaves the previous state alone.
        val cookies = CookieManager.getInstance()
        cookies.removeAllCookies {
            cookies.flush()
            runOnUiThread {
                if (isFinishing) return@runOnUiThread
                webView.loadUrl("https://music.163.com/m/login")
                loadStarted = true
                handler.post(checkCookie)
            }
        }
    }

    override fun onPause() {
        handler.removeCallbacks(checkCookie)
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        if (loadStarted && !loginSaved) handler.post(checkCookie)
    }

    override fun onDestroy() {
        handler.removeCallbacks(checkCookie)
        webView.stopLoading()
        webView.removeAllViews()
        webView.destroy()
        super.onDestroy()
    }
}
