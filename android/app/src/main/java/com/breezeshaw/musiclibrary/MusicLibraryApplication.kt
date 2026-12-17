package com.breezeshaw.musiclibrary

import android.app.Application
import com.breezeshaw.musiclibrary.data.LibraryRepository

class MusicLibraryApplication : Application() {
    val repository: LibraryRepository by lazy { LibraryRepository(this) }
}

