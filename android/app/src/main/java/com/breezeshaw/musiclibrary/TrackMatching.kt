package com.breezeshaw.musiclibrary

import com.breezeshaw.musiclibrary.data.BigPlaylistSong
import com.breezeshaw.musiclibrary.data.OnlineSong
import com.breezeshaw.musiclibrary.data.PcTrack
import com.breezeshaw.musiclibrary.data.Track

internal fun mediaMatchKey(value: String): String = value.lowercase().filter { it.isLetterOrDigit() }

private fun artistsMatch(songArtist: String, localArtist: String): Boolean {
    val local = mediaMatchKey(localArtist)
    if (local.isEmpty()) return false
    val artists = songArtist.split('/', '、', ';', '&').map(::mediaMatchKey).filter { it.length > 1 }
    return local in artists || artists.any { it.contains(local, true) || local.contains(it, true) }
}

/** Match a remote catalogue entry to a phone MediaStore track (title + compatible artist). */
internal fun matchPhoneTrack(song: OnlineSong, tracks: List<Track>): Track? {
    val title = mediaMatchKey(song.title)
    if (title.isEmpty()) return null
    return tracks.firstOrNull { track ->
        mediaMatchKey(track.title) == title && artistsMatch(song.artist, track.artist)
    }
}

/** Match a remote catalogue entry to a playable file in the local PC library. */
internal fun matchPcTrack(song: OnlineSong, tracks: List<PcTrack>): PcTrack? {
    val title = mediaMatchKey(song.title)
    if (title.isEmpty()) return null
    return tracks.firstOrNull { track ->
        mediaMatchKey(track.title) == title && artistsMatch(song.artist, track.artist)
    }
}

/**
 * Online fallback order for a big-playlist row: its original platform first,
 * then cached cross-platform alternates, without resolving the same source
 * twice when a merged row happens to repeat one.
 */
internal fun bigSongOnlineCandidates(song: BigPlaylistSong): List<OnlineSong> =
    (listOf(song.toOnlineSong()) + song.alternates).distinctBy { it.provider to it.id }
