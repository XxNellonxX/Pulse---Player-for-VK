package ru.vkplayer.desktop.vibe

import ru.vkplayer.desktop.data.MoodSample
import ru.vkplayer.desktop.data.Track
import ru.vkplayer.desktop.data.VibePinData
import java.util.Calendar
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.floor

data class DialValue(val energy: Float = 0.58f, val dark: Float = 0.38f, val novelty: Float = 0.35f)

data class VibeCapsule(
    val id: String,
    val title: String,
    val subtitle: String,
    val description: String,
    val kind: String,
    val tone: String,
    val trackIds: List<String>,
    val pinned: Boolean = false,
)

data class VibeMatch(val track: Track, val score: Float, val reasons: List<String>)

data class MixPick(val track: Track, val reason: String, val discovery: Boolean)

fun dialTitle(value: DialValue): String = when {
    value.energy > 0.7f && value.dark > 0.6f -> "Ночь на полной"
    value.energy > 0.68f -> "На разогреве"
    value.dark > 0.66f -> "Глубокий вечер"
    value.novelty > 0.7f -> "В неизвестное"
    value.novelty < 0.22f -> "Только своё"
    else -> "Ровный пульс"
}

object VibeEngine {
    private fun norm(value: String): String = value.lowercase().replace('ё', 'е').replace(Regex("[^a-zа-я0-9]+"), " ").trim()

    fun jitter(id: String, seed: Int): Float {
        var hash = seed
        for (c in id) hash = (hash xor c.code) * 16777619
        return ((hash.toLong() and 0xFFFFFFFFL).toFloat() / 4294967296f)
    }

    private fun artistKey(track: Track): String = norm(track.artist.substringBefore(","))
    private fun affinity(history: List<String>, library: Map<String, Track>): Map<String, Float> {
        val map = HashMap<String, Float>()
        history.take(120).forEachIndexed { index, id ->
            val t = library[id] ?: return@forEachIndexed
            val key = artistKey(t)
            if (key.isNotEmpty()) map[key] = (map[key] ?: 0f) + exp((-index / 35.0)).toFloat()
        }
        return map
    }

    fun vector(track: Track, moods: Map<String, MoodSample>): Triple<Float, Float, Float> {
        val mood = moods[track.id]
        if (mood != null && mood.confidence >= 0.15f) return Triple(mood.energy, mood.dark, mood.confidence)
        val dur = track.duration
        var energy = when { dur in 1..185 -> 0.68f; dur > 265 -> 0.44f; dur > 0 -> 0.57f; else -> 0.55f }
        if (track.explicit) energy = (energy + 0.06f).coerceAtMost(1f)
        val dark = when { dur > 250 -> 0.58f; dur in 1..170 -> 0.34f; else -> 0.42f }
        return Triple(energy, dark, 0.15f)
    }

    private fun distance(a: Float, b: Float): Float = abs(a - b)

