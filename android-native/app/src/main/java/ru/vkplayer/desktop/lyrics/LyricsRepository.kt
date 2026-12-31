package ru.vkplayer.desktop.lyrics

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import ru.vkplayer.desktop.data.Store
import ru.vkplayer.desktop.data.Track
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

data class LyricLine(val time: Double, val text: String)

data class Lyrics(
    val lines: List<LyricLine>,
    val plain: List<String>,
    val synced: Boolean,
    val source: String,
    val trackId: String,
) {
    fun indexAt(position: Double): Int {
        if (!synced || lines.isEmpty()) return -1
        var lo = 0
        var hi = lines.size - 1
        var ans = -1
        while (lo <= hi) {
            val mid = (lo + hi) ushr 1
            if (lines[mid].time <= position + 0.15) { ans = mid; lo = mid + 1 } else hi = mid - 1
        }
        return ans
    }
}

/**
 * Finds timed lyrics for a track. Sources are asked in parallel so the user
 * waits for the fastest useful answer: LRCLIB (synced + plain) and lyrics.ovh
 * as a plain-text fallback. Results are cached on disk per track id.
 */
class LyricsRepository(private val store: Store) {
    private val memory = ConcurrentHashMap<String, Any>()
    private val cache: JSONObject by lazy { store.readLyricsCache() }
    private val dirty = AtomicBoolean(false)
    private val none = Any()

    private fun cachedLyrics(trackId: String): Lyrics? {
        val mem = memory[trackId]
        if (mem != null) return if (mem === none) null else mem as Lyrics
        val entry = cache.optJSONObject(trackId) ?: return null
        val age = System.currentTimeMillis() - entry.optLong("at", 0)
        val found = !entry.optBoolean("none", false)
        if ((found && age > 14L * 86400_000L) || (!found && age > 12L * 3600_000L)) return null
        if (!found) { memory[trackId] = none; return null }
        val lyrics = decode(entry, trackId)
        if (lyrics == null) { memory[trackId] = none; return null }
        memory[trackId] = lyrics
        return lyrics
    }

    private fun decode(o: JSONObject, trackId: String): Lyrics? {
        val lines = ArrayList<LyricLine>()
        val raw = o.optJSONArray("lines")
        if (raw != null) for (i in 0 until raw.length()) {
            val pair = raw.optJSONArray(i) ?: continue
            val t = pair.optDouble(0, -1.0)
            val text = pair.optString(1, "")
            if (t >= 0 && text.isNotBlank()) lines.add(LyricLine(t, text))
        }
        val plain = ArrayList<String>()
        val plainRaw = o.optJSONArray("plain")
        if (plainRaw != null) for (i in 0 until plainRaw.length()) {
            val s = plainRaw.optString(i, "")
            if (s.isNotBlank()) plain.add(s)
        }
        if (lines.isEmpty() && plain.isEmpty()) return null
        return Lyrics(lines, plain, lines.isNotEmpty(), o.optString("source", "lrclib"), trackId)
    }

    private fun encode(trackId: String, lyrics: Lyrics?) {
        try {
            synchronized(cache) {
                val entry = JSONObject()
                if (lyrics == null) {
                    entry.put("none", true)
                } else {
                    val arr = JSONArray()
                    for (l in lyrics.lines) arr.put(JSONArray().put(l.time).put(l.text))
                    entry.put("lines", arr)
                    entry.put("plain", JSONArray(lyrics.plain))
                    entry.put("source", lyrics.source)
                }
                entry.put("at", System.currentTimeMillis())
                cache.put(trackId, entry)
                if (cache.length() > 400) {
                    val keys = cache.keys()
                    val oldest = ArrayList<String>()
                    while (keys.hasNext() && oldest.size < 60) oldest.add(keys.next())
                    for (k in oldest) if (k != trackId) cache.remove(k)
                }
            }
            dirty.set(true)
            store.writeLyricsCache(cache)
        } catch (_: Exception) { }
    }

