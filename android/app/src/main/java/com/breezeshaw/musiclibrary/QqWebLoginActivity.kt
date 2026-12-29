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
import com.breezeshaw.musiclibrary.data.QqSessionStore

/**
 * Same-device QQ Music login. QQ's current web login only offers scan or
 * account/password, so we open the official QQ Music desktop page, trigger
 * its official login dialog, and let the user choose "账密登录".
 */
class QqWebLoginActivity : ComponentActivity() {
    private lateinit var webView: WebView
    private val handler = Handler(Looper.getMainLooper())
    private var loginSaved = false
    private var dialogOpened = false
    private var loadStarted = false

    private val checkCookie = object : Runnable {
        override fun run() {
            if (!loadStarted || loginSaved || isFinishing) return
            val cookie = CookieManager.getInstance().getCookie("https://y.qq.com").orEmpty()
            val hasKey = cookie.contains("qqmusic_key=") || cookie.contains("qm_keyst=")
            val hasUin = cookie.contains("qqmusic_uin=") || cookie.contains("uin=")
            if (hasKey && hasUin) {
                loginSaved = true
                CookieManager.getInstance().flush()
                QqSessionStore.save(applicationContext, cookie)
                setResult(RESULT_OK)
                Toast.makeText(applicationContext, "QQ 音乐登录已保存", Toast.LENGTH_SHORT).show()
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
            setPadding(42, 24, 24, 10)
            gravity = android.view.Gravity.CENTER_VERTICAL
        }
        top.addView(TextView(this).apply {
            text = "QQ 音乐官网登录"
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
            text = "在下方官方登录窗口点「账密登录」，输入 QQ 号和密码并勾选协议。登录成功会自动保存并返回独乐库。QQ 网页登录目前没有短信验证码方式。"
            textSize = 14f
            setTextColor(Color.DKGRAY)
            setPadding(42, 4, 42, 12)
        })
        webView = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.javaScriptCanOpenWindowsAutomatically = false
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.setSupportZoom(true)
            settings.builtInZoomControls = true
            settings.displayZoomControls = false
            // QQ Music's phone page has no account-login entrance; its desktop
            // page exposes the official "账密登录" dialog.
            settings.userAgentString =
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val scheme = request?.url?.scheme
                    return scheme != "https" && scheme != "http"
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    if (!dialogOpened && url?.startsWith("https://y.qq.com") == true) {
                        dialogOpened = true
                        // The official "登录" link opens the QQ/WeChat login dialog.
                        view?.postDelayed({
                            if (!isFinishing) {
                                view.evaluateJavascript(
                                    """(function(){
                                      var tries=0;
                                      var timer=setInterval(function(){
                                        if(document.querySelector('iframe[src*="graph.qq.com"],iframe[src*="open.weixin.qq.com"]')){clearInterval(timer);return;}
                                        var e=document.querySelector('.top_login__link');
                                        if(e)e.click();
                                        if(++tries>=40)clearInterval(timer);
                                      },750);
                                    })()""",
                                    null,
                                )
                            }
                        }, 1500)
                    }
                }
            }
        }
        root.addView(webView)
        setContentView(root)
        // Re-login is a user-triggered fresh login: clear the official site's
        // old WebView cookies first, otherwise the poller can re-save the stale
        // cookie and close before the user gets a chance to authenticate.
        val cookies = CookieManager.getInstance()
        cookies.removeAllCookies {
            cookies.flush()
            runOnUiThread {
                if (isFinishing) return@runOnUiThread
                webView.loadUrl("https://y.qq.com/")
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
