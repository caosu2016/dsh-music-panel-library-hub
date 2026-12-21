package com.breezeshaw.musiclibrary

import android.content.Context
import androidx.media3.common.Player

/**
 * The three queue modes exposed in the player. "顺序播放" deliberately stops
 * after the last song (rather than wrapping around); only 单曲循环 repeats.
 */
enum class PlaybackMode(val label: String, val description: String) {
    SEQUENTIAL("顺序播放", "按歌单顺序播放，播完最后一首后停止"),
    REPEAT_ONE("单曲循环", "当前歌曲循环播放"),
    SHUFFLE("随机播放", "按随机顺序循环播放");

    fun next(): PlaybackMode = entries[(ordinal + 1) % entries.size]

    companion object {
        fun fromStored(value: String?): PlaybackMode =
            entries.firstOrNull { it.name == value } ?: SEQUENTIAL
    }
}

object PlaybackModeStore {
    private const val FILE = "playback_mode"
    private const val KEY = "mode"

    fun read(context: Context): PlaybackMode = PlaybackMode.fromStored(
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString(KEY, null),
    )

    fun save(context: Context, mode: PlaybackMode) {
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putString(KEY, mode.name).apply()
    }
}

enum class SleepTimerOption(val label: String, val durationMs: Long? = null) {
    OFF("关闭"),
    MIN_15("15 分钟后", 15L * 60 * 1000),
    MIN_30("30 分钟后", 30L * 60 * 1000),
    MIN_60("60 分钟后", 60L * 60 * 1000),
    END_OF_TRACK("播完当前曲"),
}

internal data class PlaybackModeConfig(val repeatMode: Int, val shuffleEnabled: Boolean)

internal fun PlaybackMode.media3Config(): PlaybackModeConfig = when (this) {
    PlaybackMode.SEQUENTIAL -> PlaybackModeConfig(Player.REPEAT_MODE_OFF, false)
    PlaybackMode.REPEAT_ONE -> PlaybackModeConfig(Player.REPEAT_MODE_ONE, false)
    // Repeat-all keeps the whole shuffled order reachable, including tracks
    // that precede the current song in Media3's shuffle order.
    PlaybackMode.SHUFFLE -> PlaybackModeConfig(Player.REPEAT_MODE_ALL, true)
}

/** Map the user's mode to Media3's two independent knobs. */
internal fun Player.applyPlaybackMode(mode: PlaybackMode) {
    val config = mode.media3Config()
    repeatMode = config.repeatMode
    shuffleModeEnabled = config.shuffleEnabled
}
