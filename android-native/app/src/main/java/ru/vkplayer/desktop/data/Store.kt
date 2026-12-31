package ru.vkplayer.desktop.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

data class NativeSettings(
    val displayName: String = "",
    val accent: Long = 0xFFB6F36A,
    val lockscreenControls: Boolean = true,
    val visualizerEnabled: Boolean = true,
    val volume: Float = 0.8f,
    val shuffle: Boolean = false,
    val repeat: String = "off",
)

data class SavedState(
    val settings: NativeSettings = NativeSettings(),
    val queue: List<String> = emptyList(),
    val history: List<String> = emptyList(),
    val currentTrackId: String? = null,
    val position: Double = 0.0,
    val extras: List<Track> = emptyList(),
    val aliases: Map<String, String> = emptyMap(),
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

    fun writeState(state: SavedState) {
        val json = stateToJson(state).toString()
        io.execute {
            try {
                val tmp = File(dir, "pulse-native-state.json.tmp")
                tmp.writeText(json)
                tmp.renameTo(stateFile)
            } catch (_: Exception) { /* preferences are best-effort */ }
        }
    }

    fun flush() { try { io.submit {}.get() } catch (_: Exception) {} }

    private fun stateToJson(state: SavedState): JSONObject {
        val s = state.settings
        val settings = JSONObject()
            .put("displayName", s.displayName)
            .put("accent", s.accent)
            .put("lockscreenControls", s.lockscreenControls)
            .put("visualizerEnabled", s.visualizerEnabled)
            .put("volume", s.volume.toDouble())
            .put("shuffle", s.shuffle)
            .put("repeat", s.repeat)
        return JSONObject()
            .put("version", 1)
            .put("settings", settings)
            .put("queue", JSONArray(state.queue))
            .put("history", JSONArray(state.history))
            .put("currentTrackId", state.currentTrackId ?: JSONObject.NULL)
            .put("position", state.position)
            .put("extras", JSONArray().also { arr -> for (t in state.extras) arr.put(t.toJson()) })
            .put("aliases", JSONObject().also { obj -> for ((k, v) in state.aliases) obj.put(k, v) })
    }

    private fun stateFromJson(o: JSONObject): SavedState {
        val s = o.optJSONObject("settings") ?: JSONObject()
        val settings = NativeSettings(
            displayName = s.optString("displayName", ""),
            accent = s.optLong("accent", 0xFFB6F36A),
            lockscreenControls = s.optBoolean("lockscreenControls", true),
            visualizerEnabled = s.optBoolean("visualizerEnabled", true),
            volume = s.optDouble("volume", 0.85).toFloat().coerceIn(0f, 1f),
            shuffle = s.optBoolean("shuffle", false),
            repeat = s.optString("repeat", "off").let { if (it == "all" || it == "one") it else "off" },
        )
        return SavedState(
            settings = settings,
            queue = stringList(o.optJSONArray("queue")),
            history = stringList(o.optJSONArray("history")),
            currentTrackId = o.optString("currentTrackId", "").takeIf { it.isNotBlank() && !o.isNull("currentTrackId") },
            position = o.optDouble("position", 0.0).coerceAtLeast(0.0),
            extras = Track.listFromArray(o.optJSONArray("extras")),
            aliases = readAliases(o.optJSONObject("aliases")),
        )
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
                lockscreenControls = s.optBoolean("lockscreenControls", true),
                visualizerEnabled = s.optBoolean("visualizerEnabled", true),
                volume = s.optDouble("volume", 0.85).toFloat().coerceIn(0f, 1f),
                shuffle = s.optBoolean("shuffle", false),
                repeat = s.optString("repeat", "off").let { if (it == "all" || it == "one") it else "off" },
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

