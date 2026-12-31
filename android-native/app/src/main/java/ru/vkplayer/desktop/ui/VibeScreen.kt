package ru.vkplayer.desktop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import ru.vkplayer.desktop.app.AppController
import ru.vkplayer.desktop.data.Track
import java.util.Calendar
import java.util.Random

private data class VibePeriod(val id: String, val title: String, val subtitle: String, val icon: ImageVector)

private val vibePeriods = listOf(
    VibePeriod("morning", "Утро", "Мягкий старт дня", PulseIcons.Sparkle),
    VibePeriod("day", "День", "Ритм и движение", PulseIcons.Wave),
    VibePeriod("evening", "Вечер", "Тёплый закат", PulseIcons.Heart),
    VibePeriod("night", "Ночь", "Тихие глубины", PulseIcons.Album),
)

private fun periodMix(controller: AppController, period: String): List<Track> {
    val all = controller.tracks.value
    if (all.isEmpty()) return emptyList()
    val map = controller.trackMap.value
    val hist = controller.player.history.value.mapNotNull { map[it] }
    val recent = all.sortedByDescending { it.addedAt }.take(160)
    val base = (hist + recent).distinctBy { it.id }
    if (base.isEmpty()) return emptyList()
    val rnd = Random((period.hashCode() * 31 + all.size).toLong())
    val copy = base.toMutableList()
    for (i in copy.size - 1 downTo 1) {
        val j = rnd.nextInt(i + 1)
        val tmp = copy[i]; copy[i] = copy[j]; copy[j] = tmp
    }
    return copy.take(30)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun VibeScreen(controller: AppController) {
    val colors = Pulse.colors
    val tracks by controller.tracks.collectAsState()
    val trackMap by controller.trackMap.collectAsState()
    val history by controller.player.history.collectAsState()
    val scope = rememberCoroutineScope()
    var busyLabel by remember { mutableStateOf<String?>(null) }
    var lastPlayed by remember { mutableStateOf("") }

    val hour = remember { Calendar.getInstance().get(Calendar.HOUR_OF_DAY) }
    val nowPeriod = when (hour) {
        in 5..11 -> "morning"
        in 12..17 -> "day"
        in 18..22 -> "evening"
        else -> "night"
    }
    val historyTracks = remember(history, trackMap) { history.mapNotNull { trackMap[it] } }
    val similarSeeds = remember(historyTracks) {
        val seen = HashSet<String>()
        historyTracks.filter { seen.add(it.title.lowercase() + "|" + it.artist.lowercase()) }.take(6)
    }
    val artists = remember(historyTracks) {
        val seen = LinkedHashSet<String>()
        for (t in historyTracks) {
            val a = t.artist.substringBefore(",").trim()
            if (a.isNotEmpty()) seen.add(a)
            if (seen.size >= 14) break
        }
        seen.toList()
    }

    fun runSearch(label: String, query: String, source: String, excludeId: String?) {
        if (busyLabel != null) return
        busyLabel = label
        scope.launch {
            try {
                val out = controller.search(query)
                val found = out.tracks
                if (found == null || found.isEmpty()) {
                    controller.toast(out.error ?: "По запросу «" + query + "» ничего не нашлось")
                } else {
                    val list = if (excludeId != null) found.filter { it.id != excludeId } else found
                    if (list.isEmpty()) controller.toast("Похожих треков не нашлось")
                    else {
                        controller.play(list, 0, source)
                        lastPlayed = source
                    }
                }
            } finally {
                busyLabel = null
            }
        }
    }

    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp)) {
        Text("Вайб", style = PulseType.h1, color = colors.text, modifier = Modifier.padding(top = 10.dp))
        Spacer(Modifier.height(4.dp))
        Text("Капсулы времени и музыка, похожая на то, что вам уже нравится.", style = PulseType.body, color = colors.textDim)
        Spacer(Modifier.height(14.dp))

        if (busyLabel != null) {
            LinearProgressIndicator(
                modifier = Modifier.fillMaxWidth().height(3.dp).clip(RoundedCornerShape(2.dp)),
                color = colors.accent, trackColor = colors.strokeStrong,
            )
            Spacer(Modifier.height(8.dp))
            Text(busyLabel ?: "", style = PulseType.caption, color = colors.accent)
            Spacer(Modifier.height(8.dp))
        }
        if (lastPlayed.isNotEmpty() && busyLabel == null) {
            Text("Включено: " + lastPlayed, style = PulseType.caption, color = colors.accent)
            Spacer(Modifier.height(8.dp))
        }

        Text("КАПСУЛЫ ВРЕМЕНИ", style = PulseType.label, color = colors.muted)
        Spacer(Modifier.height(8.dp))
        vibePeriods.forEach { p ->
            val isNow = p.id == nowPeriod
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(bottom = 10.dp)
                    .clip(RoundedCornerShape(20.dp))
                    .background(
                        if (isNow) Brush.linearGradient(listOf(colors.accent.copy(alpha = 0.30f), colors.surfaceTop))
                        else Brush.linearGradient(listOf(colors.surface, colors.surface))
                    )
                    .border(1.dp, if (isNow) colors.accent.copy(alpha = 0.45f) else colors.stroke, RoundedCornerShape(20.dp))
                    .clickable {
                        val mix = periodMix(controller, p.id)
                        if (mix.isEmpty()) controller.toast("Библиотека ещё не загружена")
                        else {
                            controller.play(mix, 0, p.title + " · капсула времени")
                            lastPlayed = p.title + " · капсула времени"
                        }
                    }
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    Modifier.size(42.dp).clip(RoundedCornerShape(14.dp)).background(if (isNow) colors.accent else colors.surfaceHigh),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(p.icon, contentDescription = null, tint = if (isNow) colors.accentInk else colors.accent, modifier = Modifier.size(21.dp))
                }
                Spacer(Modifier.width(13.dp))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(p.title, style = PulseType.title.copy(fontSize = 16.sp), color = colors.text)
                        if (isNow) {
                            Spacer(Modifier.width(8.dp))
                            Box(Modifier.clip(RoundedCornerShape(50)).background(colors.accent.copy(alpha = 0.2f)).padding(horizontal = 8.dp, vertical = 2.dp)) {
                                Text("СЕЙЧАС", style = PulseType.label.copy(fontSize = 9.sp, letterSpacing = 0.8.sp), color = colors.accent)
                            }
                        }
                    }
                    Text(p.subtitle, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                }
                Icon(PulseIcons.Play, contentDescription = null, tint = if (isNow) colors.accent else colors.muted, modifier = Modifier.size(22.dp))
            }
        }
        Spacer(Modifier.height(6.dp))

        if (tracks.isNotEmpty()) {
            Text("ПОХОЖЕЕ НА ТРЕК", style = PulseType.label, color = colors.muted)
            Spacer(Modifier.height(8.dp))
            if (similarSeeds.isEmpty()) {
                Text("Включите пару треков — здесь появятся подборки, похожие на них.", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
            } else {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    similarSeeds.forEach { seed ->
                        val artist = seed.artist.substringBefore(",").trim().ifBlank { seed.title }
                        PulseChip("как «" + seed.title + "»", onClick = {
                            runSearch("Ищем похожее на «" + seed.title + "»…", artist, "Похожее на «" + seed.title + "»", seed.id)
                        }, icon = PulseIcons.Wave)
                    }
                }
            }
            Spacer(Modifier.height(16.dp))

            if (artists.isNotEmpty()) {
                Text("АРТИСТЫ ИЗ ИСТОРИИ", style = PulseType.label, color = colors.muted)
                Spacer(Modifier.height(8.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    artists.forEach { artist ->
                        PulseChip(artist, onClick = {
                            runSearch("Ищем треки: " + artist + "…", artist, artist + " · все треки", null)
                        }, icon = PulseIcons.Person)
                    }
                }
                Spacer(Modifier.height(8.dp))
                Text("Нажатие на артиста откроет все его треки в VK, включая те, которых нет в вашей библиотеке.", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.muted)
            }
        } else {
            Text(
                "Капсулы времени заработают, как только VK загрузит вашу музыку. Если вы ещё не вошли — сделайте это на главной.",
                style = PulseType.body, color = colors.textDim,
            )
        }
        Spacer(Modifier.height(28.dp))
    }
}
