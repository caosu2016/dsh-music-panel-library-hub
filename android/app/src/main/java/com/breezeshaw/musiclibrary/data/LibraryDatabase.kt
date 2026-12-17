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
class LibraryDatabase(context: Context) : SQLiteOpenHelper(context, "breeze_music.db", null, 3) {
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
        createOfflineFiles(db)
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 2) createRemoteTracks(db)
        if (oldVersion < 3) createOfflineFiles(db)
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

    private fun createOfflineFiles(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS offline_files (
                remote_id TEXT PRIMARY KEY,
                path TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                downloaded_at INTEGER NOT NULL
            )
            """.trimIndent(),
        )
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
            SELECT r.remote_id, r.title, r.artist, r.album, r.album_id, r.artist_id, r.duration_ms,
                   r.track_number, r.year, r.suffix, r.content_type, r.size_bytes, r.bit_rate,
                   r.path, r.starred, r.cover_art, o.path, o.size_bytes, o.downloaded_at
            FROM remote_tracks r
            LEFT JOIN offline_files o ON o.remote_id = r.remote_id
            ORDER BY r.artist COLLATE NOCASE, r.album COLLATE NOCASE, r.track_number, r.title COLLATE NOCASE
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
                    offlinePath = if (cursor.isNull(16)) null else cursor.getString(16),
                    offlineSize = if (cursor.isNull(17)) 0L else cursor.getLong(17),
                    offlineAt = if (cursor.isNull(18)) 0L else cursor.getLong(18),
                )
            }
        }
        return tracks
    }

    fun markOffline(remoteId: String, path: String, sizeBytes: Long, downloadedAt: Long) {
        val values = ContentValues(4).apply {
            put("remote_id", remoteId)
            put("path", path)
            put("size_bytes", sizeBytes)
            put("downloaded_at", downloadedAt)
        }
        writableDatabase.insertWithOnConflict("offline_files", null, values, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun setRemoteStarred(remoteId: String, starred: Boolean) {
        val values = ContentValues(1).apply { put("starred", if (starred) 1 else 0) }
        writableDatabase.update("remote_tracks", values, "remote_id = ?", arrayOf(remoteId))
    }

    fun offlineFiles(): Map<String, Pair<String, Long>> {
        val result = HashMap<String, Pair<String, Long>>()
        readableDatabase.rawQuery("SELECT remote_id, path, size_bytes FROM offline_files", null).use { cursor ->
            while (cursor.moveToNext()) result[cursor.getString(0)] = cursor.getString(1) to cursor.getLong(2)
        }
        return result
    }
}
