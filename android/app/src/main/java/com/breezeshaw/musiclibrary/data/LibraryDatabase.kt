package com.breezeshaw.musiclibrary.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/**
 * Local catalog on the phone. It is intentionally independent from any platform
 * account: losing access to QQ Music or NetEase must never remove a track entry
 * from the user's own library.
 */
class LibraryDatabase(context: Context) : SQLiteOpenHelper(context, "breeze_music.db", null, 2) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE tracks (
                media_id INTEGER PRIMARY KEY,
                uri TEXT NOT NULL UNIQUE,
                title TEXT NOT NULL,
                artist TEXT NOT NULL,
                album TEXT NOT NULL,
                album_id INTEGER NOT NULL,
                duration_ms INTEGER NOT NULL,
                track_number INTEGER NOT NULL,
                year INTEGER NOT NULL,
                mime_type TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                date_added_seconds INTEGER NOT NULL
            )
            """.trimIndent(),
        )
        db.execSQL("CREATE INDEX tracks_title_idx ON tracks(title COLLATE NOCASE)")
        db.execSQL("CREATE INDEX tracks_artist_idx ON tracks(artist COLLATE NOCASE)")
        createRemoteTracks(db)
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 2) createRemoteTracks(db)
    }

    private fun createRemoteTracks(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS remote_tracks (
                remote_id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                artist TEXT NOT NULL,
                album TEXT NOT NULL,
                album_id TEXT NOT NULL,
                artist_id TEXT NOT NULL,
                duration_ms INTEGER NOT NULL,
                track_number INTEGER NOT NULL,
                year INTEGER NOT NULL,
                suffix TEXT NOT NULL,
                content_type TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                bit_rate INTEGER NOT NULL,
                path TEXT NOT NULL,
                starred INTEGER NOT NULL,
                cover_art TEXT NOT NULL
            )
            """.trimIndent(),
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS remote_tracks_title_idx ON remote_tracks(title COLLATE NOCASE)")
    }

    fun replaceAll(tracks: List<Track>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("tracks", null, null)
            val values = ContentValues(12)
            for (track in tracks) {
                values.clear()
                values.put("media_id", track.mediaId)
                values.put("uri", track.uri)
                values.put("title", track.title)
                values.put("artist", track.artist)
                values.put("album", track.album)
                values.put("album_id", track.albumId)
                values.put("duration_ms", track.durationMs)
                values.put("track_number", track.trackNumber)
                values.put("year", track.year)
                values.put("mime_type", track.mimeType)
                values.put("size_bytes", track.sizeBytes)
                values.put("date_added_seconds", track.dateAddedSeconds)
                db.insertWithOnConflict("tracks", null, values, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun readAll(): List<Track> {
        val tracks = ArrayList<Track>()
        readableDatabase.rawQuery(
            """
            SELECT media_id, uri, title, artist, album, album_id, duration_ms,
                   track_number, year, mime_type, size_bytes, date_added_seconds
            FROM tracks
            ORDER BY title COLLATE NOCASE, artist COLLATE NOCASE
            """.trimIndent(),
            null,
        ).use { cursor ->
            while (cursor.moveToNext()) {
                tracks += Track(
                    mediaId = cursor.getLong(0),
                    uri = cursor.getString(1),
                    title = cursor.getString(2),
                    artist = cursor.getString(3),
                    album = cursor.getString(4),
                    albumId = cursor.getLong(5),
                    durationMs = cursor.getLong(6),
                    trackNumber = cursor.getInt(7),
                    year = cursor.getInt(8),
                    mimeType = cursor.getString(9),
                    sizeBytes = cursor.getLong(10),
                    dateAddedSeconds = cursor.getLong(11),
                )
            }
        }
        return tracks
    }

    fun replaceRemoteTracks(tracks: List<PcTrack>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("remote_tracks", null, null)
            val values = ContentValues(16)
            for (track in tracks) {
                values.clear()
                values.put("remote_id", track.id)
                values.put("title", track.title)
                values.put("artist", track.artist)
                values.put("album", track.album)
                values.put("album_id", track.albumId)
                values.put("artist_id", track.artistId)
                values.put("duration_ms", track.durationMs)
                values.put("track_number", track.trackNumber)
                values.put("year", track.year)
                values.put("suffix", track.suffix)
                values.put("content_type", track.contentType)
                values.put("size_bytes", track.sizeBytes)
                values.put("bit_rate", track.bitRate)
                values.put("path", track.path)
                values.put("starred", if (track.starred) 1 else 0)
                values.put("cover_art", track.coverArt)
                db.insertWithOnConflict("remote_tracks", null, values, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun readRemoteTracks(): List<PcTrack> {
        val tracks = ArrayList<PcTrack>()
        readableDatabase.rawQuery(
            """
            SELECT remote_id, title, artist, album, album_id, artist_id, duration_ms,
                   track_number, year, suffix, content_type, size_bytes, bit_rate,
                   path, starred, cover_art
            FROM remote_tracks
            ORDER BY artist COLLATE NOCASE, album COLLATE NOCASE, track_number, title COLLATE NOCASE
            """.trimIndent(),
            null,
        ).use { cursor ->
            while (cursor.moveToNext()) {
                tracks += PcTrack(
                    id = cursor.getString(0),
                    title = cursor.getString(1),
                    artist = cursor.getString(2),
                    album = cursor.getString(3),
                    albumId = cursor.getString(4),
                    artistId = cursor.getString(5),
                    durationMs = cursor.getLong(6),
                    trackNumber = cursor.getInt(7),
                    year = cursor.getInt(8),
                    suffix = cursor.getString(9),
                    contentType = cursor.getString(10),
                    sizeBytes = cursor.getLong(11),
                    bitRate = cursor.getInt(12),
                    path = cursor.getString(13),
                    starred = cursor.getInt(14) != 0,
                    coverArt = cursor.getString(15),
                )
            }
        }
        return tracks
    }
}
