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
class LibraryDatabase(context: Context) : SQLiteOpenHelper(context, "breeze_music.db", null, 1) {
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
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // First schema; migrations will be added when the model is versioned.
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
}

