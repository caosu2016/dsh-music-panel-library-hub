package com.breezeshaw.musiclibrary

import org.junit.Assert.assertEquals
import org.junit.Test

class PhoneLoginUiTest {
    @Test
    fun savedLoginStillKeepsTheReLoginAction() {
        val ui = phoneLoginUi(saved = true)

        assertEquals("已保存登录", ui.statusLabel)
        assertEquals("重新登录", ui.actionLabel)
    }

    @Test
    fun missingLoginOffersARegularLogin() {
        val ui = phoneLoginUi(saved = false)

        assertEquals("未登录", ui.statusLabel)
        assertEquals("登录", ui.actionLabel)
    }
}
