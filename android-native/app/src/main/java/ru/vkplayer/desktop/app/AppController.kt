package ru.vkplayer.desktop.app

import android.content.Context
import android.webkit.CookieManager
import android.webkit.WebStorage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import ru.vkplayer.desktop.data.NativeSettings
import ru.vkplayer.desktop.data.Playlist
import ru.vkplayer.desktop.data.SavedState
import ru.vkplayer.desktop.data.Store
import ru.vkplayer.desktop.data.Track
import ru.vkplayer.desktop.engine.SearchOutcome
import ru.vkplayer.desktop.engine.VkEngine
import ru.vkplayer.desktop.engine.VkListener
import ru.vkplayer.desktop.engine.VkStatus
import ru.vkplayer.desktop.lyrics.LyricsRepository
import ru.vkplayer.desktop.player.MediaCommands
import ru.vkplayer.desktop.player.PlayerController
import ru.vkplayer.desktop.player.PulsePlaybackService

/**
 * Connects the storage, the VK engine WebView, the playback controller and
 * the Compose UI. One instance lives for the whole process.
 */
class AppController(context: Context) : VkListener {
    private val appContext = context.applicationContext
    private val scope = CoroutineScope(Dispatchers.Main.immediate + SupervisorJob())

    val store = Store(appContext)
    val engine = VkEngine(appContext, store)
    val player = PlayerController(appContext, engine, store)
    val lyrics = LyricsRepository(store)

    private val _tracks = MutableStateFlow<List<Track>>(emptyList())
    val tracks: StateFlow<List<Track>> = _tracks
    private val _playlists = MutableStateFlow<List<Playlist>>(emptyList())
    val playlists: StateFlow<List<Playlist>> = _playlists
    private val _trackMap = MutableStateFlow<Map<String, Track>>(emptyMap())
    val trackMap: StateFlow<Map<String, Track>> = _trackMap
    private val _playlistMap = MutableStateFlow<Map<String, Playlist>>(emptyMap())
    val playlistMap: StateFlow<Map<String, Playlist>> = _playlistMap

    val settings = MutableStateFlow(NativeSettings())
    val vkStatus: StateFlow<VkStatus> = engine.status

    private val _loginVisible = MutableStateFlow(false)
    val loginVisible: StateFlow<Boolean> = _loginVisible

    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages: SharedFlow<String> = _messages

    fun toast(text: String) { _messages.tryEmit(text) }

    private val _libraryBusy = MutableStateFlow<Set<String>>(emptySet())
    val libraryBusy: StateFlow<Set<String>> = _libraryBusy

    /** Search-result id -> library id VK created when the track was added. */
    private val _aliases = MutableStateFlow<Map<String, String>>(emptyMap())
    val libraryAliases: StateFlow<Map<String, String>> = _aliases
    private val _libraryOverrides = MutableStateFlow<Map<String, Boolean>>(emptyMap())
    val libraryOverrides: StateFlow<Map<String, Boolean>> = _libraryOverrides
    @Volatile private var pendingAdded: Track? = null

    @Volatile private var started = false

    // ---- lifecycle ---------------------------------------------------------

