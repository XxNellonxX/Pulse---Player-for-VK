package ru.vkplayer.desktop.player

import android.content.Context
import android.os.SystemClock
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import ru.vkplayer.desktop.data.Store
import ru.vkplayer.desktop.data.Track
import ru.vkplayer.desktop.engine.VkEngine

/**
 * Owns the play order. Audio itself is produced by VK's page adapter inside the
 * engine WebView; this controller turns user actions into adapter commands and
 * turns the adapter's playback snapshot back into UI state.
 */
class PlayerController(private val context: Context, private val engine: VkEngine, private val store: Store) {
    private val scope = CoroutineScope(Dispatchers.Main.immediate + SupervisorJob())

    val queue = MutableStateFlow<List<String>>(emptyList())
    val current = MutableStateFlow<Track?>(null)
    val playing = MutableStateFlow(false)
    val buffering = MutableStateFlow(false)
    val position = MutableStateFlow(0.0)
    val duration = MutableStateFlow(0.0)
    val shuffle = MutableStateFlow(false)
    val repeat = MutableStateFlow("off")
    val error = MutableStateFlow<String?>(null)
    val spectrum = MutableStateFlow(FloatArray(0))
    val history = MutableStateFlow<List<String>>(emptyList())
    val visualizer = MutableStateFlow(true)
    val volume = MutableStateFlow(0.85f)
    val queueSource = MutableStateFlow("Моя музыка")
    val radioBusy = MutableStateFlow(false)

    var persistRequest: (() -> Unit)? = null

    private val library = HashMap<String, Track>()
    private val extras = LinkedHashMap<String, Track>()
    private var playJob: Job? = null
    private var endedFor: String? = null
    private var lastPos = 0.0
    private var lastPosAt = 0L
    private var lastPlaying = false
    private var restored = false
    /** [VkEngine.audioEpoch] in which the current track was really loaded into the
     *  hidden VK page. After a page reload the adapter has no source any more. */
    private var armedEpoch = -1
    private var lastNotify = 0L
    private var lastDiag = 0L
    private var autoSkipEnabled = true
    private var autoplayEnabled = true
    private var equalizerEnabled = false
    private var equalizerPreset = "flat"
    private var equalizerBands: List<Float> = List(10) { 0f }
    private var equalizerPreamp = 0f
    /** Tracks already skipped automatically after a playback error in the
     *  current run. A track that keeps failing is never retried forever, even
     *  with repeat-one or when every track in the queue is unavailable. */
    private val autoSkipped = mutableSetOf<String>()
    private val DIAG = false

    init {
        scope.launch {
            while (isActive) {
                delay(100)
                if (lastPlaying) {
                    val d = duration.value
                    val est = lastPos + (SystemClock.elapsedRealtime() - lastPosAt) / 1000.0
                    val v = if (d > 0) minOf(d, est) else est
                    if (kotlin.math.abs(v - position.value) > 0.05) position.value = v
                }
            }
        }
        scope.launch {
            while (isActive) {
                delay(4000)
                if (playing.value) persistRequest?.invoke()
            }
        }
    }

    fun lookup(id: String): Track? = library[id] ?: extras[id]

    fun setLibrary(tracks: List<Track>) {
        library.clear()
        for (t in tracks) library[t.id] = t
        pruneExtras()
    }

    fun rememberExtra(track: Track) {
        // lookup() asks the library first, so a second copy of a library track in
        // extras was never read. VK marks many library rows with inLibrary=false,
        // and those duplicates used to bloat the saved state to ~8 MB (15k
        // tracks) and stall the main thread on every persist().
        if (track.inLibrary || library.containsKey(track.id)) return
        extras[track.id] = track
    }

    fun allExtras(): Collection<Track> = extras.values

    fun forgetExtra(id: String) { extras.remove(id) }

    /** Search and mix results live outside the VK library and are only needed
     * while some current or queued entry still refers to them. */
    private fun pruneExtras() {
        val needed = HashSet<String>(queue.value.size + 1)
        needed.addAll(queue.value)
        current.value?.id?.let { needed.add(it) }
        extras.keys.retainAll { it in needed && !library.containsKey(it) }
    }

    // ---- restoration -------------------------------------------------------