    suspend fun load(track: Track): Lyrics? {
        val hit = withContext(Dispatchers.IO) { cachedLyrics(track.id) }
        if (hit != null) return hit
        if (memory[track.id] === none) return null
        val found = withContext(Dispatchers.IO) { fetch(track) }
        memory[track.id] = found ?: none
        encode(track.id, found)
        return found
    }

    // ---- network -------------------------------------------------------------

    private suspend fun fetch(track: Track): Lyrics? = coroutineScope {
        val rawTitle = track.title.trim()
        val rawArtist = track.artist.trim()
        if (rawTitle.isBlank()) return@coroutineScope null
        currentDuration = track.duration
        val cleanTitle = cleanTitle(rawTitle)
        val mainArtist = rawArtist.split(",", "&", " feat", " ft.", " x ").firstOrNull()?.trim().orEmpty().ifBlank { rawArtist }

        val a = async { lrclibSearch("track_name", cleanTitle, "artist_name", mainArtist) }
        val b = async { lrclibSearch("q", (mainArtist + " " + cleanTitle).trim(), null, null) }
        val c = async { lyricsOvh(mainArtist, cleanTitle) }

        val first = a.await()
        if (first != null && first.synced) { c.cancel(); b.cancel(); return@coroutineScope first }
        val second = b.await()
        if (second != null && second.synced) { c.cancel(); return@coroutineScope second }
        val third = c.await()
        val best = listOfNotNull(first, second).maxByOrNull { score(it) }
        when {
            best != null -> best
            third != null -> third
            else -> {
                // Last attempt: the full title including brackets and the whole artist line.
                val d = async { lrclibSearch("q", (rawArtist + " " + rawTitle).trim(), null, null) }
                val e = async { lrclibSearch("track_name", rawTitle, "artist_name", rawArtist) }
                val fourth = d.await()
                if (fourth != null && fourth.synced) { e.cancel(); fourth } else (e.await() ?: fourth)
            }
        }
    }

    private fun score(l: Lyrics): Int {
        var s = if (l.synced) 1000 else 100
        if (l.synced) s += minOf(l.lines.size, 60)
        return s
    }

