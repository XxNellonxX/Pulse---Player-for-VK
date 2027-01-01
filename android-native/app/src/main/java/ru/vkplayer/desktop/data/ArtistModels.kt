package ru.vkplayer.desktop.data

import org.json.JSONObject

data class PulseArtist(
    val id: String,
    val name: String,
    val photo: String? = null,
    val followed: Boolean = false,
    val canFollow: Boolean = true,
    val bio: String = "",
    val listeners: Long = 0,
    val followers: Long = 0,
    val tracks: List<Track> = emptyList(),
    val releases: List<PulseRelease> = emptyList(),
) {
    companion object {
        fun fromJson(o: JSONObject): PulseArtist? {
            val id = o.optString("id", "")
            if (id.isEmpty()) return null
            val releases = ArrayList<PulseRelease>()
            val arr = o.optJSONArray("releases")
            if (arr != null) for (i in 0 until arr.length()) arr.optJSONObject(i)?.let { PulseRelease.fromJson(it) }?.let(releases::add)
            return PulseArtist(
                id = id,
                name = jstr(o, "name").ifBlank { "Артист" },
                photo = jstr(o, "photo").takeIf { it.startsWith("https://") },
                followed = o.optBoolean("followed", false),
                canFollow = o.optBoolean("canFollow", true),
                bio = jstr(o, "bio"),
                listeners = o.optLong("listeners", 0),
                followers = o.optLong("followers", 0),
                tracks = Track.listFromArray(o.optJSONArray("tracks")),
                releases = releases,
            )
        }

        fun listFromArray(a: org.json.JSONArray?): List<PulseArtist> {
            if (a == null) return emptyList()
            val out = ArrayList<PulseArtist>()
            for (i in 0 until a.length()) a.optJSONObject(i)?.let { fromJson(it) }?.let(out::add)
            return out
        }
    }
}

data class PulseRelease(
    val id: String,
    val ownerId: Long,
    val playlistId: Long,
    val title: String,
    val artist: String = "",
    val artwork: String? = null,
    val kind: String = "release",
    val year: Int = 0,
    val trackCount: Int = 0,
    val tracks: List<Track> = emptyList(),
) {
    companion object {
        fun fromJson(o: JSONObject): PulseRelease? {
            val id = o.optString("id", "")
            if (id.isEmpty()) return null
            return PulseRelease(
                id = id,
                ownerId = o.optLong("ownerId", 0),
                playlistId = o.optLong("playlistId", 0),
                title = jstr(o, "title").ifBlank { "Релиз" },
                artist = jstr(o, "artist"),
                artwork = jstr(o, "artwork").takeIf { it.startsWith("https://") },
                kind = o.optString("kind", "release"),
                year = o.optInt("year", 0),
                trackCount = o.optInt("trackCount", 0),
                tracks = Track.listFromArray(o.optJSONArray("tracks")),
            )
        }

        fun listFromArray(a: org.json.JSONArray?): List<PulseRelease> {
            if (a == null) return emptyList()
            val out = ArrayList<PulseRelease>()
            for (i in 0 until a.length()) a.optJSONObject(i)?.let { fromJson(it) }?.let(out::add)
            return out
        }
    }
}

data class SnippetClip(val trackId: String, val from: Double, val to: Double) {
    companion object {
        fun fromJson(o: JSONObject?): SnippetClip? {
            if (o == null) return null
            val id = o.optString("trackId", "")
            if (id.isEmpty()) return null
            return SnippetClip(id, o.optDouble("from", 0.0), o.optDouble("to", 0.0))
        }
    }
}

