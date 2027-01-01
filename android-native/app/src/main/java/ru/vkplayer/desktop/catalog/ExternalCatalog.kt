package ru.vkplayer.desktop.catalog

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import ru.vkplayer.desktop.data.Track
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.atomic.AtomicLong

data class ExternalSearchOutcome(val tracks: List<Track>?, val error: String?)

/** Public, keyless search for SoundCloud and Yandex Music. Both helpers run on
 * Dispatchers.IO and return Pulse tracks tagged with their real source. */
object ExternalCatalog {
    private const val UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    @Volatile private var soundCloudClient: String? = null
    @Volatile private var soundCloudClientAt: Long = 0L

    suspend fun search(source: String, query: String): ExternalSearchOutcome = withContext(Dispatchers.IO) {
        try {
            when (source) {
                "soundcloud" -> ExternalSearchOutcome(searchSoundCloud(query), null)
                "yandex" -> ExternalSearchOutcome(searchYandex(query), null)
                else -> ExternalSearchOutcome(emptyList(), null)
            }
        } catch (e: Exception) {
            val label = if (source == "soundcloud") "SoundCloud" else "Яндекс Музыка"
            ExternalSearchOutcome(null, "Не удалось получить ответ $label. Проверьте соединение и повторите.")
        }
    }

    private fun get(url: String, accept: String = "application/json,text/plain,*/*", timeoutMs: Int = 15000): String {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = 10000
        conn.readTimeout = timeoutMs
        conn.instanceFollowRedirects = true
        conn.setRequestProperty("User-Agent", UA)
        conn.setRequestProperty("Accept", accept)
        conn.setRequestProperty("Accept-Language", "ru-RU,ru;q=0.9,en;q=0.7")
        try {
            val code = conn.responseCode
            if (code !in 200..299) throw IllegalStateException("HTTP " + code)
            return conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    // ---- SoundCloud -------------------------------------------------------

    private fun soundCloudId(force: Boolean = false): String {
        val cached = soundCloudClient
        if (!force && cached != null && System.currentTimeMillis() - soundCloudClientAt < 20 * 60_000L) return cached
        val html = try { get("https://soundcloud.com/", "text/html", 14000) } catch (_: Exception) { get("https://m.soundcloud.com/", "text/html", 14000) }
        findClientId(html)?.let { soundCloudClient = it; soundCloudClientAt = System.currentTimeMillis(); return it }
        val scripts = Regex("<script[^>]+src=[\"']([^\"']+)[\"']").findAll(html).map { it.groupValues[1] }.filter { it.startsWith("https://") }.toList().reversed().take(7)
        for (src in scripts) {
            try {
                val js = get(src, "application/javascript", 14000)
                val id = findClientId(js)
                if (id != null) { soundCloudClient = id; soundCloudClientAt = System.currentTimeMillis(); return id }
            } catch (_: Exception) {}
        }
        throw IllegalStateException("SoundCloud client id not found")
    }

    private fun findClientId(text: String): String? {
        val patterns = listOf(
            Regex("""client_id\s*[:=]\s*["']?([A-Za-z0-9]{32})"""),
            Regex(""""client_id"\s*:\s*["']?([A-Za-z0-9]{32})"""),
            Regex("""clientId\s*[:=]\s*["']?([A-Za-z0-9]{32})"""),
        )
        for (p in patterns) p.find(text)?.groupValues?.getOrNull(1)?.let { if (it.length == 32) return it }
        return null
    }

    private fun searchSoundCloud(query: String): List<Track> {
        val q = URLEncoder.encode(query.trim(), "UTF-8").replace("+", "%20")
        fun request(id: String): JSONObject {
            val raw = get("https://api-v2.soundcloud.com/search/tracks?q=" + q + "&limit=30&offset=0&linked_partitioning=1&client_id=" + id)
            return JSONObject(raw)
        }
        val json = try {
            request(soundCloudId())
        } catch (_: Exception) {
            soundCloudId(force = true).let { request(it) }
        }
        val arr = json.optJSONArray("collection") ?: return emptyList()
        val out = ArrayList<Track>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val id = o.opt("id")?.toString()?.takeIf { it.isNotEmpty() } ?: continue
            if (o.optString("policy", "") == "BLOCK" || o.optBoolean("streamable", true).not()) continue
            val user = o.optJSONObject("user")
            val artwork = o.optString("artwork_url", "").takeIf { it.startsWith("https://") }?.replace("-large.", "-t500x500.")?.replace("large.", "t500x500.")
            val title = o.optString("title", "").trim().ifEmpty { "Без названия" }
            val artist = user?.optString("username", "")?.trim().orEmpty().ifEmpty { "SoundCloud" }
            val duration = (o.optLong("duration", 0L) / 1000L).toInt().coerceAtLeast(0)
            val permalink = o.optString("permalink_url", "")
            out.add(
                Track(
                    id = "sc-" + id,
                    title = title,
                    artist = artist,
                    album = "",
                    duration = duration,
                    artwork = artwork,
                    url = permalink,
                    source = "soundcloud",
                    available = true,
                    inLibrary = false,
                    searchResult = true,
                )
            )
        }
        return out
    }

    // ---- Yandex Music -----------------------------------------------------

    private fun searchYandex(query: String): List<Track> {
        val q = URLEncoder.encode(query.trim(), "UTF-8").replace("+", "%20")
        val html = get("https://music.yandex.ru/search?text=" + q, "text/html,application/xhtml+xml", 20000)
        val marker = """"type":"track","data":"""
        var source = if (html.contains(marker)) html else html.replace("\"", "\"")
        val seen = HashSet<String>()
        val out = ArrayList<Track>()
        var from = 0
        while (out.size < 40) {
            val at = source.indexOf(marker, from)
            if (at < 0) break
            val brace = source.indexOf('{', at + marker.length)
            if (brace < 0) break
            val raw = extractObject(source, brace) ?: run { from = at + marker.length; continue }
            from = at + marker.length
            val o = try { JSONObject(raw) } catch (_: Exception) { continue }
            val id = o.opt("id")?.toString().orEmpty()
            if (id.isEmpty() || !seen.add(id)) continue
            if (!o.optBoolean("isAvailable", true) || o.optBoolean("isRemoved", false)) continue
            val title = o.optString("title", "").trim().ifEmpty { "Без названия" }
            val artistsArr = o.optJSONArray("artists")
            val artists = ArrayList<String>()
            if (artistsArr != null) for (j in 0 until artistsArr.length()) {
                val name = artistsArr.optJSONObject(j)?.optString("name", "").orEmpty().trim()
                if (name.isNotEmpty()) artists.add(name)
            }
            val albums = o.optJSONArray("albums")
            val album = albums?.optJSONObject(0)?.optString("title", "").orEmpty()
            val cover = o.optString("coverUri", "").takeIf { it.isNotBlank() }?.let { uri ->
                "https://" + uri.replace("%%", "400x400").trimStart('/', 'h', 't', 'p', 's', ':')
            }
            val duration = (o.optLong("durationMs", 0L) / 1000L).toInt().coerceAtLeast(0)
            out.add(
                Track(
                    id = "ya-" + id,
                    title = title,
                    artist = artists.joinToString(", ").ifEmpty { "Яндекс Музыка" },
                    album = album,
                    duration = duration,
                    artwork = cover,
                    url = "https://music.yandex.ru/track/" + id,
                    source = "yandex",
                    available = true,
                    inLibrary = false,
                    searchResult = true,
                )
            )
        }
        return out.distinctBy { it.id }
    }

    /** Returns a balanced JSON object from the first brace, respecting strings. */
    private fun extractObject(text: String, start: Int): String? {
        var depth = 0
        var inString = false
        var escaped = false
        var i = start
        while (i < text.length) {
            val c = text[i]
            if (inString) {
                if (escaped) escaped = false
                else if (c == '\\') escaped = true
                else if (c == '"') inString = false
            } else {
                when (c) {
                    '"' -> inString = true
                    '{' -> depth++
                    '}' -> {
                        depth--
                        if (depth == 0) return text.substring(start, i + 1)
                    }
                }
            }
            i++
        }
        return null
    }
}

