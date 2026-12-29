package com.breezeshaw.musiclibrary

/**
 * Labels for the phone-only music-account entry points.
 *
 * A saved cookie is not proof that the platform still accepts it: QQ and
 * NetEase can invalidate a session after a long time off Wi-Fi or after a
 * network change. The login action must therefore stay available even when a
 * saved session already exists, so the user can always re-authenticate on the
 * phone without reaching the LAN PC.
 */
internal data class PhoneLoginUi(
    val statusLabel: String,
    val actionLabel: String,
)

internal fun phoneLoginUi(saved: Boolean): PhoneLoginUi = PhoneLoginUi(
    statusLabel = if (saved) "已保存登录" else "未登录",
    actionLabel = if (saved) "重新登录" else "登录",
)
