package ru.vkplayer.desktop.app

import android.content.Context
import android.webkit.CookieManager
import android.webkit.WebStorage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import ru.vkplayer.desktop.data.NativeSettings
import ru.vkplayer.desktop.data.MoodSample
import ru.vkplayer.desktop.data.VibePinData
import ru.vkplayer.desktop.data.Playlist
import ru.vkplayer.desktop.data.SavedState
import ru.vkplayer.desktop.data.Store
import ru.vkplayer.desktop.data.Track
import ru.vkplayer.desktop.engine.SearchOutcome
import ru.vkplayer.desktop.engine.JsonOutcome
import ru.vkplayer.desktop.engine.UploadOutcome
import ru.vkplayer.desktop.engine.VkEngine
import ru.vkplayer.desktop.engine.VkListener
import ru.vkplayer.desktop.engine.VkStatus
import ru.vkplayer.desktop.catalog.ExternalCatalog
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

    private val _moods = MutableStateFlow<Map<String, MoodSample>>(emptyMap())
    val moods: StateFlow<Map<String, MoodSample>> = _moods
    private val _vibePins = MutableStateFlow<List<VibePinData>>(emptyList())
    val vibePins: StateFlow<List<VibePinData>> = _vibePins

    val settings = MutableStateFlow(NativeSettings())
    val vkStatus: StateFlow<VkStatus> = engine.status

    private val _loginVisible = MutableStateFlow(false)
    val loginVisible: StateFlow<Boolean> = _loginVisible

    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages: SharedFlow<String> = _messages

    fun toast(text: String) { _messages.tryEmit(text) }

    private val _screenRequests = MutableSharedFlow<String>(extraBufferCapacity = 4)
    val screenRequests: SharedFlow<String> = _screenRequests

    /** Asks the root navigation to open a tab, settings page or search scope. */
    fun openScreen(screen: String) { _screenRequests.tryEmit(screen) }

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
        _moods.value = saved.moods
        _vibePins.value = saved.vibePins
        if (saved.aliases.isNotEmpty()) _aliases.value = saved.aliases
        player.volume.value = saved.settings.volume
        player.visualizer.value = saved.settings.visualizerEnabled
        player.applyPlaybackSettings(saved.settings)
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
            scope.launch { learnMoods() }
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
                moods = _moods.value,
                vibePins = _vibePins.value,
            )
        )
    }

    fun updateSettings(transform: (NativeSettings) -> NativeSettings) {
        val previous = settings.value
        val next = transform(previous)
        settings.value = next
        if (next.visualizerEnabled != previous.visualizerEnabled) player.setVisualizer(next.visualizerEnabled)
        player.applyPlaybackSettings(next)
        if (next.lockscreenControls != previous.lockscreenControls) {
            propagationPrefs(next.lockscreenControls)
            PulsePlaybackService.setLockscreenControls(next.lockscreenControls)
        }
        persist()
    }

    // ---- Pulse Dial & Vibe ---------------------------------------------------

    fun setDial(energy: Float, dark: Float, novelty: Float) {
        updateSettings { it.copy(dialEnergy = energy.coerceIn(0f, 1f), dialDark = dark.coerceIn(0f, 1f), dialNovelty = novelty.coerceIn(0f, 1f)) }
    }

    fun pinVibe(id: String, title: String, subtitle: String, tone: String, trackIds: List<String>) {
        if (trackIds.isEmpty()) return
        val pin = VibePinData(id = id, title = title, subtitle = subtitle, tone = tone, trackIds = trackIds.take(200), createdAt = System.currentTimeMillis())
        _vibePins.value = (listOf(pin) + _vibePins.value.filterNot { it.id == id }).take(24)
        persist()
        toast("Капсула закреплена: " + title)
    }

    fun unpinVibe(id: String) {
        _vibePins.value = _vibePins.value.filterNot { it.id == id }
        persist()
        toast("Капсула откреплена")
    }

    /** Samples the real spectrum while a track plays and keeps a small local
     * energy/darkness profile. Nothing leaves the device. */
    private suspend fun learnMoods() {
        var samples = 0
        while (scope.isActive) {
            delay(1400)
            val id = player.current.value?.id ?: continue
            if (!player.playing.value || !player.visualizer.value) continue
            val spectrum = player.spectrum.value
            if (spectrum.size < 8) continue
            val values = spectrum.take(24).map { it.coerceIn(0f, 1f) }
            if (values.none { it > 0.015f }) continue
            val rms = kotlin.math.sqrt(values.sumOf { (it * it).toDouble() } / values.size).toFloat()
            val energy = (rms * 1.75f).coerceIn(0f, 1f)
            var weighted = 0f
            var total = 0f
            values.forEachIndexed { index, value ->
                weighted += value * index.toFloat() / (values.size - 1).coerceAtLeast(1)
                total += value
            }
            val dark = (1f - weighted / total.coerceAtLeast(0.001f)).coerceIn(0f, 1f)
            val previous = _moods.value[id]
            val count = kotlin.math.round((previous?.confidence ?: 0f) * 20f).toInt() + 1
            val ratio = minOf(0.28f, 1f / count)
            val next = MoodSample(
                energy = ((previous?.energy ?: energy) * (1f - ratio) + energy * ratio).coerceIn(0f, 1f),
                dark = ((previous?.dark ?: dark) * (1f - ratio) + dark * ratio).coerceIn(0f, 1f),
                confidence = (count / 20f).coerceIn(0f, 1f),
                updatedAt = System.currentTimeMillis(),
            )
            _moods.value = (_moods.value + (id to next)).let { map -> if (map.size > 1500) map.entries.sortedByDescending { it.value.updatedAt }.take(1500).associate { it.key to it.value } else map }
            samples++
            // The player already persists every 4 s while playing; this is only
            // a safety net so mood samples are not left unsaved for long.
            if (samples % 10 == 0) persist()
        }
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

    suspend fun searchExternal(source: String, query: String): SearchOutcome {
        val out = ExternalCatalog.search(source, query)
        return SearchOutcome(out.tracks, out.error)
    }

    /** Finds the closest VK recording for a SoundCloud/Yandex result, then
     * queues a few close matches so playback stays inside the single engine. */
    fun playExternal(track: Track, sourceLabel: String) {
        scope.launch {
            toast("Ищем этот трек в VK…")
            val out = engine.searchTracks((track.artist + " " + track.title).trim())
            val found = out.tracks.orEmpty()
            if (found.isEmpty()) {
                toast(out.error ?: "В VK не нашлось подходящей записи для этого трека")
                return@launch
            }
            fun norm(value: String) = value.lowercase().replace(Regex("[^a-zа-яё0-9]+"), " ").trim()
            val title = norm(track.title)
            val artistTokens = norm(track.artist).split(" ").filter { it.length > 1 }.toSet()
            val ranked = found.map { candidate ->
                val ct = norm(candidate.title)
                val ca = norm(candidate.artist)
                var score = 0
                if (ct == title) score += 12 else if (ct.contains(title) || title.contains(ct)) score += 6
                for (token in artistTokens) if (ca.contains(token)) score += 3
                if (candidate.explicit == track.explicit) score += 1
                candidate to score
            }.sortedByDescending { it.second }
            val top = ranked.firstOrNull()
            if (top == null) {
                toast("В VK не нашлось подходящей записи")
            } else {
                val list = ranked.take(4).map { it.first }
                player.playList(list, 0, sourceLabel)
                toast("Включено из VK: " + top.first.title + " — " + top.first.artist)
            }
        }
    }

    suspend fun artistAction(input: JSONObject): JsonOutcome = engine.artistAction(input)

    suspend fun uploadMp3(
        uri: android.net.Uri,
        displayName: String,
        title: String,
        artist: String,
        onProgress: (phase: String, percent: Int?, message: String) -> Unit,
    ): UploadOutcome = engine.uploadMp3(uri, displayName, title, artist, onProgress)

    suspend fun playlistAction(operation: String, playlistId: String?, title: String, description: String, trackIds: List<String>): JsonOutcome =
        engine.playlistAction(operation, playlistId, title, description, trackIds)

    suspend fun createPlaylist(title: String, description: String = "", trackIds: List<String> = emptyList()): JsonOutcome =
        playlistAction("create", null, title, description, trackIds)

    suspend fun addTrackToPlaylist(playlistId: String, trackId: String): JsonOutcome =
        playlistAction("add-track", playlistId, "", "", listOf(trackId))

    suspend fun removeTrackFromPlaylist(playlistId: String, trackId: String): JsonOutcome =
        playlistAction("remove-track", playlistId, "", "", listOf(trackId))

    suspend fun editPlaylist(playlistId: String, title: String, description: String, trackIds: List<String>): JsonOutcome =
        playlistAction("edit", playlistId, title, description, trackIds)

    suspend fun deletePlaylist(playlistId: String): JsonOutcome =
        playlistAction("delete", playlistId, "", "", emptyList())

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

    /** Plays the real VK preview clip for a track and stops at the clip end. */
    fun playSnippet(track: Track, from: Double, to: Double) {
        player.playList(listOf(track), 0, "Сниппеты")
        scope.launch {
            delay(850)
            if (player.current.value?.id != track.id) return@launch
            player.seek(from.coerceAtLeast(0.0))
            val durationMs = ((to - from).coerceAtLeast(1.0) * 1000.0).toLong()
            delay(durationMs)
            if (player.current.value?.id == track.id) player.pause()
        }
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
