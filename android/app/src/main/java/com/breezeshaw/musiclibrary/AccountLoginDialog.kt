package com.breezeshaw.musiclibrary

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/**
 * Account entry that is reachable from every tab and does not depend on the
 * LAN PC. The WebView login pages talk to the official QQ/NetEase sites, so
 * cellular data is enough; only the saved session is stored on this phone.
 */
@Composable
internal fun AccountLoginDialog(
    state: LibraryUiState,
    onDismiss: () -> Unit,
    onOpenNeteaseLogin: () -> Unit,
    onOpenQqLogin: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("手机音乐账号") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(
                    "在这台手机上直接登录，用移动数据也可以，不需要连接 PC 主库或处在同一局域网。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(12.dp))
                MusicAccountStatusRow(
                    providerLabel = "网易云音乐",
                    saved = state.neteaseLoggedIn,
                    onLogin = onOpenNeteaseLogin,
                )
                MusicAccountStatusRow(
                    providerLabel = "QQ 音乐",
                    saved = state.qqLoggedIn,
                    onLogin = onOpenQqLogin,
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    "“已保存登录”只表示手机里存着上次的登录态；平台可能让它提前失效。播放提示需要登录或会员时，直接点“重新登录”。QQ 官方页面若提示风险环境，可改用页面里的 QQ 扫码授权。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        },
        confirmButton = {},
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("关闭") }
        },
    )
}

/**
 * One provider row: a saved-login label never replaces the login action.
 */
@Composable
internal fun MusicAccountStatusRow(
    providerLabel: String,
    saved: Boolean,
    onLogin: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val ui = phoneLoginUi(saved)
    Row(
        modifier = modifier.fillMaxWidth().padding(vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(providerLabel, style = MaterialTheme.typography.titleSmall)
            Text(
                ui.statusLabel,
                style = MaterialTheme.typography.bodySmall,
                color = if (saved) {
                    MaterialTheme.colorScheme.primary
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                },
            )
        }
        TextButton(onClick = onLogin) { Text(ui.actionLabel) }
    }
}