    fun start() {
        if (started) return
        started = true
        engine.listener = this
        MediaCommands.handler = { command, positionMs ->
            when (command) {
                "play" -> { if (!player.playing.value) player.resume() }
                "pause" -> player.pause()
                "next" -> player.next()
                "previous" -> player.previous()
                "seek" -> player.seek(positionMs / 1000.0)
            }
        }
        val saved = store.readState()
        settings.value = saved.settings
        if (saved.aliases.isNotEmpty()) _aliases.value = saved.aliases
        player.volume.value = saved.settings.volume
        player.visualizer.value = saved.settings.visualizerEnabled
        propagationPrefs(saved.settings.lockscreenControls)
        scope.launch {
            val snap = withContext(Dispatchers.IO) {
                store.readVk() ?: run {
                    val account = store.legacyAccountId()
                    if (account > 0) store.importLegacyVk(account) else null
                }
            }
            if (snap != null) {
                val parsed = withContext(Dispatchers.Default) {
                    Track.listFromJson(snap.tracksRaw) to Playlist.listFromJson(snap.playlistsRaw)
                }
                applyCatalog(parsed.first, parsed.second)
            }
            for (extra in saved.extras) player.rememberExtra(extra)
            player.restore(
                savedQueue = saved.queue,
                savedHistory = saved.history,
                currentId = saved.currentTrackId,
                savedPosition = saved.position,
                wasShuffle = saved.settings.shuffle,
                wasRepeat = saved.settings.repeat,
                wasVisualizer = saved.settings.visualizerEnabled,
                wasVolume = saved.settings.volume,
            )
            player.persistRequest = { persist() }
            // Persist the queue-only extras set as soon as old state is loaded;
            // otherwise tracks from finished search/mix queues survive restarts.
            persist()
            engine.start()
            scope.launch {
                var wasPlaying = false
                player.playing.collect { playing ->
                    engine.setSpectrumActive(playing && player.visualizer.value)
                    if (playing && !wasPlaying) requestNotificationPermissionIfNeeded()
                    wasPlaying = playing
                }
            }
        }
    }

    private var askedNotifications = false
    private val _askNotifications = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    val askNotifications: SharedFlow<Unit> = _askNotifications

    private fun requestNotificationPermissionIfNeeded() {
        if (askedNotifications) return
        askedNotifications = true
        _askNotifications.tryEmit(Unit)
    }

    private fun applyCatalog(tracks: List<Track>, playlists: List<Playlist>) {
        _tracks.value = tracks
        _playlists.value = playlists
        _trackMap.value = tracks.associateBy { it.id }
        _playlistMap.value = playlists.associateBy { it.id }
        player.setLibrary(tracks)
    }

    // ---- persistence -------------------------------------------------------

    fun persist() {
        val cur = settings.value.copy(
            visualizerEnabled = player.visualizer.value,
            volume = player.volume.value,
            shuffle = player.shuffle.value,
            repeat = player.repeat.value,
        )
        if (cur != settings.value) settings.value = cur
        store.writeState(
            SavedState(
                settings = cur,
                queue = player.queue.value,
                history = player.history.value,
                currentTrackId = player.current.value?.id,
                position = player.position.value,
                extras = player.allExtras().toList(),
                aliases = _aliases.value,
            )
        )
    }

    fun updateSettings(transform: (NativeSettings) -> NativeSettings) {
        val previous = settings.value
        val next = transform(previous)
        settings.value = next
        if (next.lockscreenControls != previous.lockscreenControls) {
            propagationPrefs(next.lockscreenControls)
            PulsePlaybackService.setLockscreenControls(next.lockscreenControls)
        }
        persist()
    }

    private fun propagationPrefs(lockscreen: Boolean) {
        try {
            appContext.getSharedPreferences("pulse_settings", Context.MODE_PRIVATE).edit()
                .putBoolean("lockscreen_controls", lockscreen).apply()
        } catch (_: Exception) { }
    }

    fun setDisplayName(name: String) {
        val clean = name.trim().take(40)
        updateSettings { it.copy(displayName = clean) }
    }

    fun displayName(): String {
        val explicit = settings.value.displayName.trim()
        if (explicit.isNotEmpty()) return explicit
        val vk = engine.status.value.userName.trim()
        if (vk.isNotEmpty()) return vk.substringBefore(" ").ifBlank { vk }
        return "Слушатель"
    }

    // ---- VK actions ----------------------------------------------------------

    fun refresh() {
        _messages.tryEmit("Обновляем музыку VK…")
        engine.refresh()
    }

    fun login() = engine.showLogin()
    fun cancelLogin() = engine.cancelLogin()

