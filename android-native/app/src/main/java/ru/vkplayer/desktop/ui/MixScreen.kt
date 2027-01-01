package ru.vkplayer.desktop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import ru.vkplayer.desktop.app.AppController
import ru.vkplayer.desktop.data.Track
import ru.vkplayer.desktop.vibe.DialValue
import ru.vkplayer.desktop.vibe.MixPick
import ru.vkplayer.desktop.vibe.VibeEngine
import ru.vkplayer.desktop.vibe.dialTitle

object MixBuilder {
    fun sourceTracks(controller: AppController, source: String, limit: Int): List<Track> {
        val all = controller.tracks.value
        if (all.isEmpty()) return emptyList()
        val map = controller.trackMap.value
        return when (source) {
            "recent" -> all.sortedByDescending { it.addedAt }.take(maxOf(limit * 2, 80))
            "history" -> {
                val hist = controller.player.history.value.mapNotNull { map[it] }
                if (hist.isEmpty()) all.shuffled().take(limit * 2)
                else {
                    val artists = hist.map { it.artist.substringBefore(",").trim().lowercase() }.filter { it.isNotEmpty() }.toSet()
                    val seed = hist.take(10)
                    val rest = all.filter { it.artist.substringBefore(",").trim().lowercase() in artists }.shuffled().take(limit * 2)
                    val seen = HashSet<String>()
                    (seed + rest).filter { seen.add(it.id) }.take(limit * 2)
                }
            }
            else -> all.shuffled().take(limit * 2)
        }
    }

    /** Finds tracks by the artists the person actually listens to that are not
     * in the library yet. Uses VK search, so it is a real discovery feed. */
    suspend fun discoverTracks(controller: AppController, limit: Int): List<Track> = coroutineScope {
        val map = controller.trackMap.value
        val library = controller.tracks.value
        val hist = controller.player.history.value.mapNotNull { map[it] }
        val artists = LinkedHashSet<String>()
        for (t in hist) {
            val a = t.artist.substringBefore(",").trim()
            if (a.isNotEmpty()) artists.add(a)
            if (artists.size >= 3) break
        }
        if (artists.size < 2 && library.isNotEmpty()) {
            for (t in library.sortedByDescending { it.addedAt }.take(40)) {
                val a = t.artist.substringBefore(",").trim()
                if (a.isNotEmpty()) artists.add(a)
                if (artists.size >= 3) break
            }
        }
        if (artists.isEmpty()) return@coroutineScope emptyList()
        val jobs = artists.take(3).map { artist -> async { controller.search(artist) } }
        val found = ArrayList<Track>()
        for (job in jobs) {
            val out = job.await()
            val tracks = out.tracks ?: continue
            var added = 0
            for (t in tracks) {
                if (t.id in map || t.inLibrary) continue
                found.add(t)
                added++
                if (added >= 6) break
            }
        }
        found.distinctBy { it.id }.shuffled().take(limit)
    }
}

