package com.breezeshaw.musiclibrary

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

@Composable
internal fun UpdateBanner(
    state: LibraryUiState,
    onCheck: () -> Unit,
    onInstall: () -> Unit,
    onDismiss: () -> Unit,
) {
    if (state.updateInfo == null && state.updateMessage == null && state.updateError == null) return
    Surface(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
        shape = androidx.compose.foundation.shape.RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.primaryContainer,
    ) {
        Column(Modifier.padding(12.dp)) {
            state.updateInfo?.let { info ->
                Text("发现新版本 ${info.versionName}", fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onPrimaryContainer)
                if (info.notes.isNotBlank()) {
                    Text(info.notes, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onPrimaryContainer)
                }
            }
            state.updateMessage?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
            state.updateError?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
            if (state.updateDownloading) {
                LinearProgressIndicator(modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
            }
            Row(
                modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (state.updateInfo != null && !state.updateDownloading && state.updateReadyPath == null) {
                    TextButton(onClick = onCheck, enabled = !state.updateChecking) { Text("重新检查/下载") }
                }
                if (state.updateReadyPath != null) {
                    Button(onClick = onInstall) { Text("安装更新") }
                }
                TextButton(onClick = onDismiss) { Text("关闭") }
            }
        }
    }
}
