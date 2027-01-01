package ru.vkplayer.desktop.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

data class NativeSettings(
    val displayName: String = "",
    val accent: Long = 0xFFB6F36A,
    val accentFollowsPalette: Boolean = true,
    val palette: String = "graphite",
    val textScale: Float = 1f,
    val ambientEffects: Boolean = true,
    val density: String = "comfortable",
    val style: String = "soft",
    val reducedMotion: Boolean = false,
    val lockscreenControls: Boolean = true,
    val visualizerEnabled: Boolean = true,
    val volume: Float = 0.8f,
    val shuffle: Boolean = false,
    val repeat: String = "off",
    val autoplay: Boolean = true,
    val autoSkip: Boolean = true,
    val preferExplicit: Boolean = false,
    val equalizerEnabled: Boolean = false,
    val equalizerPreset: String = "flat",
    val equalizerBands: List<Float> = List(10) { 0f },
    val equalizerPreamp: Float = 0f,
    val dialEnergy: Float = 0.58f,
    val dialDark: Float = 0.38f,
    val dialNovelty: Float = 0.35f,
    val searchSource: String = "vk",
)

data class MoodSample(
    val energy: Float,
    val dark: Float,
    val confidence: Float,
    val updatedAt: Long,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("energy", energy.toDouble()).put("dark", dark.toDouble())
        .put("confidence", confidence.toDouble()).put("updatedAt", updatedAt)

    companion object {
        fun fromJson(o: JSONObject): MoodSample = MoodSample(
            energy = o.optDouble("energy", 0.5).toFloat().coerceIn(0f, 1f),
            dark = o.optDouble("dark", 0.5).toFloat().coerceIn(0f, 1f),
            confidence = o.optDouble("confidence", 0.0).toFloat().coerceIn(0f, 1f),
            updatedAt = o.optLong("updatedAt", 0L),
        )
    }
}

data class VibePinData(
    val id: String,
    val title: String,
    val subtitle: String = "",
    val tone: String = "pin",
    val trackIds: List<String> = emptyList(),
    val createdAt: Long = 0,
) {
    fun toJson(): JSONObject = JSONObject().put("id", id).put("title", title).put("subtitle", subtitle)
        .put("tone", tone).put("trackIds", JSONArray(trackIds)).put("createdAt", createdAt)

    companion object {
        fun fromJson(o: JSONObject): VibePinData? {
            val id = o.optString("id", "")
            if (id.isEmpty()) return null
            val ids = ArrayList<String>()
            val arr = o.optJSONArray("trackIds")
            if (arr != null) for (i in 0 until arr.length()) arr.optString(i, "").takeIf { it.isNotEmpty() }?.let(ids::add)
            return VibePinData(id, o.optString("title", "Капсула"), o.optString("subtitle", ""), o.optString("tone", "pin"), ids, o.optLong("createdAt", 0L))
        }
    }
}

data class SavedState(
    val settings: NativeSettings = NativeSettings(),
    val queue: List<String> = emptyList(),
    val history: List<String> = emptyList(),
    val currentTrackId: String? = null,
    val position: Double = 0.0,
    val extras: List<Track> = emptyList(),
    val aliases: Map<String, String> = emptyMap(),
    val moods: Map<String, MoodSample> = emptyMap(),
    val vibePins: List<VibePinData> = emptyList(),
)

/** Raw VK catalog exactly as the page adapter produced it. Kept as strings so
 * a restart can hand the JSON straight back as the adapter seed without
 * re-encoding tens of thousands of rows. */
data class VkSnapshot(
    val accountId: Long,
    val syncedAt: Long,
    val tracksRaw: String,
    val playlistsRaw: String,
    val indexRaw: String,
) {
    fun seedJson(): String {
        val index = if (indexRaw.isBlank()) "{}" else indexRaw
        return "{\"accountId\":$accountId,\"tracks\":$tracksRaw,\"playlists\":$playlistsRaw,\"index\":$index}"
    }
}

