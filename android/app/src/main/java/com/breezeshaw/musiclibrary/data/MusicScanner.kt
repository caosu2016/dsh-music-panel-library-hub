package com.breezeshaw.musiclibrary.data

import android.content.ContentUris
import android.content.Context
import android.provider.MediaStore

/**
 * First import path: the platform audio collection, which covers normal files
 * downloaded to the phone's Music folder. User-picked SAF folders will be added
 * alongside this scanner rather than requesting broad all-files access.
 */
class MusicScanner(private val context: Context) {
    fun scan(): List<Track> {
        val collection = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
        val projection = arrayOf(
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.TITLE,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.ALBUM_ID,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.TRACK,
            MediaStore.Audio.Media.YEAR,
            MediaStore.Audio.Media.MIME_TYPE,
            MediaStore.Audio.Media.SIZE,
            MediaStore.Audio.Media.DATE_ADDED,
        )
        val selection = "${MediaStore.Audio.Media.IS_MUSIC} != 0 AND ${MediaStore.Audio.Media.DURATION} >= ?"
        val tracks = ArrayList<Track>()
        context.contentResolver.query(
            collection,
            projection,
            selection,
            arrayOf("5000"),
            "${MediaStore.Audio.Media.TITLE} COLLATE NOCASE ASC",
        )?.use { cursor ->
            val idIndex = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
            val titleIndex = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE)
            val artistIndex = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST)
            val albumIndex = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM)
            val albumIdIndex = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM_ID)
            val durationIndex = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION)
            val trackIndex = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.TRACK)
            val yearIndex = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.YEAR)
            val mimeIndex = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.MIME_TYPE)
            val sizeIndex = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.SIZE)
            val dateIndex = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DATE_ADDED)
            while (cursor.moveToNext()) {
                val mediaId = cursor.getLong(idIndex)
                val rawTitle = cursor.getString(titleIndex)?.trim().orEmpty()
                val rawArtist = cursor.getString(artistIndex)?.trim().orEmpty()
                val rawAlbum = cursor.getString(albumIndex)?.trim().orEmpty()
                tracks += Track(
                    mediaId = mediaId,
                    uri = ContentUris.withAppendedId(collection, mediaId).toString(),
                    title = rawTitle.ifEmpty { "未知歌曲" },
                    artist = if (rawArtist.isEmpty() || rawArtist == "<unknown>") "未知歌手" else rawArtist,
                    album = if (rawAlbum.isEmpty() || rawAlbum == "<unknown>") "未知专辑" else rawAlbum,
                    albumId = cursor.getLong(albumIdIndex),
                    durationMs = cursor.getLong(durationIndex),
                    trackNumber = cursor.getInt(trackIndex),
                    year = cursor.getInt(yearIndex),
                    mimeType = cursor.getString(mimeIndex).orEmpty(),
                    sizeBytes = cursor.getLong(sizeIndex),
                    dateAddedSeconds = cursor.getLong(dateIndex),
                )
            }
        }
        return tracks
    }
}

