package ru.vkplayer.desktop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import ru.vkplayer.desktop.app.AppController
import ru.vkplayer.desktop.data.Track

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
                if (added >= 5) break
            }
        }
        found.distinctBy { it.id }.shuffled().take(limit)
    }
}

@Composable
fun MixScreen(controller: AppController) {
    val colors = Pulse.colors
    val tracks by controller.tracks.collectAsState()
    val trackMap by controller.trackMap.collectAsState()
    val history by controller.player.history.collectAsState()
    val scope = rememberCoroutineScope()

    var source by rememberSaveable { mutableStateOf("all") }
    var length by rememberSaveable { mutableIntStateOf(50) }
    var shuffleOrder by rememberSaveable { mutableStateOf(true) }
    var discoverOn by rememberSaveable { mutableStateOf(true) }
    var diversity by remember { mutableFloatStateOf(0.6f) }
    var busy by remember { mutableStateOf(false) }
    var statusLine by remember { mutableStateOf("") }

    val libSize = tracks.size
    val hint = when (source) {
        "recent" -> "Возьмём то, что вы добавили в VK последним."
        "history" -> "Артисты, которых вы слушали недавно, и их треки из библиотеки."
        else -> "Случайная выборка из всех " + trackCountLabel(libSize) + "."
    }

    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp)) {
        Text("PULSE MIX", style = PulseType.h1, color = colors.text, modifier = Modifier.padding(top = 10.dp))
        Spacer(Modifier.height(4.dp))
        Text(
            "Бесконечная очередь из вашей библиотеки, истории и находок VK. Настройте характер — остальное соберём сами.",
            style = PulseType.body, color = colors.textDim,
        )
        Spacer(Modifier.height(16.dp))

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
                    PulseChip("По артистам из истории", selected = source == "history", onClick = { source = "history" }, icon = PulseIcons.History)
                }
                Spacer(Modifier.height(8.dp))
                Text(hint, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
            }
        }
        Spacer(Modifier.height(12.dp))

        CardBox(Modifier.fillMaxWidth()) {
            Column {
                Text("ДЛИНА", style = PulseType.label, color = colors.muted)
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
                            "Найдём треки ваших артистов, которых ещё нет в библиотеке. Поиск идёт по всей музыке VK.",
                            style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim,
                        )
                    }
                    Spacer(Modifier.width(10.dp))
                    PulseSwitch(discoverOn, contentDescription = "Открытия из VK") { discoverOn = it }
                }
                Spacer(Modifier.height(12.dp))
                Text("ДОЛЯ НОВЫХ ТРЕКОВ", style = PulseType.label, color = colors.muted)
                Spacer(Modifier.height(4.dp))
                PulseSlider(value = diversity, onValueChange = { diversity = it }, contentDescription = "Доля новых треков")
                Row(Modifier.fillMaxWidth()) {
                    Text("Меньше", style = PulseType.caption, color = colors.muted)
                    Spacer(Modifier.weight(1f))
                    Text((diversity * 100).toInt().toString() + "%", style = PulseType.caption.copy(fontWeight = FontWeight.Bold), color = colors.accent)
                    Spacer(Modifier.weight(1f))
                    Text("Больше", style = PulseType.caption, color = colors.muted)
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
                    scope.launch {
                        try {
                            val base = MixBuilder.sourceTracks(controller, source, length)
                            val wantNew = if (discoverOn) (length * diversity).toInt().coerceIn(0, 20) else 0
                            var fresh: List<Track> = emptyList()
                            if (wantNew > 0) {
                                statusLine = "Ищем похожих артистов в VK…"
                                fresh = MixBuilder.discoverTracks(controller, wantNew)
                            }
                            val keep = base.take((length - fresh.size).coerceAtLeast(1))
                            val merged = (if (shuffleOrder) (keep + fresh).shuffled() else fresh + keep).distinctBy { it.id }
                            if (merged.isEmpty()) {
                                controller.toast("Не удалось собрать микс: библиотека пуста")
                            } else {
                                controller.play(merged, 0, "PULSE MIX")
                                statusLine = "В очереди " + trackCountLabel(merged.size) + " · новых из VK: " + fresh.size
                            }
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
        Spacer(Modifier.height(24.dp))
    }
}