    fun logout() {
        PulsePlaybackService.dismiss()
        try {
            val cookies = CookieManager.getInstance()
            cookies.removeAllCookies(null)
            cookies.flush()
            WebStorage.getInstance().deleteAllData()
        } catch (_: Exception) { }
        store.clearVk()
        engine.clearCache()
        _tracks.value = emptyList()
        _playlists.value = emptyList()
        _trackMap.value = emptyMap()
        _playlistMap.value = emptyMap()
        player.setLibrary(emptyList())
        player.clearForLogout()
        _aliases.value = emptyMap()
        _libraryOverrides.value = emptyMap()
        _libraryBusy.value = emptySet()
        pendingAdded = null
        persist()
        _messages.tryEmit("Вы вышли из VK")
        engine.start()
    }

    suspend fun search(query: String): SearchOutcome = engine.searchTracks(query)

    suspend fun setInLibrary(track: Track, add: Boolean): String? {
        val busy = _libraryBusy.value
        if (busy.contains(track.id)) return null
        _libraryBusy.value = busy + track.id
        val targetId = if (add) track.id else (_aliases.value[track.id] ?: track.id)
        return try {
            val error = engine.changeLibrary(if (add) "add" else "delete", targetId)
            android.util.Log.d("PulseEngine", "setInLibrary add=" + add + " id=" + track.id + " target=" + targetId + " error=" + error + " tracks=" + _tracks.value.size)
            if (error == null) {
                _libraryOverrides.value = _libraryOverrides.value + (track.id to add)
                if (add) {
                    pendingAdded = track
                } else {
                    val alias = _aliases.value[track.id]
                    if (alias != null) {
                        _aliases.value = _aliases.value - track.id
                        _libraryOverrides.value = _libraryOverrides.value + (alias to false)
                    }
                    player.forgetExtra(track.id)
                }
                persist()
                _messages.tryEmit(if (add) "Добавлено в VK: " + track.title else "Удалено из VK: " + track.title)
            } else {
                _messages.tryEmit(error)
            }
            error
        } finally {
            _libraryBusy.value = _libraryBusy.value - track.id
        }
    }

    /** Play a list of tracks keeping its order. */
    fun play(tracks: List<Track>, startIndex: Int = 0, source: String = "Моя музыка") {
        if (tracks.isEmpty()) return
        player.playList(tracks, startIndex.coerceIn(0, tracks.size - 1), source)
    }

    fun playPlaylist(playlist: Playlist, shuffle: Boolean = false) {
        val map = _trackMap.value
        val list = playlist.trackIds.mapNotNull { map[it] }
        if (list.isEmpty()) {
            _messages.tryEmit("В плейлисте пока нет доступных треков")
            return
        }
        if (shuffle && !player.shuffle.value) player.setShuffle(true)
        player.playList(list, 0, playlist.title)
    }

    // ---- VkListener ----------------------------------------------------------

    override fun onVkStatus(status: VkStatus) { }

    override fun onVkCatalog(accountId: Long, syncedAt: Long, tracks: List<Track>, playlists: List<Playlist>, tracksRaw: String, playlistsRaw: String, indexRaw: String) {
        val previousIds = _trackMap.value.keys
        applyCatalog(tracks, playlists)
        val pending = pendingAdded
        if (pending != null) {
            val created = tracks.firstOrNull { it.id !in previousIds && it.title == pending.title && it.artist == pending.artist }
            if (created != null) {
                _aliases.value = _aliases.value + (pending.id to created.id)
                pendingAdded = null
            }
        }
        val known = _trackMap.value
        val alive = _aliases.value.filterValues { known.containsKey(it) }
        if (alive.size != _aliases.value.size) _aliases.value = alive
        persist()
        scope.launch {
            engine.control(JSONObject().put("operation", "volume").put("volume", player.volume.value.toDouble()), 8000)
            player.applyVisualizer()
        }
    }

    override fun onVkPlayback(playback: JSONObject) {
        player.onPlayback(playback)
    }

    override fun onVkCommand(command: JSONObject) { }

    override fun onVkLoginVisible(visible: Boolean) {
        _loginVisible.value = visible
    }

    override fun onVkSpectrum(values: FloatArray) {
        player.onSpectrum(values)
    }
}
