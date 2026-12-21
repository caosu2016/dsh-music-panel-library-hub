package com.breezeshaw.musiclibrary

import com.breezeshaw.musiclibrary.data.OnlineSong
import com.breezeshaw.musiclibrary.data.PcTrack
import com.breezeshaw.musiclibrary.data.Track
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TrackMatchingTest {
    private fun online(title: String, artist: String) = OnlineSong(
        provider = "qq",
        id = "1",
        title = title,
        artist = artist,
        album = "",
        durationMs = 0,
        coverUrl = "",
        externalUrl = "https://y.qq.com/n/ryqq/songDetail/000XFMJL3VYXrh",
    )

    private fun phone(id: Long, title: String, artist: String) = Track(
        mediaId = id,
        uri = "content://media/external/audio/media/$id",
        title = title,
        artist = artist,
        album = "album",
        albumId = 1,
        durationMs = 10000,
        trackNumber = 1,
        year = 0,
        mimeType = "audio/mpeg",
        sizeBytes = 1000,
        dateAddedSeconds = 0,
    )

    private fun pc(id: String, title: String, artist: String) = PcTrack(
        id = id, title = title, artist = artist, album = "album", albumId = "a", artistId = "b",
        durationMs = 10000, trackNumber = 1, year = 0, suffix = "flac", contentType = "audio/flac",
        sizeBytes = 1000, bitRate = 0, path = "/x", starred = false, coverArt = "",
    )

    @Test
    fun titleAndArtistNormalizationToleratesCaseSpacesAndPunctuation() {
        val song = online("It’s  Going Down Now!", "Atlus Sound Team")
        assertEquals(7L, matchPhoneTrack(song, listOf(phone(7, "It's Going Down Now", "atlus sound team")))?.mediaId)
        assertEquals("pc-7", matchPcTrack(song, listOf(pc("pc-7", "Its Going Down Now", "ATLUS SOUND TEAM")))?.id)
    }

    @Test
    fun artistAliasContainingRemoteArtistCanMatch() {
        val song = online("チームの地力", "林友树 / 橘麻美")
        assertEquals(3L, matchPhoneTrack(song, listOf(phone(3, "チームの地力", "林友树 (林ゆうき)")))?.mediaId)
    }

    @Test
    fun mismatchedArtistIsNotSilentlyGuessed() {
        val song = online("wukong", "未知歌手")
        assertNull(matchPhoneTrack(song, listOf(phone(1, "wukong", "Some Artist"))))
        assertNull(matchPcTrack(song, listOf(pc("pc-1", "wukong", "Some Artist"))))
    }
}