class Store(private val context: Context) {
    private val dir: File get() = context.filesDir

    @Suppress("DEPRECATION")
    private val legacyDir: File get() = context.dataDir

    private val stateFile get() = File(dir, "pulse-native-state.json")
    private val metaFile get() = File(dir, "pulse-native-vk-meta.json")
    private val tracksFile get() = File(dir, "pulse-native-vk-tracks.json")
    private val playlistsFile get() = File(dir, "pulse-native-vk-playlists.json")
    private val indexFile get() = File(dir, "pulse-native-vk-index.json")
    private val lyricsFile get() = File(dir, "pulse-native-lyrics.json")
    private val io = Executors.newSingleThreadExecutor()

    fun readState(): SavedState {
        try {
            val f = stateFile
            if (f.exists()) return stateFromJson(JSONObject(f.readText()))
        } catch (_: Exception) { /* fall through to the legacy import */ }
        return legacyState()
    }

    private val writeLock = Any()
    private var pendingState: SavedState? = null
    private var writerActive = false

    /**
     * Encoding the whole state (tens of thousands of queue ids) on the caller's
     * thread took 150-250 ms and froze the UI on every slider release. The
     * snapshot is captured here, encoded and written on the IO thread, and
     * bursts are coalesced: while a write is running only the newest snapshot
     * is kept for the next pass.
     */
    fun writeState(state: SavedState) {
        synchronized(writeLock) {
            pendingState = state
            if (writerActive) return
            writerActive = true
        }
        io.execute { writerLoop() }
    }

    private fun writerLoop() {
        while (true) {
            val state = synchronized(writeLock) {
                val next = pendingState
                pendingState = null
                if (next == null) writerActive = false
                next
            } ?: return
            try {
                val json = stateToJson(state).toString()
                val tmp = File(dir, "pulse-native-state.json.tmp")
                tmp.writeText(json)
                if (!tmp.renameTo(stateFile)) {
                    stateFile.writeText(json)
                    tmp.delete()
                }
            } catch (_: Exception) { /* preferences are best-effort */ }
        }
    }

    fun flush() { try { io.submit {}.get() } catch (_: Exception) {} }

    private fun stateToJson(state: SavedState): JSONObject {
        val s = state.settings
        val settings = JSONObject()
            .put("displayName", s.displayName)
            .put("accent", s.accent)
            .put("accentFollowsPalette", s.accentFollowsPalette)
            .put("palette", s.palette)
            .put("textScale", s.textScale.toDouble())
            .put("ambientEffects", s.ambientEffects)
            .put("density", s.density)
            .put("style", s.style)
            .put("reducedMotion", s.reducedMotion)
            .put("lockscreenControls", s.lockscreenControls)
            .put("visualizerEnabled", s.visualizerEnabled)
            .put("volume", s.volume.toDouble())
            .put("shuffle", s.shuffle)
            .put("repeat", s.repeat)
            .put("autoplay", s.autoplay)
            .put("autoSkip", s.autoSkip)
            .put("preferExplicit", s.preferExplicit)
            .put("equalizerEnabled", s.equalizerEnabled)
            .put("equalizerPreset", s.equalizerPreset)
            .put("equalizerBands", JSONArray(s.equalizerBands))
            .put("equalizerPreamp", s.equalizerPreamp.toDouble())
            .put("dialEnergy", s.dialEnergy.toDouble())
            .put("dialDark", s.dialDark.toDouble())
            .put("dialNovelty", s.dialNovelty.toDouble())
            .put("searchSource", s.searchSource)
        return JSONObject()
            .put("version", 1)
            .put("settings", settings)
            .put("queue", JSONArray(state.queue))
            .put("history", JSONArray(state.history))
            .put("currentTrackId", state.currentTrackId ?: JSONObject.NULL)
            .put("position", state.position)
            .put("extras", JSONArray().also { arr -> for (t in state.extras) arr.put(t.toJson()) })
            .put("aliases", JSONObject().also { obj -> for ((k, v) in state.aliases) obj.put(k, v) })
            .put("moods", JSONObject().also { obj -> for ((k, v) in state.moods) obj.put(k, v.toJson()) })
            .put("vibePins", JSONArray().also { arr -> for (pin in state.vibePins) arr.put(pin.toJson()) })
    }

