package ru.vkplayer.desktop

import android.app.Application
import ru.vkplayer.desktop.app.AppController

class PulseApp : Application() {
    lateinit var controller: AppController
        private set

    override fun onCreate() {
        super.onCreate()
        controller = AppController(this)
    }
}
