package ru.vkplayer.desktop.player

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.IBinder
import ru.vkplayer.desktop.MainActivity
import ru.vkplayer.desktop.R
import java.io.ByteArrayOutputStream
import java.net.URL

object MediaCommands {
    @Volatile var handler: ((String, Double) -> Unit)? = null
    fun dispatch(command: String, positionMs: Double = 0.0) {
        handler?.invoke(command, positionMs)
    }
}

/**
 * Keeps the WebView engine alive while Pulse is in the background and exposes
 * the current track to the notification shade, lock screen, Bluetooth controls
 * and Android media output switcher.
 */
class PulsePlaybackService : Service() {
    companion object {
        private const val CHANNEL_ID = "pulse_playback"
        private const val NOTIFICATION_ID = 7401
        private const val ACTION_UPDATE = "ru.vkplayer.desktop.UPDATE_PLAYBACK"
        private const val ACTION_TOGGLE = "ru.vkplayer.desktop.TOGGLE"
        private const val ACTION_NEXT = "ru.vkplayer.desktop.NEXT"
        private const val ACTION_PREVIOUS = "ru.vkplayer.desktop.PREVIOUS"
        private const val ACTION_CLOSE = "ru.vkplayer.desktop.CLOSE"

        @Volatile private var running = false
        @Volatile private var title = ""
        @Volatile private var artist = ""
        @Volatile private var album = ""
        @Volatile private var artworkUrl = ""
        @Volatile private var playing = false
        @Volatile private var positionMs = 0L
        @Volatile private var durationMs = 0L
        private var artwork: Bitmap? = null
        private var artworkRequested = ""
        private var instance: PulsePlaybackService? = null
        @Volatile private var lockscreenControls = true

        fun setLockscreenControls(enabled: Boolean) {
            lockscreenControls = enabled
            instance?.refresh()
        }

        /** Remove the notification and stop the foreground service on logout. */
        fun dismiss() {
            instance?.stopPulse()
        }

        fun update(context: Context, value: org.json.JSONObject) {
            val nextTitle = value.optString("title").take(300)
            if (nextTitle.isBlank()) return
            title = nextTitle
            artist = value.optString("artist").take(300)
            album = value.optString("album").take(300)
            artworkUrl = value.optString("artworkUrl").take(2048)
            playing = value.optBoolean("playing", false)
            positionMs = value.optLong("positionMs", 0L).coerceAtLeast(0L)
            durationMs = value.optLong("durationMs", 0L).coerceAtLeast(0L)
            if (running) {
                instance?.refresh(false)
            } else if (playing) {
                val intent = Intent(context, PulsePlaybackService::class.java).apply { action = ACTION_UPDATE }
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
                    else context.startService(intent)
                } catch (_: Exception) { /* background start restrictions: playback itself continues */ }
            }
        }
    }

    private var session: MediaSession? = null
    private var foreground = false
    private var wakeLock: android.os.PowerManager.WakeLock? = null
    private var lastRefresh = 0L

    override fun onCreate() {
        super.onCreate()
        running = true
        instance = this
        createChannel()
        lockscreenControls = getSharedPreferences("pulse_settings", MODE_PRIVATE).getBoolean("lockscreen_controls", true)
        session = MediaSession(this, "Pulse").apply {
            setCallback(object : MediaSession.Callback() {
                override fun onPlay() = MediaCommands.dispatch("play")
                override fun onPause() = MediaCommands.dispatch("pause")
                override fun onSkipToNext() = MediaCommands.dispatch("next")
                override fun onSkipToPrevious() = MediaCommands.dispatch("previous")
                override fun onStop() = MediaCommands.dispatch("pause")
                override fun onSeekTo(pos: Long) = MediaCommands.dispatch("seek", pos.toDouble())
            })
            isActive = true
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_TOGGLE -> MediaCommands.dispatch(if (playing) "pause" else "play")
            ACTION_NEXT -> MediaCommands.dispatch("next")
            ACTION_PREVIOUS -> MediaCommands.dispatch("previous")
            ACTION_CLOSE -> {
                MediaCommands.dispatch("pause")
                stopPulse()
                return START_NOT_STICKY
            }
        }
        refresh(true)
        return START_NOT_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Swiping the app away ends the WebView anyway.
        MediaCommands.dispatch("pause")
        stopPulse()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        running = false
        if (instance === this) instance = null
        session?.isActive = false
        session?.release()
        session = null
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun showNotification() {
        val notification = buildNotification()
        if (!foreground) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            foreground = true
        } else {
            getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification)
        }
    }

    private fun refresh(force: Boolean = true) {
        val now = System.currentTimeMillis()
        if (!force && now - lastRefresh < 900 && playing) return
        lastRefresh = now
        updateWakeLock()
        refreshArtwork()
        showNotification()
        updateSession()
    }

    private fun updateWakeLock() {
        if (playing) {
            val lock = wakeLock ?: getSystemService(android.os.PowerManager::class.java)
                .newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "Pulse:Playback")
                .also { it.setReferenceCounted(false); wakeLock = it }
            if (!lock.isHeld) lock.acquire(10 * 60 * 1000L)
        } else if (wakeLock?.isHeld == true) {
            wakeLock?.release()
        }
    }

    private fun buildNotification(): Notification {
        val activity = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val content = pending(activity, 0)
        val previous = action(ACTION_PREVIOUS, 1)
        val toggle = action(ACTION_TOGGLE, 2)
        val next = action(ACTION_NEXT, 3)
        val close = action(ACTION_CLOSE, 4)
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL_ID)
        else @Suppress("DEPRECATION") Notification.Builder(this)
        val style = Notification.MediaStyle()
            .setMediaSession(session?.sessionToken)
            .setShowActionsInCompactView(0, 1, 2)
        builder
            .setSmallIcon(R.drawable.ic_stat_pulse)
            .setContentTitle(title.ifBlank { "Pulse" })
            .setContentText(listOf(artist, album).filter { it.isNotBlank() }.joinToString(" · "))
            .setContentIntent(content)
            .setDeleteIntent(close)
            .setCategory(Notification.CATEGORY_TRANSPORT)
            .setVisibility(if (lockscreenControls) Notification.VISIBILITY_PUBLIC else Notification.VISIBILITY_SECRET)
            .setShowWhen(false)
            .setOnlyAlertOnce(true)
            .setOngoing(playing)
            .setColor(0xFFBDFF62.toInt())
            .setStyle(style)
            .addAction(Notification.Action.Builder(Icon.createWithResource(this, android.R.drawable.ic_media_previous), "Предыдущий", previous).build())
            .addAction(Notification.Action.Builder(Icon.createWithResource(this, if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play), if (playing) "Пауза" else "Играть", toggle).build())
            .addAction(Notification.Action.Builder(Icon.createWithResource(this, android.R.drawable.ic_media_next), "Следующий", next).build())
        artwork?.let { builder.setLargeIcon(it) }
        return builder.build()
    }

    private fun action(action: String, requestOffset: Int): PendingIntent {
        val intent = Intent(this, PulsePlaybackService::class.java).setAction(action)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getService(this, requestOffset, intent, flags)
    }

    private fun pending(intent: Intent, requestOffset: Int): PendingIntent {
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getActivity(this, requestOffset, intent, flags)
    }

    private fun updateSession() {
        val builder = MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, album)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs)
        if (lockscreenControls) artwork?.let { builder.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it) }
        session?.setMetadata(builder.build())
        val state = if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED
        session?.setPlaybackState(
            PlaybackState.Builder()
                .setActions(
                    PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
                        PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or
                        PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_STOP
                )
                .setState(state, positionMs, if (playing) 1.0f else 0.0f)
                .build()
        )
    }

    private fun refreshArtwork() {
        val url = artworkUrl
        if (url == artworkRequested) return
        artworkRequested = url
        artwork = null
        if (!url.startsWith("https://")) return
        Thread {
            try {
                val connection = (URL(url).openConnection() as java.net.HttpURLConnection).apply {
                    connectTimeout = 5000
                    readTimeout = 8000
                    setRequestProperty("User-Agent", "Pulse/2.0 Android")
                }
                val input = connection.inputStream
                val output = ByteArrayOutputStream()
                val buffer = ByteArray(16 * 1024)
                while (output.size() < 2 * 1024 * 1024) {
                    val read = input.read(buffer)
                    if (read <= 0) break
                    output.write(buffer, 0, read)
                }
                input.close()
                val bytes = output.toByteArray()
                val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                if (bitmap != null && url == artworkRequested) {
                    artwork = bitmap
                    if (running) {
                        android.os.Handler(mainLooper).post {
                            if (running) {
                                getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, buildNotification())
                                updateSession()
                            }
                        }
                    }
                }
            } catch (_: Exception) { /* Artwork is optional. */ }
        }.start()
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(CHANNEL_ID, "Воспроизведение", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Текущий трек и управление воспроизведением Pulse"
            setShowBadge(false)
            enableVibration(false)
            setSound(null, null)
        }
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    private fun stopPulse() {
        foreground = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE)
        else @Suppress("DEPRECATION") stopForeground(true)
        stopSelf()
    }
}