    private fun stateFromJson(o: JSONObject): SavedState {
        val s = o.optJSONObject("settings") ?: JSONObject()
        val rawBands = s.optJSONArray("equalizerBands")
        val bands = if (rawBands != null && rawBands.length() == 10) List(10) { rawBands.optDouble(it, 0.0).toFloat().coerceIn(-12f, 12f) } else List(10) { 0f }
        val settings = NativeSettings(
            displayName = s.optString("displayName", ""),
            accent = s.optLong("accent", 0xFFB6F36A),
            accentFollowsPalette = s.optBoolean("accentFollowsPalette", true),
            palette = s.optString("palette", "graphite"),
            textScale = s.optDouble("textScale", 1.0).toFloat().coerceIn(0.85f, 1.30f),
            ambientEffects = s.optBoolean("ambientEffects", true),
            density = s.optString("density", "comfortable").let { if (it == "compact") "compact" else "comfortable" },
            style = s.optString("style", "soft"),
            reducedMotion = s.optBoolean("reducedMotion", false),
            lockscreenControls = s.optBoolean("lockscreenControls", true),
            visualizerEnabled = s.optBoolean("visualizerEnabled", true),
            volume = s.optDouble("volume", 0.85).toFloat().coerceIn(0f, 1f),
            shuffle = s.optBoolean("shuffle", false),
            repeat = s.optString("repeat", "off").let { if (it == "all" || it == "one") it else "off" },
            autoplay = s.optBoolean("autoplay", true),
            autoSkip = s.optBoolean("autoSkip", true),
            preferExplicit = s.optBoolean("preferExplicit", false),
            equalizerEnabled = s.optBoolean("equalizerEnabled", false),
            equalizerPreset = s.optString("equalizerPreset", "flat"),
            equalizerBands = bands,
            equalizerPreamp = s.optDouble("equalizerPreamp", 0.0).toFloat().coerceIn(-12f, 0f),
            dialEnergy = s.optDouble("dialEnergy", 0.58).toFloat().coerceIn(0f, 1f),
            dialDark = s.optDouble("dialDark", 0.38).toFloat().coerceIn(0f, 1f),
            dialNovelty = s.optDouble("dialNovelty", 0.35).toFloat().coerceIn(0f, 1f),
            searchSource = s.optString("searchSource", "vk"),
        )
        return SavedState(
            settings = settings,
            queue = stringList(o.optJSONArray("queue")),
            history = stringList(o.optJSONArray("history")),
            currentTrackId = o.optString("currentTrackId", "").takeIf { it.isNotBlank() && !o.isNull("currentTrackId") },
            position = o.optDouble("position", 0.0).coerceAtLeast(0.0),
            extras = Track.listFromArray(o.optJSONArray("extras")),
            aliases = readAliases(o.optJSONObject("aliases")),
            moods = readMoods(o.optJSONObject("moods")),
            vibePins = readPins(o.optJSONArray("vibePins")),
        )
    }

