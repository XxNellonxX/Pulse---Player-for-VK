package ru.vkplayer.desktop.data

import org.json.JSONArray
import org.json.JSONObject

/** Android org.json turns JSON null into the string "null" through optString,
 * so every nullable text field goes through this helper. */
fun jstr(o: JSONObject?, key: String): String = if (o == null || o.isNull(key)) "" else o.optString(key, "")

data class ArtistRef(val id: String, val name: String)

/** One playable row. Field names and JSON shape follow the shared Pulse track
 * contract so the VK web adapter can consume the same objects as a cache seed. */
data class Track(
    val id: String,
    val title: String,
    val artist: String,
    val album: String = "",
    val duration: Int = 0,
    val artwork: String? = null,
    val url: String = "",
    val source: String = "vk",
    val addedAt: Long = 0,
    val available: Boolean = true,
    val ownerId: Long = 0,
    val audioId: Long = 0,
    val inLibrary: Boolean = true,
    val searchResult: Boolean = false,
    val explicit: Boolean = false,
    val isrc: String? = null,
    val version: String? = null,
    val artistRefs: List<ArtistRef> = emptyList(),
) {
    val isVk: Boolean get() = source == "vk"

    fun toJson(): JSONObject {
        val o = JSONObject()
        o.put("id", id)
        o.put("title", title)
        o.put("artist", artist)
        o.put("album", album)
        o.put("duration", duration)
        if (artwork != null) o.put("artwork", artwork)
        o.put("url", url)
        o.put("source", source)
        o.put("addedAt", addedAt)
        o.put("available", available)
        o.put("explicit", explicit)
        if (isrc != null) o.put("isrc", isrc)
        if (version != null) o.put("version", version)
        if (artistRefs.isNotEmpty()) {
            val refs = JSONArray()
            for (ref in artistRefs) refs.put(JSONObject().put("id", ref.id).put("name", ref.name))
            o.put("artistRefs", refs)
        }
        if (ownerId > 0 && audioId > 0) {
            val remote = JSONObject()
                .put("ownerId", ownerId)
                .put("audioId", audioId)
                .put("inLibrary", inLibrary)
            if (searchResult) remote.put("searchResult", true)
            o.put("remote", remote)
        }
        return o
    }

    companion object {
        fun fromJson(o: JSONObject): Track {
            val remote = o.optJSONObject("remote")
            val refs = ArrayList<ArtistRef>()
            val rawRefs = o.optJSONArray("artistRefs")
            if (rawRefs != null) {
                for (i in 0 until rawRefs.length()) {
                    val r = rawRefs.optJSONObject(i) ?: continue
                    val name = r.optString("name", "")
                    if (name.isNotEmpty()) refs.add(ArtistRef(r.optString("id", ""), name))
                }
            }
            return Track(
                id = o.optString("id", ""),
                title = jstr(o, "title").ifBlank { "Без названия" },
                artist = jstr(o, "artist"),
                album = jstr(o, "album"),
                duration = o.optDouble("duration", 0.0).toInt().coerceAtLeast(0),
                artwork = jstr(o, "artwork").takeIf { it.startsWith("https://") },
                url = o.optString("url", ""),
                source = o.optString("source", "vk"),
                addedAt = o.optLong("addedAt", 0),
                available = o.optBoolean("available", true),
                ownerId = remote?.optLong("ownerId", 0) ?: 0,
                audioId = remote?.optLong("audioId", 0) ?: 0,
                inLibrary = remote?.optBoolean("inLibrary", true) ?: true,
                searchResult = remote?.optBoolean("searchResult", false) ?: false,
                explicit = o.optBoolean("explicit", false),
                isrc = jstr(o, "isrc").takeIf { it.isNotBlank() },
                version = jstr(o, "version").takeIf { it.isNotBlank() },
                artistRefs = refs,
            )
        }

        fun listFromArray(array: JSONArray?): List<Track> {
            if (array == null) return emptyList()
            val out = ArrayList<Track>(array.length())
            for (i in 0 until array.length()) {
                val o = array.optJSONObject(i) ?: continue
                val t = fromJson(o)
                if (t.id.isNotEmpty()) out.add(t)
            }
            return out
        }

        fun listFromJson(text: String?): List<Track> {
            if (text.isNullOrBlank()) return emptyList()
            return try { listFromArray(JSONArray(text)) } catch (_: Exception) { emptyList() }
        }
    }
}

data class Playlist(
    val id: String,
    val title: String,
    val description: String = "",
    val trackIds: List<String> = emptyList(),
    val artwork: String? = null,
    val createdAt: Long = 0,
    val syncedAt: Long = 0,
    val ownerId: Long = 0,
    val playlistId: Long = 0,
    val contentUnavailable: Boolean = false,
    val remoteTrackCount: Int = 0,
) {
    val isVk: Boolean get() = id.startsWith("vk-playlist-") && ownerId > 0
    val lockKey: String get() = "vk-playlist-$ownerId-$playlistId"

    companion object {
        fun parse(array: JSONArray?): List<Playlist> {
            if (array == null) return emptyList()
            val out = ArrayList<Playlist>(array.length())
            for (i in 0 until array.length()) {
                val o = array.optJSONObject(i) ?: continue
                val remote = o.optJSONObject("remote")
                val ids = ArrayList<String>()
                val rawIds = o.optJSONArray("trackIds")
                if (rawIds != null) for (j in 0 until rawIds.length()) {
                    val id = rawIds.optString(j, "")
                    if (id.isNotEmpty()) ids.add(id)
                }
                val id = o.optString("id", "")
                if (id.isEmpty()) continue
                out.add(
                    Playlist(
                        id = id,
                        title = jstr(o, "title").ifBlank { "Плейлист" },
                        description = jstr(o, "description"),
                        trackIds = ids,
                        artwork = jstr(o, "artwork").takeIf { it.startsWith("https://") },
                        createdAt = o.optLong("createdAt", 0),
                        syncedAt = o.optLong("syncedAt", 0),
                        ownerId = remote?.optLong("ownerId", 0) ?: 0,
                        playlistId = remote?.optLong("playlistId", 0) ?: 0,
                        contentUnavailable = o.optBoolean("contentUnavailable", false),
                        remoteTrackCount = o.optInt("remoteTrackCount", 0),
                    )
                )
            }
            return out
        }

        fun listFromJson(text: String?): List<Playlist> {
            if (text.isNullOrBlank()) return emptyList()
            return try { parse(JSONArray(text)) } catch (_: Exception) { emptyList() }
        }
    }
}