    fun restore(savedQueue: List<String>, savedHistory: List<String>, currentId: String?, savedPosition: Double, wasShuffle: Boolean, wasRepeat: String, wasVisualizer: Boolean, wasVolume: Float) {
        if (restored) return
        restored = true
        shuffle.value = wasShuffle
        repeat.value = wasRepeat
        visualizer.value = wasVisualizer
        volume.value = wasVolume
        history.value = savedHistory.take(100)
        val ids = savedQueue.filter { lookup(it) != null }
        queue.value = if (ids.isNotEmpty()) ids else emptyList()
        val track = currentId?.let { lookup(it) }
        if (track != null) {
            if (queue.value.isEmpty()) queue.value = listOf(track.id)
            current.value = track
            position.value = savedPosition.coerceAtLeast(0.0)
            duration.value = if (track.duration > 0) track.duration.toDouble() else 0.0
        }
        pruneExtras()
    }

    // ---- queue & transport -------------------------------------------------

    fun playList(tracks: List<Track>, startIndex: Int, source: String, autoplay: Boolean = true) {
        if (tracks.isEmpty()) return
        for (t in tracks) rememberExtra(t)
        val start = tracks.getOrNull(startIndex.coerceIn(0, tracks.size - 1)) ?: return
        var ids = tracks.map { it.id }
        ids = if (shuffle.value) listOf(start.id) + ids.filter { it != start.id }.shuffled() else ids
        queueSource.value = source
        queue.value = ids
        pruneExtras()
        val idx = ids.indexOf(start.id)
        if (autoplay) playAt(idx.coerceAtLeast(0)) else prepareAt(idx.coerceAtLeast(0), 0.0)
    }

    fun enqueue(list: List<Track>, source: String? = null) {
        for (t in list) rememberExtra(t)
        val existing = queue.value.toMutableList()
        for (t in list) if (!existing.contains(t.id)) existing.add(t.id)
        queue.value = existing
        pruneExtras()
        if (source != null) queueSource.value = source
        persistRequest?.invoke()
    }

    private fun prepareAt(index: Int, atPosition: Double) {
        val q = queue.value
        val id = q.getOrNull(index) ?: return
        val track = lookup(id) ?: return
        current.value = track
        position.value = atPosition
        duration.value = if (track.duration > 0) track.duration.toDouble() else 0.0
    }

    fun playAt(index: Int, atPosition: Double = 0.0) {
        autoSkipped.clear()
        playAtInternal(index, atPosition)
    }

    private fun playAtInternal(index: Int, atPosition: Double = 0.0) {
        prepareAt(index, atPosition)
        val track = current.value ?: return
        startPlayback(track, atPosition)
        pushHistory(track.id)
        persistRequest?.invoke()
    }

    fun toggle() {
        if (playing.value) pause() else resume()
    }

    private fun startPlayback(track: Track, atPosition: Double) {
        playJob?.cancel()
        endedFor = null
        val epoch = engine.audioEpoch
        playJob = scope.launch {
            error.value = null
            buffering.value = true
            // The audio graph decides how to route the stream at the moment a
            // track is prepared, so the visualizer preference must reach the
            // page before the play command. Otherwise the graph is built
            // without an analyser and the live spectrum stays unavailable.
            try { engine.control(equalizerRequest(), 10000) } catch (_: Exception) { }
            val req = JSONObject().put("operation", "play").put("id", track.id).put("position", atPosition)
            req.put("cachedTrack", track.toJson())
            val out = engine.control(req, 75000)
            buffering.value = false
            if (current.value?.id != track.id) return@launch
            if (out.ok) {
                autoSkipped.clear()
                armedEpoch = epoch
                playing.value = true
                lastPos = atPosition
                lastPosAt = SystemClock.elapsedRealtime()
                lastPlaying = true
                applyVisualizer()
            } else {
                armedEpoch = -1
                playing.value = false
                error.value = out.error
            }
            notifyService(true)
        }
    }

    fun pause() {
        playing.value = false
        lastPlaying = false
        scope.launch { engine.control(JSONObject().put("operation", "pause")) }
        notifyService(true)
        persistRequest?.invoke()
    }

    fun resume() {
        val track = current.value
        if (track == null) {
            if (queue.value.isNotEmpty()) playAt(0)
            return
        }
        // Cold start or any reload of the hidden VK page leaves the audio adapter
        // without a loaded source: a plain resume would be accepted but silent.
        // Arm the track again from the position the user sees.
        if (armedEpoch != engine.audioEpoch) {
            startPlayback(track, position.value)
            persistRequest?.invoke()
            return
        }
        scope.launch {
            error.value = null
            buffering.value = true
            val out = engine.control(JSONObject().put("operation", "resume"), 75000)
            buffering.value = false
            if (out.ok) {
                playing.value = true
                lastPos = position.value
                lastPosAt = SystemClock.elapsedRealtime()
                lastPlaying = true
                applyVisualizer()
            } else {
                armedEpoch = -1
                error.value = out.error
            }
            notifyService(true)
        }
    }