    private fun readMoods(o: JSONObject?): Map<String, MoodSample> {
        if (o == null) return emptyMap()
        val out = HashMap<String, MoodSample>()
        val keys = o.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val v = o.optJSONObject(k) ?: continue
            if (k.isNotEmpty()) out[k] = MoodSample.fromJson(v)
        }
        return out
    }

    private fun readPins(a: JSONArray?): List<VibePinData> {
        if (a == null) return emptyList()
        val out = ArrayList<VibePinData>()
        for (i in 0 until a.length()) a.optJSONObject(i)?.let { VibePinData.fromJson(it) }?.let(out::add)
        return out.take(24)
    }

    private fun readAliases(o: JSONObject?): Map<String, String> {
        if (o == null) return emptyMap()
        val out = HashMap<String, String>()
        val keys = o.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val v = o.optString(k, "")
            if (k.isNotEmpty() && v.isNotEmpty()) out[k] = v
        }
        return out
    }

    private fun stringList(array: JSONArray?): List<String> {
        if (array == null) return emptyList()
        val out = ArrayList<String>(array.length())
        for (i in 0 until array.length()) {
            val value = array.optString(i, "")
            if (value.isNotEmpty()) out.add(value)
        }
        return out
    }

    // ---- VK catalog persistence -------------------------------------------

    fun readVk(): VkSnapshot? {
        try {
            if (!metaFile.exists()) return null
            val meta = JSONObject(metaFile.readText())
            val account = meta.optLong("accountId", 0)
            if (account <= 0) return null
            val tracks = tracksFile.readText()
            val playlists = playlistsFile.readText()
            val index = if (indexFile.exists()) indexFile.readText() else "{}"
            return VkSnapshot(account, meta.optLong("syncedAt", 0), tracks, playlists, index)
        } catch (_: Exception) {
            return null
        }
    }

    fun writeVk(accountId: Long, syncedAt: Long, tracksRaw: String, playlistsRaw: String, indexRaw: String) {
        try {
            writeAtomic(tracksFile, tracksRaw)
            writeAtomic(playlistsFile, playlistsRaw)
            writeAtomic(indexFile, if (indexRaw.isBlank()) "{}" else indexRaw)
            writeAtomic(metaFile, JSONObject().put("accountId", accountId).put("syncedAt", syncedAt).toString())
        } catch (_: Exception) { /* the next sync will rewrite the catalog */ }
    }

    private fun writeAtomic(target: File, text: String) {
        val tmp = File(dir, target.name + ".tmp")
        tmp.writeText(text)
        if (!tmp.renameTo(target)) {
            target.writeText(text)
            tmp.delete()
        }
    }

    // ---- legacy Tauri library import --------------------------------------

    private fun legacyState(): SavedState {
        val legacy = readLegacy() ?: return SavedState()
        val s = legacy.settings
        return SavedState(
            settings = NativeSettings(
                displayName = s.optString("displayName", ""),
                accent = parseHexColor(s.optString("accent", "#b6f36a")),
                accentFollowsPalette = s.optString("palette", "").isEmpty(),
                palette = s.optString("palette", "graphite").let { if (it.isBlank()) "graphite" else it },
                textScale = s.optDouble("textScale", 1.0).toFloat().coerceIn(0.85f, 1.30f),
                ambientEffects = s.optBoolean("ambientEffects", true),
                density = s.optString("density", "comfortable"),
                style = s.optString("style", "soft"),
                reducedMotion = s.optBoolean("reducedMotion", false),
                lockscreenControls = s.optBoolean("lockscreenControls", true),
                visualizerEnabled = s.optBoolean("visualizerEnabled", true),
                volume = s.optDouble("volume", 0.85).toFloat().coerceIn(0f, 1f),
                shuffle = s.optBoolean("shuffle", false),
                repeat = s.optString("repeat", "off").let { if (it == "all" || it == "one") it else "off" },
                autoplay = s.optBoolean("autoplay", true),
                autoSkip = s.optBoolean("autoSkip", true),
                preferExplicit = s.optBoolean("preferExplicit", false),
                equalizerEnabled = s.optBoolean("equalizerEnabled", false),
                equalizerPreset = s.optString("equalizerPreset", "flat"),
            ),
            queue = stringList(legacy.state.optJSONArray("queue")),
            history = stringList(legacy.state.optJSONArray("history")),
            currentTrackId = legacy.state.optString("currentTrackId", "").takeIf { it.isNotBlank() && !legacy.state.isNull("currentTrackId") },
            position = legacy.state.optDouble("position", 0.0).coerceAtLeast(0.0),
        )
    }

    private class Legacy(val state: JSONObject, val settings: JSONObject)

    private fun readLegacy(): Legacy? {
        try {
            val file = File(legacyDir, "library.json")
            if (!file.exists()) return null
            val root = JSONObject(file.readText())
            val state = root.optJSONObject("state") ?: return null
            return Legacy(state, state.optJSONObject("settings") ?: JSONObject())
        } catch (_: Exception) {
            return null
        }
    }

    /** First launch after the update: the Tauri build stored its library in
     * library.json at the root of the app data directory. Convert the VK part
     * into the catalog + seed the publisher expects and remember the rest. */
    fun importLegacyVk(accountId: Long): VkSnapshot? {
        val legacy = readLegacy() ?: return null
        val state = legacy.state
        val rawTracks = state.optJSONArray("tracks") ?: return null
        val tracks = JSONArray()
        for (i in 0 until rawTracks.length()) {
            val t = rawTracks.optJSONObject(i) ?: continue
            if (t.optString("source", "") != "vk") continue
            val remote = t.optJSONObject("remote") ?: continue
            val owner = remote.optLong("ownerId", 0)
            val audio = remote.optLong("audioId", 0)
            if (owner <= 0 || audio <= 0) continue
            if (t.optString("id", "") != "vk-$owner-$audio") continue
            if (t.optString("url", "") != "vk-web://$owner/$audio") continue
            tracks.put(t)
        }
        if (tracks.length() == 0) return null
        val playlists = JSONArray()
        val rawPlaylists = state.optJSONArray("playlists")
        if (rawPlaylists != null) for (i in 0 until rawPlaylists.length()) {
            val p = rawPlaylists.optJSONObject(i) ?: continue
            val remote = p.optJSONObject("remote") ?: continue
            if (remote.optLong("ownerId", 0) <= 0 || remote.optLong("playlistId", 0) <= 0) continue
            playlists.put(p)
        }
        var index = "{}"
        try {
            val idxFile = File(legacyDir, "vk-web-cache-index.json")
            if (idxFile.exists()) {
                val obj = JSONObject(idxFile.readText())
                if (obj.optLong("accountId", 0) == accountId) index = (obj.optJSONObject("playlists") ?: JSONObject()).toString()
            }
        } catch (_: Exception) {}
        val snapshot = VkSnapshot(accountId, System.currentTimeMillis(), tracks.toString(), playlists.toString(), index)
        writeVk(accountId, snapshot.syncedAt, snapshot.tracksRaw, snapshot.playlistsRaw, snapshot.indexRaw)
        return snapshot
    }

    fun legacyAccountId(): Long {
        try {
            val file = File(legacyDir, "vk-web-session.json")
            if (file.exists()) {
                val o = JSONObject(file.readText())
                if (o.optBoolean("enabled", true)) return o.optLong("accountId", 0)
            }
        } catch (_: Exception) {}
        return 0
    }

    fun legacyDisplayName(): String = readLegacy()?.settings?.optString("displayName", "") ?: ""

    // ---- lyrics cache ------------------------------------------------------

    fun clearVk() {
        try { for (f in listOf(metaFile, tracksFile, playlistsFile, indexFile)) f.delete() } catch (_: Exception) { }
    }

    fun readLyricsCache(): JSONObject = try {
        if (lyricsFile.exists()) JSONObject(lyricsFile.readText()) else JSONObject()
    } catch (_: Exception) { JSONObject() }

    fun writeLyricsCache(obj: JSONObject) {
        val text = obj.toString()
        io.execute { try { writeAtomic(lyricsFile, text) } catch (_: Exception) {} }
    }

    companion object {
        fun parseHexColor(value: String, fallback: Long = 0xFFB6F36A): Long {
            val hex = value.trim().removePrefix("#")
            return try {
                when (hex.length) {
                    6 -> 0xFF000000 or hex.toLong(16)
                    8 -> hex.toLong(16)
                    else -> fallback
                }
            } catch (_: Exception) { fallback }
        }
    }
}