@Composable
fun MixScreen(controller: AppController) {
    val colors = Pulse.colors
    val tracks by controller.tracks.collectAsState()
    val settings by controller.settings.collectAsState()
    val scope = rememberCoroutineScope()

    var source by rememberSaveable { mutableStateOf("all") }
    var length by rememberSaveable { mutableIntStateOf(50) }
    var shuffleOrder by rememberSaveable { mutableStateOf(true) }
    var discoverOn by rememberSaveable { mutableStateOf(true) }
    var busy by remember { mutableStateOf(false) }
    var statusLine by remember { mutableStateOf("") }
    var preview by remember { mutableStateOf<List<MixPick>>(emptyList()) }

    val dial = DialValue(settings.dialEnergy, settings.dialDark, settings.dialNovelty)
    val libSize = tracks.size
    val hint = when (source) {
        "recent" -> "Возьмём то, что вы добавили в VK последним."
        "history" -> "Артисты, которых вы слушали недавно, и их треки из библиотеки."
        else -> "Выборка из всех " + trackCountLabel(libSize) + " с учётом вашей истории."
    }

    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp)) {
        Text("PULSE MIX", style = PulseType.label.copy(letterSpacing = 2.2.sp), color = colors.accent, modifier = Modifier.padding(top = 14.dp))
        Spacer(Modifier.height(4.dp))
        Text("Пульс микса", style = PulseType.h1, color = colors.text)
        Spacer(Modifier.height(4.dp))
        Text(
            "Три кольца задают характер очереди. Энергия, мрак и новизна смешивают вашу библиотеку, историю и находки VK.",
            style = PulseType.body, color = colors.textDim,
        )
        Spacer(Modifier.height(14.dp))

        PulseDial(
            value = dial,
            onCommit = { next -> controller.setDial(next.energy, next.dark, next.novelty) },
        )
        Spacer(Modifier.height(12.dp))

        CardBox(Modifier.fillMaxWidth()) {
            Column {
                Text("ОСНОВА МИКСА", style = PulseType.label, color = colors.muted)
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PulseChip("Вся библиотека", selected = source == "all", onClick = { source = "all" })
                    PulseChip("Новинки", selected = source == "recent", onClick = { source = "recent" })
                }
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PulseChip("Артисты из истории", selected = source == "history", onClick = { source = "history" }, icon = PulseIcons.History)
                }
                Spacer(Modifier.height(8.dp))
                Text(hint, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
            }
        }
        Spacer(Modifier.height(12.dp))

        CardBox(Modifier.fillMaxWidth()) {
            Column {
                Text("ДЛИНА ОЧЕРЕДИ", style = PulseType.label, color = colors.muted)
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PulseChip("25 треков", selected = length == 25, onClick = { length = 25 })
                    PulseChip("50 треков", selected = length == 50, onClick = { length = 50 })
                    PulseChip("100 треков", selected = length == 100, onClick = { length = 100 })
                }
                Spacer(Modifier.height(14.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Перемешать", style = PulseType.title, color = colors.text)
                        Text("Порядок треков будет случайным", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                    }
                    PulseSwitch(shuffleOrder, contentDescription = "Перемешать") { shuffleOrder = it }
                }
            }
        }
        Spacer(Modifier.height(12.dp))

        CardBox(Modifier.fillMaxWidth()) {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Открытия из VK", style = PulseType.title, color = colors.text)
                        Spacer(Modifier.height(2.dp))
                        Text(
                            "Найдём треки ваших артистов, которых ещё нет в библиотеке. Долю находок задаёт кольцо «Новизна».",
                            style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim,
                        )
                    }
                    Spacer(Modifier.width(10.dp))
                    PulseSwitch(discoverOn, contentDescription = "Открытия из VK") { discoverOn = it }
                }
                Spacer(Modifier.height(10.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(PulseIcons.Sparkle, contentDescription = null, tint = colors.accent, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(6.dp))
                    Text(
                        "Открытия: " + if (discoverOn) ((0.08f + dial.novelty * 0.55f) * 100f).toInt().coerceIn(8, 63).toString() + "% очереди" else "выключены",
                        style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim,
                    )
                }
            }
        }
        Spacer(Modifier.height(16.dp))

        if (busy) {
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(50)).background(colors.surfaceHigh).padding(horizontal = 18.dp, vertical = 15.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center,
            ) {
                CircularProgressIndicator(color = colors.accent, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(10.dp))
                Text("Собираем микс…", style = PulseType.button, color = colors.text)
            }
        } else {
            PrimaryButton(
                text = if (tracks.isEmpty()) "Сначала подключите VK" else "Собрать и включить",
                icon = PulseIcons.Sparkle,
                onClick = {
                    if (tracks.isEmpty()) return@PrimaryButton
                    busy = true
                    statusLine = ""
                    preview = emptyList()
                    scope.launch {
                        try {
                            val activeDial = DialValue(
                                controller.settings.value.dialEnergy,
                                controller.settings.value.dialDark,
                                controller.settings.value.dialNovelty,
                            )
                            val base = MixBuilder.sourceTracks(controller, source, length)
                            val wantNew = if (discoverOn) {
                                (length * (0.08f + activeDial.novelty * 0.55f)).toInt().coerceIn(1, minOf(24, maxOf(1, length / 2)))
                            } else 0
                            var fresh: List<Track> = emptyList()
                            if (wantNew > 0 && source != "recent") {
                                statusLine = "Ищем подходящих артистов в VK…"
                                fresh = MixBuilder.discoverTracks(controller, wantNew)
                            }
                            val seed = (System.currentTimeMillis() / 1000L).toInt()
                            val picks = withContext(Dispatchers.Default) {
                                VibeEngine.pulseMix(base, fresh, controller.player.history.value, activeDial, controller.moods.value, length, seed)
                            }
                            val ordered = if (shuffleOrder) picks.shuffled() else picks
                            val merged = ordered.map { it.track }.distinctBy { it.id }
                            if (merged.isEmpty()) {
                                controller.toast("Не удалось собрать микс: библиотека пуста")
                            } else {
                                preview = ordered.distinctBy { it.track.id }.take(6)
                                controller.play(merged, 0, "PULSE MIX · " + dialTitle(activeDial))
                                statusLine = "В очереди " + trackCountLabel(merged.size) + " · новых из VK: " + fresh.size
                            }
                        } catch (e: Throwable) {
                            controller.toast("Не удалось собрать микс: " + (e.message ?: "неизвестная ошибка"))
                        } finally {
                            busy = false
                        }
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )
        }
        if (statusLine.isNotEmpty()) {
            Spacer(Modifier.height(10.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                Icon(PulseIcons.Sparkle, contentDescription = null, tint = colors.accent, modifier = Modifier.size(15.dp))
                Spacer(Modifier.width(6.dp))
                Text(statusLine, style = PulseType.caption, color = colors.textDim)
            }
        }
        if (preview.isNotEmpty()) {
            Spacer(Modifier.height(16.dp))
            CardBox(Modifier.fillMaxWidth()) {
                Column {
                    Text("ПОЧЕМУ ЭТИ ТРЕКИ", style = PulseType.label, color = colors.muted)
                    Spacer(Modifier.height(8.dp))
                    preview.forEach { pick ->
                        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(pick.track.title, style = PulseType.title, color = colors.text, maxLines = 1)
                                Text(pick.track.artist, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 1)
                            }
                            Spacer(Modifier.width(8.dp))
                            BoxTag(pick.reason, if (pick.discovery) colors.accent else colors.surfaceHigh, if (pick.discovery) colors.accentInk else colors.textDim)
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(28.dp))
    }
}

@Composable
private fun BoxTag(text: String, bg: Color, fg: Color) {
    Box(
        Modifier.clip(RoundedCornerShape(50)).background(bg).padding(horizontal = 9.dp, vertical = 4.dp),
    ) {
        Text(text, style = PulseType.caption.copy(fontWeight = FontWeight.SemiBold, fontSize = 10.sp), color = fg, maxLines = 1)
    }
}