    fun next(auto: Boolean = false) {
        val q = queue.value
        val id = current.value?.id ?: return
        val idx = q.indexOf(id)
        if (idx < 0) return
        if (!auto) autoSkipped.clear()
        if (auto && repeat.value == "one" && id !in autoSkipped) {
            playAtInternal(idx, 0.0)
            return
        }
        // Tracks removed from the library after the queue was built stay in the
        // id list until it is rebuilt; jump over them instead of stalling.
        val target = nextPlayable(idx + 1, 1)
        if (target != null) { if (auto) playAtInternal(target) else playAt(target) }
        else if (repeat.value == "all") nextPlayable(0, 1)?.let { if (auto) playAtInternal(it) else playAt(it) }
        else if (auto) {
            playing.value = false
            lastPlaying = false
            position.value = duration.value
            notifyService(true)
        }
    }

    fun previous() {
        if (position.value > 3.0) { seek(0.0); return }
        val q = queue.value
        val id = current.value?.id ?: return
        val idx = q.indexOf(id)
        if (idx < 0) return
        val target = nextPlayable(idx - 1, -1)
        if (target != null) playAt(target)
        else if (repeat.value == "all") nextPlayable(q.size - 1, -1)?.let { playAt(it) }
        else seek(0.0)
    }

    /** First queue position from [from] moving by [step] whose track still resolves. */
    private fun nextPlayable(from: Int, step: Int): Int? {
        val q = queue.value
        var i = from
        while (i in q.indices) {
            if (lookup(q[i]) != null) return i
            i += step
        }
        return null
    }

    fun seek(seconds: Double) {
        val d = duration.value
        val target = if (d > 0) seconds.coerceIn(0.0, d) else seconds.coerceAtLeast(0.0)
        position.value = target
        lastPos = target
        lastPosAt = SystemClock.elapsedRealtime()
        // Nothing is loaded in the adapter yet; the position is applied by startPlayback.
        if (armedEpoch != engine.audioEpoch) return
        scope.launch {
            val out = engine.control(JSONObject().put("operation", "seek").put("position", target))
            if (!out.ok) error.value = out.error
        }
    }

    fun setShuffle(on: Boolean) {
        shuffle.value = on
        val q = queue.value
        val id = current.value?.id
        if (on && id != null && q.contains(id)) {
            queue.value = listOf(id) + q.filter { it != id }.shuffled()
        }
        persistRequest?.invoke()
    }

    fun cycleRepeat() {
        repeat.value = when (repeat.value) {
            "off" -> "all"
            "all" -> "one"
            else -> "off"
        }
        persistRequest?.invoke()
    }

    fun setVisualizer(on: Boolean) {
        visualizer.value = on
        if (!on) spectrum.value = FloatArray(0)
        if (current.value != null) applyVisualizer()
        persistRequest?.invoke()
    }

    fun setVolume(value: Float) {
        val v = value.coerceIn(0f, 1f)
        volume.value = v
        scope.launch { engine.control(JSONObject().put("operation", "volume").put("volume", v.toDouble()), 8000) }
        persistRequest?.invoke()
    }

    fun applyVisualizer() {
        scope.launch {
            engine.control(equalizerRequest(), 15000)
        }
    }

    private fun equalizerRequest(): JSONObject {
        val bands = JSONArray()
        for (i in 0 until 10) bands.put(equalizerBands.getOrElse(i) { 0f }.toDouble())
        val eq = JSONObject().put("enabled", equalizerEnabled).put("preset", equalizerPreset)
            .put("bands", bands).put("preamp", equalizerPreamp.toDouble())
        return JSONObject().put("operation", "equalizer").put("equalizer", eq).put("visualizer", visualizer.value)
    }

    /** Applies saved playback preferences and pushes the equalizer to the
     * page immediately when it changes. */
    fun applyPlaybackSettings(settings: ru.vkplayer.desktop.data.NativeSettings) {
        val eqChanged = equalizerEnabled != settings.equalizerEnabled || equalizerPreset != settings.equalizerPreset ||
            equalizerBands != settings.equalizerBands || equalizerPreamp != settings.equalizerPreamp
        autoplayEnabled = settings.autoplay
        autoSkipEnabled = settings.autoSkip
        equalizerEnabled = settings.equalizerEnabled
        equalizerPreset = settings.equalizerPreset
        equalizerBands = settings.equalizerBands.take(10) + List((10 - settings.equalizerBands.size).coerceAtLeast(0)) { 0f }
        equalizerPreamp = settings.equalizerPreamp
        if (eqChanged && current.value != null) applyVisualizer()
    }

