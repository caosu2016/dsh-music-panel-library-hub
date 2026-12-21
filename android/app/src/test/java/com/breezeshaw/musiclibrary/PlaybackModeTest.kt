package com.breezeshaw.musiclibrary

import androidx.media3.common.Player
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackModeTest {
    @Test
    fun cycleIsSequentialThenRepeatOneThenShuffleThenBack() {
        var mode = PlaybackMode.SEQUENTIAL.next()
        assertEquals(PlaybackMode.REPEAT_ONE, mode)
        mode = mode.next()
        assertEquals(PlaybackMode.SHUFFLE, mode)
        assertEquals(PlaybackMode.SEQUENTIAL, mode.next())
    }

    @Test
    fun unknownOrMissingStoredValueFallsBackToSequential() {
        assertEquals(PlaybackMode.SEQUENTIAL, PlaybackMode.fromStored(null))
        assertEquals(PlaybackMode.SEQUENTIAL, PlaybackMode.fromStored("not-a-mode"))
        assertEquals(PlaybackMode.REPEAT_ONE, PlaybackMode.fromStored(PlaybackMode.REPEAT_ONE.name))
    }

    @Test
    fun media3ConfigsMatchTheThreeProductBehaviours() {
        val sequential = PlaybackMode.SEQUENTIAL.media3Config()
        assertEquals(Player.REPEAT_MODE_OFF, sequential.repeatMode)
        assertFalse(sequential.shuffleEnabled)

        val repeatOne = PlaybackMode.REPEAT_ONE.media3Config()
        assertEquals(Player.REPEAT_MODE_ONE, repeatOne.repeatMode)
        assertFalse(repeatOne.shuffleEnabled)

        val shuffle = PlaybackMode.SHUFFLE.media3Config()
        assertEquals(Player.REPEAT_MODE_ALL, shuffle.repeatMode)
        assertTrue(shuffle.shuffleEnabled)
    }

    @Test
    fun sleepTimerOptionsHaveExpectedDurations() {
        assertEquals(15L * 60 * 1000, SleepTimerOption.MIN_15.durationMs)
        assertEquals(30L * 60 * 1000, SleepTimerOption.MIN_30.durationMs)
        assertEquals(60L * 60 * 1000, SleepTimerOption.MIN_60.durationMs)
        assertEquals(null, SleepTimerOption.OFF.durationMs)
        assertEquals(null, SleepTimerOption.END_OF_TRACK.durationMs)
    }
}
