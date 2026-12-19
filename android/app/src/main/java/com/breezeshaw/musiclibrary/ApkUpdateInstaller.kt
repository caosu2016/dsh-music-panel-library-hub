package com.breezeshaw.musiclibrary

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import java.io.File

/**
 * Hands a verified update APK to Android's PackageInstaller. Installation is
 * never silent for a normally sideloaded app: Android shows its own confirmation.
 */
object ApkUpdateInstaller {
    fun install(activity: Activity, path: String): String? {
        val apk = File(path)
        if (!apk.isFile) return "更新包不存在，请重新检查更新。"
        if (!activity.packageManager.canRequestPackageInstalls()) {
            return try {
                activity.startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${activity.packageName}"),
                    ),
                )
                "请先允许“拾音库”安装应用，返回后再点“安装更新”。"
            } catch (error: Exception) {
                "请在系统设置中允许“拾音库”安装未知来源应用。"
            }
        }
        val installer = activity.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setSize(apk.length())
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setInstallReason(PackageManager.INSTALL_REASON_USER)
        }
        val sessionId = try {
            installer.createSession(params)
        } catch (error: Exception) {
            return "无法创建更新安装会话：${error.message ?: "未知错误"}"
        }
        try {
            installer.openSession(sessionId).use { session ->
                apk.inputStream().use { input ->
                    session.openWrite("base.apk", 0, apk.length()).use { output ->
                        input.copyTo(output, 128 * 1024)
                        session.fsync(output)
                    }
                }
                val result = Intent(activity, UpdateInstallReceiver::class.java)
                    .setAction(UpdateInstallReceiver.ACTION_INSTALL_RESULT)
                    .putExtra("session_id", sessionId)
                val pending = PendingIntent.getBroadcast(
                    activity,
                    sessionId,
                    result,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
                )
                session.commit(pending.intentSender)
            }
            return null
        } catch (error: Exception) {
            try { installer.abandonSession(sessionId) } catch (_: Exception) {}
            return "无法发起更新安装：${error.message ?: "未知错误"}"
        }
    }
}

class UpdateInstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_INSTALL_RESULT) return
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE).orEmpty()
        when (status) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val confirmation = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(Intent.EXTRA_INTENT)
                }
                if (confirmation != null) {
                    confirmation.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    try {
                        context.startActivity(confirmation)
                    } catch (error: Exception) {
                        Toast.makeText(context, "无法打开系统安装确认：${error.message ?: "未知错误"}", Toast.LENGTH_LONG).show()
                    }
                }
            }
            PackageInstaller.STATUS_SUCCESS -> Toast.makeText(context, "更新已安装，请重新打开拾音库。", Toast.LENGTH_LONG).show()
            else -> Toast.makeText(context, "更新安装未完成：${message.ifBlank { "状态 $status" }}", Toast.LENGTH_LONG).show()
        }
    }

    companion object {
        const val ACTION_INSTALL_RESULT = "com.breezeshaw.musiclibrary.UPDATE_INSTALL_RESULT"
    }
}