    /** Similar tracks only from the user's own library. */
    fun similarTracks(seeds: List<Track>, library: List<Track>, history: List<String>, moods: Map<String, MoodSample>, limit: Int = 30, seed: Int = 0): List<VibeMatch> {
        if (seeds.isEmpty()) return emptyList()
        val seedIds = seeds.map { it.id }.toSet()
        val byId = library.associateBy { it.id }
        val aff = affinity(history, byId)
        val recent = history.withIndex().associate { it.value to it.index }
        val seedArtists = seeds.map { artistKey(it) }.filter { it.isNotEmpty() }.toSet()
        val seedRefs = seeds.flatMap { it.artistRefs }.map { it.id }.toSet()
        val seedTitles = seeds.flatMap { norm(it.title).split(" ") }.filter { it.length > 2 }.toSet()
        val seedVec = seeds.map { vector(it, moods) }
        val seedEnergy = seedVec.map { it.first }.average().toFloat()
        val seedDark = seedVec.map { it.second }.average().toFloat()
        val out = ArrayList<VibeMatch>()
        for (t in library) {
            if (t.id in seedIds) continue
            var score = jitter(t.id, seed) * 0.6f
            val reasons = ArrayList<String>()
            val a = artistKey(t)
            if (a.isNotEmpty() && a in seedArtists) { score += 5.5f; reasons.add("Тот же исполнитель") }
            if (t.artistRefs.any { it.id in seedRefs }) { score += 3f; if (reasons.isEmpty()) reasons.add("Тот же исполнитель") }
            val titleTokens = norm(t.title).split(" ").filter { it.length > 2 }
            val overlap = titleTokens.count { it in seedTitles }
            if (overlap > 0) { score += minOf(2.5f, overlap * 0.8f); if (overlap >= 2 && "Похожее название" !in reasons) reasons.add("Похожее название") }
            val v = vector(t, moods)
            val moodDist = (distance(v.first, seedEnergy) + distance(v.second, seedDark)) / 2f
            val moodContribution = (1f - moodDist).coerceIn(0f, 1f)
            score += moodContribution * 4.2f * maxOf(0.25f, minOf(1f, v.third + 0.1f))
            if (v.third >= 0.3f && moodDist < 0.22f) reasons.add("Похожее звучание")
            val durations = seeds.map { it.duration }.filter { it > 0 }
            val durSeed = if (durations.isEmpty()) null else durations.average().toFloat()
            if (durSeed != null && durSeed > 0f && t.duration > 0) {
                val dd = abs(t.duration - durSeed) / maxOf(durSeed, 1f)
                if (dd < 0.12f) { score += 0.8f; reasons.add("Похожий темп и длина") }
            }
            val af = aff[a] ?: 0f
            if (af > 0f) { score += minOf(2.4f, af * 0.7f); reasons.add("Из вашей истории") }
            val rec = recent[t.id]
            if (rec != null) score -= exp((-rec / 40.0)).toFloat() * 1.2f
            if (reasons.isEmpty()) reasons.add("Близко к вашему выбору")
            out.add(VibeMatch(t, score, reasons.distinct().take(2)))
        }
        return out.sortedByDescending { it.score }.take(limit)
    }

    /** Ranking for Pulse Mix: mood fit, history affinity, novelty and artist variety. */
    fun pulseMix(library: List<Track>, discovery: List<Track>, history: List<String>, dial: DialValue, moods: Map<String, MoodSample>, limit: Int, seed: Int): List<MixPick> {
        if (library.isEmpty() && discovery.isEmpty()) return emptyList()
        val byId = library.associateBy { it.id }
        val aff = affinity(history, byId)
        val recent = history.withIndex().associate { it.value to it.index }
        val seen = HashSet<String>()
        val pool = ArrayList<Triple<Track, Float, Boolean>>()
        fun addCandidates(list: List<Track>, isDiscovery: Boolean) {
            for (t in list) {
                if (!seen.add(t.id)) continue
                val v = vector(t, moods)
                val fit = 1f - (distance(v.first, dial.energy) + distance(v.second, dial.dark)) / 2f
                val a = artistKey(t)
                val af = aff[a] ?: 0f
                val rec = recent[t.id]
                var score = fit * 7.5f * (0.65f + v.third * 0.5f)
                score += minOf(3.2f, af * (if (isDiscovery) 0.8f else 0.45f))
                if (rec != null) score -= exp((-rec / 25.0)).toFloat() * (1.1f + (0.35f - dial.novelty) * 1.4f)
                if (isDiscovery) score += 1.6f + dial.novelty * 3.2f
                score += jitter(t.id, seed) * 2.2f
                pool.add(Triple(t, score, isDiscovery))
            }
        }
        addCandidates(discovery, true)
        addCandidates(library, false)
        pool.sortByDescending { it.second }
        val ratio = if (dial.novelty <= 0.35f) 0.08f + dial.novelty / 0.35f * 0.27f else 0.35f + (dial.novelty - 0.35f) / 0.65f * 0.2f
        val availableDiscovery = pool.count { it.third }
        val budget = minOf(limit, availableDiscovery, maxOf(kotlin.math.round(limit * ratio).toInt(), limit - (pool.size - availableDiscovery)), if (limit > 1 && dial.novelty > 0f) 1 else 0)
        val remaining = pool.toMutableList()
        val result = ArrayList<MixPick>()
        val lastArtists = ArrayList<String>()
        while (result.size < limit && remaining.isNotEmpty()) {
            var bestIndex = -1
            var bestScore = Float.NEGATIVE_INFINITY
            val discoveries = result.count { it.discovery }
            val recentArtists = lastArtists.takeLast(8)
            for (i in remaining.indices) {
                val row = remaining[i]
                if (row.third && discoveries >= budget) continue
                val a = artistKey(row.first)
                var score = row.second
                score -= recentArtists.count { it == a } * 0.85f
                if (lastArtists.lastOrNull() == a) score -= 3.2f + (0.35f - dial.novelty) * 2.5f
                if (score > bestScore) { bestScore = score; bestIndex = i }
            }
            if (bestIndex < 0) break
            val chosen = remaining.removeAt(bestIndex)
            lastArtists.add(artistKey(chosen.first))
            val v = vector(chosen.first, moods)
            val reason = when {
                chosen.third -> "Новое из VK"
                v.third >= 0.3f -> "Попадает в настроение"
                else -> "Из вашей библиотеки"
            }
            result.add(MixPick(chosen.first, reason, chosen.third))
        }
        return result
    }

