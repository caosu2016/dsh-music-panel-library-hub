package com.breezeshaw.musiclibrary.data

import android.content.Context

class LibraryRepository(context: Context) {
    private val scanner = MusicScanner(context)
    private val database = LibraryDatabase(context)

    fun cachedTracks(): List<Track> = database.readAll()
    fun cachedRemoteTracks(): List<PcTrack> = database.readRemoteTracks()

    fun refresh(): List<Track> {
        val tracks = scanner.scan()
        database.replaceAll(tracks)
        return database.readAll()
    }
}
