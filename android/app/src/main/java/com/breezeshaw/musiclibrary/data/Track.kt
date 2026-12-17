package com.breezeshaw.musiclibrary.data

data class Track(
    val mediaId: Long,
    val uri: String,
    val title: String,
    val artist: String,
    val album: String,
    val albumId: Long,
    val durationMs: Long,
    val trackNumber: Int,
    val year: Int,
    val mimeType: String,
    val sizeBytes: Long,
    val dateAddedSeconds: Long,
)

data class LibraryStats(
    val tracks: Int = 0,
    val artists: Int = 0,
    val albums: Int = 0,
    val totalDurationMs: Long = 0,
)

fun List<Track>.stats(): LibraryStats {
    if (isEmpty()) return LibraryStats()
    return LibraryStats(
        tracks = size,
        artists = asSequence().map { it.artist.trim().lowercase() }.filter { it.isNotEmpty() }.distinct().count(),
        albums = asSequence().map { "${it.artist.trim().lowercase()}\u0000${it.album.trim().lowercase()}" }.distinct().count(),
        totalDurationMs = sumOf { it.durationMs },
    )
}