    private fun topByTarget(library: List<Track>, moods: Map<String, MoodSample>, history: List<String>, energy: Float, dark: Float, limit: Int, seed: Int, recentBoost: Boolean = false): List<String> {
        val byId = library.associateBy { it.id }
        val aff = affinity(history, byId)
        return library.map { t ->
            val v = vector(t, moods)
            var score = (1f - (distance(v.first, energy) + distance(v.second, dark)) / 2f) * 6f * (0.65f + v.third * 0.4f)
            score += minOf(2.5f, (aff[artistKey(t)] ?: 0f) * 0.7f)
            if (recentBoost && t.id in history.take(40)) score += 1.2f
            score -= if (t.id in history.take(8)) 1.5f else 0f
            score += jitter(t.id, seed) * 1.4f
            t.id to score
        }.sortedByDescending { it.second }.take(limit).map { it.first }
    }

    fun buildCapsules(library: List<Track>, history: List<String>, moods: Map<String, MoodSample>, pins: List<VibePinData>, seed: Int): List<VibeCapsule> {
        if (library.isEmpty()) return emptyList()
        val byId = library.associateBy { it.id }
        val out = ArrayList<VibeCapsule>()
        val cal = Calendar.getInstance()
        val hour = cal.get(Calendar.HOUR_OF_DAY)
        val month = cal.get(Calendar.MONTH)
        val fetchedAt = System.currentTimeMillis()
        val period = when (hour) { in 5..11 -> "morning"; in 12..17 -> "day"; in 18..22 -> "evening"; else -> "night" }
        val periodTitle = when (period) { "morning" -> "Утро"; "day" -> "День"; "evening" -> "Вечер"; else -> "Ночь" }
        val periodDesc = when (period) { "morning" -> "Мягкий старт дня"; "day" -> "Ритм и движение"; "evening" -> "Тёплый закат"; else -> "Тихие глубины" }
        val (pe, pd) = when (period) { "morning" -> .52f to .28f; "day" -> .68f to .34f; "evening" -> .55f to .48f; else -> .38f to .64f }
        out.add(VibeCapsule("moment:" + period, "Сейчас · " + periodTitle, periodDesc, "Подборка под время суток и вашу историю. Чем больше треков вы слушаете, тем точнее Pulse попадает в настроение.", "moment", period, topByTarget(library, moods, history, pe, pd, 30, seed + period.hashCode(), recentBoost = true)))
        val season = when (month) { in 2..4 -> "spring"; in 5..7 -> "summer"; in 8..10 -> "autumn"; else -> "winter" }
        val seasonTitle = when (season) { "spring" -> "Весна"; "summer" -> "Лето"; "autumn" -> "Осень"; else -> "Зима" }
        val seasonDesc = when (season) { "spring" -> "Свежесть и лёгкий ритм"; "summer" -> "Тепло и движение"; "autumn" -> "Меланхолия и глубина"; else -> "Уют и тихий свет" }
        val (se, sd) = when (season) { "spring" -> .58f to .30f; "summer" -> .70f to .32f; "autumn" -> .50f to .52f; else -> .42f to .54f }
        out.add(VibeCapsule("season:" + season, seasonTitle, seasonDesc, "Сезонная капсула собрана из вашей музыки. Она обновляется вместе с историей прослушиваний.", "season", season, topByTarget(library, moods, history, se, sd, 28, seed + 31)))
        val measured = library.filter { (moods[it.id]?.confidence ?: 0f) >= 0.35f }
        if (measured.size >= 4) {
            val energy = measured.sortedByDescending { moods[it.id]?.energy ?: 0f }.take(26).map { it.id }
            val calm = measured.sortedBy { (moods[it.id]?.energy ?: 0.5f) + (moods[it.id]?.dark ?: 0.5f) * 0.5f }.take(26).map { it.id }
            val dark = measured.sortedByDescending { moods[it.id]?.dark ?: 0f }.take(26).map { it.id }
            out.add(VibeCapsule("energy:max", "Максимум энергии", "Реальный замер звучания", "Самые энергичные треки по накопленным замерам спектра.", "energy", "energy", energy))
            out.add(VibeCapsule("energy:calm", "Тихий берег", "Мягкое звучание", "Спокойные и светлые треки по вашим реальным замерам.", "energy", "calm", calm))
            out.add(VibeCapsule("energy:dark", "Тёмная сторона", "Глубокий звук", "Треки с самым тёмным и плотным спектром.", "energy", "dark", dark))
        }
        val artists = history.mapNotNull { byId[it]?.let(::artistKey) }.filter { it.isNotEmpty() }.groupingBy { it }.eachCount().entries.sortedByDescending { it.value }.take(8).map { it.key }.toSet()
        if (artists.isNotEmpty()) {
            val repeat = library.filter { artistKey(it) in artists }.shuffled(java.util.Random((seed * 17 + 3).toLong())).take(30).map { it.id }
            if (repeat.size >= 4) out.add(VibeCapsule("repeat:top", "На повторе", "Артисты из истории", "Любимые исполнители из вашей истории прослушиваний.", "repeat", "repeat", repeat))
        }
        val forgotten = library.filter { it.id !in history.take(70) }.sortedByDescending { it.addedAt }.take(200).shuffled(java.util.Random((seed * 13 + 5).toLong())).take(28).map { it.id }
        if (forgotten.size >= 6) out.add(VibeCapsule("forgotten:quiet", "Забытое", "Давно не звучало", "Треки из вашей музыки, которые давно не попадали в историю.", "forgotten", "forgotten", forgotten))
        val fresh = library.sortedByDescending { it.addedAt }.take(28).map { it.id }
        if (fresh.size >= 4) out.add(VibeCapsule("fresh:new", "Новое в библиотеке", "Свежие добавления", "То, что вы недавно добавили в свою музыку VK.", "fresh", "fresh", fresh))
        for (pin in pins) {
            val ids = pin.trackIds.filter { byId.containsKey(it) }
            out.add(0, VibeCapsule("pinned:" + pin.id, pin.title, pin.subtitle.ifBlank { "Закреплённая капсула" }, "Снимок сохранён и не изменится со временем. Сейчас доступно треков: " + ids.size + ".", "pinned", pin.tone.ifBlank { "pin" }, ids, pinned = true))
        }
        return out
    }
}

