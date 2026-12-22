package com.breezeshaw.musiclibrary

import com.breezeshaw.musiclibrary.data.BigPlaylistSong
import com.breezeshaw.musiclibrary.data.OnlineSong
import org.junit.Assert.assertEquals
import org.junit.Test

class PlaybackFallbackTest {
    private fun online(provider: String, id: String) = OnlineSong(
        provider = provider,
        id = id,
        title = "Song",
        artist = "Artist",
        album = "",
        durationMs = 0,
        coverUrl = "",
        externalUrl = if (provider == "qq") {
            "https://y.qq.com/n/ryqq/songDetail/000XFMJL3VYXrh"
        } else {
            "https://music.163.com/#/song?id=$id"
        },
    )

    @Test
    fun primaryOnlineSourceIsTriedBeforeAlternatesAndDuplicatesAreDropped() {
        val primary = online("qq", "100")
        val alternate = online("netease", "200")
        val song = BigPlaylistSong(
            key = "qq:100",
            provider = "qq",
            id = "100",
            title = "Song",
            artist = "Artist",
            album = "",
            durationMs = 0,
            coverUrl = "",
            externalUrl = primary.externalUrl,
            alternates = listOf(alternate, primary),
        )

        assertEquals(
            listOf("qq:100", "netease:200"),
            bigSongOnlineCandidates(song).map { "${it.provider}:${it.id}" },
        )
    }

}