    private suspend fun lrclibSearch(k1: String, v1: String, k2: String?, v2: String?): Lyrics? {
        val url = buildString {
            append("https://lrclib.net/api/search?")
            append(k1).append("=").append(enc(v1))
            if (k2 != null && v2 != null) append("&").append(k2).append("=").append(enc(v2))
        }
        return withContext(Dispatchers.IO) {
            val body = httpGet(url) ?: return@withContext null
            try {
                val arr = JSONArray(body)
                var best: JSONObject? = null
                var bestScore = Int.MIN_VALUE
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val synced = o.optString("syncedLyrics", "").takeIf { !o.isNull("syncedLyrics") && it.isNotBlank() }
                    val plain = o.optString("plainLyrics", "").takeIf { !o.isNull("plainLyrics") && it.isNotBlank() }
                    if (synced == null && plain == null) continue
                    var score = if (synced != null) 50 else 10
                    val d = o.optInt("duration", 0)
                    if (d > 0) {
                        val diff = if (currentDuration > 0) kotlin.math.abs(d - currentDuration) else 0
                        score += if (diff <= 2) 40 else if (diff <= 6) 25 else if (diff <= 12) 10 else -5
                    }
                    if (score > bestScore) { bestScore = score; best = o }
                }
                best?.let { toLyrics(it) }
            } catch (_: Exception) { null }
        }
    }

    @Volatile private var currentDuration: Int = 0

    private fun toLyrics(o: JSONObject): Lyrics? {
        val syncedRaw = o.optString("syncedLyrics", "")
        val plainRaw = o.optString("plainLyrics", "")
        val lines = if (syncedRaw.isNotBlank()) parseLrc(syncedRaw) else emptyList()
        val plain = plainRaw.split('\n').map { it.trim() }.filter { it.isNotEmpty() }
        if (lines.isEmpty() && plain.isEmpty()) return null
        return Lyrics(lines, if (plain.isNotEmpty()) plain else lines.map { it.text }, lines.isNotEmpty(), "lrclib", "")
    }

    private suspend fun lyricsOvh(artist: String, title: String): Lyrics? {
        if (artist.isBlank() || title.isBlank()) return null
        val url = "https://api.lyrics.ovh/v1/" + enc(artist) + "/" + enc(title)
        return withContext(Dispatchers.IO) {
            val body = httpGet(url) ?: return@withContext null
            try {
                val text = JSONObject(body).optString("lyrics", "")
                val lines = text.split('\n').map { it.trim() }.filter { it.isNotEmpty() }
                if (lines.isEmpty()) null else Lyrics(emptyList(), lines, false, "lyrics.ovh", "")
            } catch (_: Exception) { null }
        }
    }

    private fun httpGet(url: String): String? {
        var conn: HttpURLConnection? = null
        try {
            conn = URL(url).openConnection() as HttpURLConnection
            conn.connectTimeout = 4500
            conn.readTimeout = 5500
            conn.instanceFollowRedirects = true
            conn.setRequestProperty("User-Agent", "Pulse Player (Android; github.com/XxNellonxX/Pulse---Player-for-VK)")
            conn.setRequestProperty("Accept", "application/json")
            if (conn.responseCode !in 200..299) return null
            return conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } catch (_: Exception) {
            return null
        } finally {
            try { conn?.disconnect() } catch (_: Exception) { }
        }
    }

    companion object {
        fun enc(v: String): String = URLEncoder.encode(v, "UTF-8").replace("+", "%20")

        fun cleanTitle(raw: String): String {
            var s = raw
            for (pair in listOf('(' to ')', '[' to ']')) {
                var guard = 0
                while (guard++ < 6) {
                    val a = s.indexOf(pair.first)
                    val b = if (a >= 0) s.indexOf(pair.second, a) else -1
                    if (a < 0 || b < 0) break
                    s = (s.substring(0, a) + " " + s.substring(b + 1)).trim()
                }
            }
            s = s.replace(Regex("(?i)\\s*[-–—]\\s*(remaster(ed)?.*|official.*|lyric.*|audio.*|video.*)"), "").trim()
            return s.ifBlank { raw.trim() }
        }

        /** Parses LRC text: [mm:ss.xx] lines, several timestamps per line allowed. */
        fun parseLrc(text: String): List<LyricLine> {
            val out = ArrayList<LyricLine>()
            for (rawLine in text.split('\n')) {
                var rest = rawLine.trim()
                val times = ArrayList<Double>()
                while (rest.startsWith("[")) {
                    val end = rest.indexOf(']')
                    if (end <= 1) break
                    val tag = rest.substring(1, end)
                    val t = parseTimestamp(tag)
                    rest = rest.substring(end + 1).trim()
                    if (t != null) times.add(t)
                }
                if (times.isEmpty()) continue
                val body = stripWordTimes(rest)
                if (body.isBlank()) continue
                for (t in times) out.add(LyricLine(t, body))
            }
            out.sortBy { it.time }
            return out
        }

        private fun parseTimestamp(tag: String): Double? {
            val parts = tag.trim().split(':', '.')
            if (parts.size < 2) return null
            val m = parts[0].trim().toIntOrNull() ?: return null
            val s = parts[1].trim().toIntOrNull() ?: return null
            if (m < 0 || s < 0 || s > 59) return null
            var frac = 0.0
            if (parts.size >= 3) {
                val f = parts[2].filter { it.isDigit() }
                if (f.isNotEmpty()) frac = when (f.length) {
                    1 -> f.toDouble() / 10.0
                    2 -> f.toDouble() / 100.0
                    else -> f.take(3).toDouble() / 1000.0
                }
            }
            return m * 60.0 + s + frac
        }

        private fun stripWordTimes(text: String): String {
            if (!text.contains('<')) return text.trim()
            val sb = StringBuilder()
            var i = 0
            while (i < text.length) {
                val c = text[i]
                if (c == '<') {
                    val e = text.indexOf('>', i)
                    if (e in (i + 1)..(i + 13)) {
                        val inner = text.substring(i + 1, e)
                        if (inner.isNotEmpty() && inner[0].isDigit() && inner.contains(':')) { i = e + 1; continue }
                    }
                }
                sb.append(c)
                i++
            }
            return sb.toString().trim()
        }
    }
}