    private fun pushHistory(id: String) {
        val next = ArrayList<String>(history.value.size + 1)
        next.add(id)
        for (h in history.value) if (h != id && next.size < 100) next.add(h)
        history.value = next
    }

    // ---- adapter callbacks (main thread) -------------------------------------

    fun onPlayback(p: JSONObject) {
        val now = SystemClock.elapsedRealtime()
        val id = p.optString("id", "")
        val cur = current.value
        if (cur != null && id.isNotEmpty() && id != cur.id) return
        val isPlaying = p.optBoolean("playing", false)
        val pos = p.optDouble("position", 0.0)
        val dur = p.optDouble("duration", 0.0)
        if (dur > 0) duration.value = dur
        lastPos = pos
        lastPosAt = now
        lastPlaying = isPlaying
        if (kotlin.math.abs(pos - position.value) > 0.35 || !isPlaying) position.value = pos
        if (playing.value != isPlaying) playing.value = isPlaying
        val bufferingNow = p.optBoolean("buffering", false)
        if (buffering.value != bufferingNow) buffering.value = bufferingNow
        val err = if (p.isNull("error")) "" else p.optString("error", "")
        val nextError = err.takeIf { it.isNotBlank() }
        if (nextError != null && nextError != error.value && autoSkipEnabled && cur != null && autoSkipped.add(cur.id)) {
            next(auto = true)
            return
        }
        if (error.value != nextError) error.value = nextError
        val ended = p.optBoolean("ended", false)
        if (ended && !isPlaying) {
            if (endedFor != cur?.id && autoplayEnabled) {
                endedFor = cur?.id
                next(auto = true)
            }
        } else if (!ended) endedFor = null
        val spec = p.optJSONArray("spectrum")
        if (spec != null && spec.length() > 0 && visualizer.value) {
            spectrum.value = FloatArray(spec.length()) { spec.optDouble(it, 0.0).toFloat().coerceIn(0f, 1f) }
        }
        val diagNow = SystemClock.elapsedRealtime()
        if (DIAG && diagNow - lastDiag > 2000) {
            lastDiag = diagNow
            android.util.Log.d("PulseEngine", "pb playing=" + isPlaying + " buf=" + bufferingNow + " vis=" + p.optBoolean("visualizerActive", false) +
                " eqErr=" + (if (p.isNull("equalizerError")) "-" else p.optString("equalizerError")) +
                " visErr=" + (if (p.isNull("visualizerError")) "-" else p.optString("visualizerError")) +
                " spec=" + (spec?.length() ?: -1) + " max=" + (spectrum.value.maxOrNull() ?: 0f) + " avg=" + (if (spectrum.value.isEmpty()) 0f else spectrum.value.average().toFloat()) +
                " b8=" + (spectrum.value.getOrNull(8) ?: 0f) + " b14=" + (spectrum.value.getOrNull(14) ?: 0f) + " b20=" + (spectrum.value.getOrNull(20) ?: 0f) + " pos=" + pos + " err=" + err)
        }
        notifyService(false)
    }

    fun onSpectrum(values: FloatArray) {
        if (!visualizer.value) return
        if (values.isEmpty()) {
            if (spectrum.value.isNotEmpty()) spectrum.value = FloatArray(0)
            return
        }
        spectrum.value = values
    }

    /** Drop every trace of the signed-out VK session while keeping the
     * user's playback, visualizer and appearance preferences. */
    fun clearForLogout() {
        playJob?.cancel()
        scope.launch {
            try { engine.control(JSONObject().put("operation", "pause"), 5000) } catch (_: Exception) { }
        }
        armedEpoch = -1
        endedFor = null
        lastPlaying = false
        lastPos = 0.0
        lastPosAt = SystemClock.elapsedRealtime()
        queue.value = emptyList()
        current.value = null
        playing.value = false
        buffering.value = false
        position.value = 0.0
        duration.value = 0.0
        error.value = null
        spectrum.value = FloatArray(0)
        history.value = emptyList()
        queueSource.value = "Моя музыка"
        radioBusy.value = false
        extras.clear()
    }

    private fun notifyService(force: Boolean) {
        val t = current.value ?: return
        val now = SystemClock.elapsedRealtime()
        if (!force && now - lastNotify < 1200) return
        lastNotify = now
        val durSec = if (duration.value > 0) duration.value else t.duration.toDouble()
        val payload = JSONObject()
            .put("title", t.title)
            .put("artist", t.artist)
            .put("album", t.album)
            .put("artworkUrl", t.artwork ?: "")
            .put("playing", playing.value)
            .put("positionMs", (position.value * 1000).toLong())
            .put("durationMs", (durSec * 1000).toLong())
        PulsePlaybackService.update(context, payload)
    }
}

