package ru.vkplayer.desktop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import ru.vkplayer.desktop.app.AppController
import ru.vkplayer.desktop.data.Track
import ru.vkplayer.desktop.vibe.VibeCapsule
import ru.vkplayer.desktop.vibe.VibeEngine
import ru.vkplayer.desktop.vibe.VibeMatch

private fun capsuleAccent(tone: String, base: Color): Color = when (tone) {
    "morning" -> Color(0xFFFFB86B)
    "day" -> base
    "evening" -> Color(0xFFFF8F7A)
    "night" -> Color(0xFF8F90FF)
    "energy" -> Color(0xFFFF7A6B)
    "calm" -> Color(0xFF67D6C2)
    "dark" -> Color(0xFF9A7CFF)
    "repeat" -> Color(0xFF64B5FF)
    "forgotten" -> Color(0xFFB0A8C8)
    "fresh" -> base
    "pin" -> Color(0xFFFFC94D)
    else -> base
}

private fun capsuleIcon(kind: String): ImageVector = when (kind) {
    "moment" -> PulseIcons.Sparkle
    "season" -> PulseIcons.Heart
    "energy" -> PulseIcons.Wave
    "repeat" -> PulseIcons.Refresh
    "forgotten" -> PulseIcons.History
    "fresh" -> PulseIcons.Plus
    "pinned" -> PulseIcons.Heart
    "match" -> PulseIcons.Search
    else -> PulseIcons.Album
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun VibeScreen(controller: AppController) {
    val colors = Pulse.colors
    val tracks by controller.tracks.collectAsState()
    val trackMap by controller.trackMap.collectAsState()
    val history by controller.player.history.collectAsState()
    val moods by controller.moods.collectAsState()
    val pins by controller.vibePins.collectAsState()
    val scope = rememberCoroutineScope()

    var capsules by remember { mutableStateOf<List<VibeCapsule>>(emptyList()) }
    var selectedId by rememberSaveable { mutableStateOf<String?>(null) }
    var seedQuery by rememberSaveable { mutableStateOf("") }
    var seedIds by remember { mutableStateOf<List<String>>(emptyList()) }
    var matches by remember { mutableStateOf<List<VibeMatch>>(emptyList()) }
    var matchLabel by remember { mutableStateOf("") }
    var matchSeed by remember { mutableIntStateOf(0) }
    var matchBusy by remember { mutableStateOf(false) }
    var lastPlayed by remember { mutableStateOf("") }
    var actionsTrack by remember { mutableStateOf<Track?>(null) }

    val measuredCount = remember(moods) { moods.values.count { it.confidence >= 0.35f } }
    val selected = capsules.firstOrNull { it.id == selectedId } ?: capsules.firstOrNull()
    val busyLabel = if (matchBusy) "Сравниваем звучание и историю…" else ""

    LaunchedEffect(tracks.size, history.size, moods, pins) {
        val built = withContext(Dispatchers.Default) {
            VibeEngine.buildCapsules(tracks, history, moods, pins, (tracks.size + history.size * 31).toInt())
        }
        capsules = built
        if (selectedId == null || built.none { it.id == selectedId }) selectedId = built.firstOrNull()?.id
    }

    val seedCandidates by produceState(initialValue = emptyList<Track>(), seedQuery, tracks, history, trackMap) {
        value = withContext(Dispatchers.Default) {
            val query = seedQuery.trim().lowercase()
            if (query.isEmpty()) {
                val fromHistory = history.take(8).mapNotNull { trackMap[it] }
                val recent = tracks.sortedByDescending { it.addedAt }.take(8)
                (fromHistory + recent).distinctBy { it.id }.take(8)
            } else {
                val result = ArrayList<Track>(8)
                for (t in tracks) {
                    if (t.title.lowercase().contains(query) || t.artist.lowercase().contains(query)) {
                        result.add(t)
                        if (result.size >= 8) break
                    }
                }
                result
            }
        }
    }
    val selectedSeeds = remember(seedIds, trackMap) { seedIds.mapNotNull { trackMap[it] } }

    fun toggleSeed(t: Track) {
        matches = emptyList()
        matchLabel = ""
        seedIds = if (t.id in seedIds) seedIds - t.id else (seedIds + t.id).takeLast(3)
        matchSeed = 0
    }

    fun findSimilar(nextVariant: Boolean = false) {
        if (selectedSeeds.isEmpty() || matchBusy) return
        matchBusy = true
        val useSeed = if (nextVariant) matchSeed + 19 else matchSeed
        val seeds = selectedSeeds
        scope.launch {
            try {
                val result = withContext(Dispatchers.Default) {
                    VibeEngine.similarTracks(seeds, tracks, history, moods, limit = 30, seed = useSeed)
                }
                matchSeed = useSeed
                matches = result
                matchLabel = result.size.toString() + " треков похожи на «" + seeds.first().title + "»"
                if (result.isEmpty()) controller.toast("Похожих треков в вашей библиотеке пока нет")
            } catch (e: Throwable) {
                controller.toast("Не удалось подобрать похожее: " + (e.message ?: "ошибка"))
            } finally {
                matchBusy = false
            }
        }
    }

    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp)) {
        Text("VIBE LAB", style = PulseType.label.copy(letterSpacing = 2.2.sp), color = colors.accent, modifier = Modifier.padding(top = 14.dp))
        Spacer(Modifier.height(4.dp))
        Text("Вайб", style = PulseType.h1, color = colors.text)
        Spacer(Modifier.height(4.dp))
        Text("Капсулы по времени, сезону и реальному звучанию. Выберите трек, который зацепил, и найдите похожие по вайбу.", style = PulseType.body, color = colors.textDim)
        Spacer(Modifier.height(12.dp))

        if (tracks.isNotEmpty()) {
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.surface).border(1.dp, colors.stroke, RoundedCornerShape(16.dp)).padding(horizontal = 13.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(PulseIcons.Wave, contentDescription = null, tint = colors.accent, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(9.dp))
                Column(Modifier.weight(1f)) {
                    Text("Pulse слушает характер треков", style = PulseType.caption.copy(fontWeight = FontWeight.SemiBold), color = colors.text)
                    Text(
                        if (measuredCount > 0) "Реальных замеров: " + measuredCount + ". Чем больше слушаете, тем точнее подбор." else "Замеры начнутся при воспроизведении. Пока работают время, история и длительность.",
                        style = PulseType.caption.copy(fontWeight = FontWeight.Normal, fontSize = 11.5.sp), color = colors.textDim,
                    )
                }
            }
            Spacer(Modifier.height(14.dp))
        }

        if (busyLabel.isNotEmpty()) {
            LinearProgressIndicator(
                modifier = Modifier.fillMaxWidth().height(3.dp).clip(RoundedCornerShape(2.dp)),
                color = colors.accent, trackColor = colors.strokeStrong,
            )
            Spacer(Modifier.height(8.dp))
            Text(busyLabel, style = PulseType.caption, color = colors.accent)
            Spacer(Modifier.height(8.dp))
        }
        if (lastPlayed.isNotEmpty()) {
            Text("Включено: " + lastPlayed, style = PulseType.caption, color = colors.accent)
            Spacer(Modifier.height(8.dp))
        }

        if (tracks.isEmpty()) {
            CardBox(Modifier.fillMaxWidth()) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(PulseIcons.Vibe, contentDescription = null, tint = colors.accent, modifier = Modifier.size(36.dp))
                    Spacer(Modifier.height(10.dp))
                    Text("Вайб оживёт после входа в VK", style = PulseType.h2, color = colors.text)
                    Spacer(Modifier.height(6.dp))
                    Text("Капсулы строятся из вашей библиотеки и истории. Подключите VK на главной — и здесь появятся подборки.", style = PulseType.body, color = colors.textDim)
                }
            }
            Spacer(Modifier.height(24.dp))
            return@Column
        }

        SectionHeader("КАПСУЛЫ ВРЕМЕНИ", action = "Каталог артистов", onAction = { controller.openScreen("page:catalog") })
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            capsules.forEach { capsule ->
                val tone = capsuleAccent(capsule.tone, colors.accent)
                val active = capsule.id == selected?.id
                Column(
                    Modifier
                        .width(226.dp)
                        .then(if (active) Modifier.pulseGlow(RoundedCornerShape(22.dp), 0.28f, 16.dp) else Modifier)
                        .clip(RoundedCornerShape(22.dp))
                        .background(
                            Brush.linearGradient(
                                listOf(
                                    tone.copy(alpha = if (active) 0.34f else 0.18f),
                                    colors.surface,
                                    colors.surface,
                                )
                            )
                        )
                        .border(1.dp, if (active) tone.copy(alpha = 0.7f) else colors.stroke, RoundedCornerShape(22.dp))
                        .clickable { selectedId = capsule.id }
                        .padding(15.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            Modifier.size(38.dp).clip(RoundedCornerShape(12.dp)).background(tone.copy(alpha = 0.22f)),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(capsuleIcon(capsule.kind), contentDescription = null, tint = tone, modifier = Modifier.size(20.dp))
                        }
                        Spacer(Modifier.weight(1f))
                        if (capsule.pinned) {
                            Text("ЗАКРЕПЛЕНО", style = PulseType.label.copy(fontSize = 9.sp, letterSpacing = 0.7.sp), color = tone)
                        } else {
                            Text(capsule.trackIds.size.toString(), style = PulseType.caption.copy(fontWeight = FontWeight.Bold), color = colors.muted)
                        }
                    }
                    Spacer(Modifier.height(13.dp))
                    Text(capsule.title, style = PulseType.h2.copy(fontSize = 17.sp), color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Spacer(Modifier.height(3.dp))
                    Text(capsule.subtitle, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 1)
                    Spacer(Modifier.height(12.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Открыть капсулу", style = PulseType.caption.copy(fontWeight = FontWeight.SemiBold), color = tone)
                        Spacer(Modifier.width(4.dp))
                        Icon(PulseIcons.Play, contentDescription = null, tint = tone, modifier = Modifier.size(14.dp))
                    }
                }
            }
        }
        Spacer(Modifier.height(14.dp))

        if (selected != null) {
            val tone = capsuleAccent(selected.tone, colors.accent)
            val list = remember(selected.id, selected.trackIds, trackMap) { selected.trackIds.mapNotNull { trackMap[it] } }
            CardBox(Modifier.fillMaxWidth(), padding = 16.dp) {
                Column {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(34.dp).clip(RoundedCornerShape(11.dp)).background(tone.copy(alpha = 0.2f)), contentAlignment = Alignment.Center) {
                            Icon(capsuleIcon(selected.kind), contentDescription = null, tint = tone, modifier = Modifier.size(18.dp))
                        }
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Text(selected.title, style = PulseType.h2, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(selected.subtitle + " · " + trackCountLabel(list.size), style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                    Text(selected.description, style = PulseType.body, color = colors.textDim)
                    Spacer(Modifier.height(12.dp))
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PrimaryButton(
                            text = "Слушать капсулу",
                            icon = PulseIcons.Play,
                            onClick = {
                                if (list.isEmpty()) controller.toast("В капсуле пока нет доступных треков")
                                else {
                                    controller.play(list, 0, selected.title)
                                    lastPlayed = selected.title
                                }
                            },
                            modifier = Modifier.weight(1f),
                        )
                        val pinned = selected.pinned
                        CircleAction(
                            icon = PulseIcons.Heart,
                            onClick = {
                                if (pinned) controller.unpinVibe(selected.id.removePrefix("pinned:"))
                                else controller.pinVibe("cap:" + selected.id, selected.title, selected.subtitle, selected.tone, selected.trackIds)
                            },
                            filled = pinned,
                            size = 46.dp,
                            iconSize = 20.dp,
                            contentDescription = if (pinned) "Открепить капсулу" else "Закрепить капсулу",
                        )
                    }
                    if (list.isNotEmpty()) {
                        Spacer(Modifier.height(12.dp))
                        Text(
                            if (selected.pinned) "Снимок сохранён: состав не изменится со временем." else if (selected.trackIds.size > 5) "Первые треки подборки" else "Треки подборки",
                            style = PulseType.label, color = colors.muted,
                        )
                        Spacer(Modifier.height(4.dp))
                        list.take(5).forEachIndexed { index, track ->
                            TrackRow(
                                track = track,
                                active = false,
                                playing = false,
                                onClick = { controller.play(list, index, selected.title); lastPlayed = selected.title },
                                onMore = { actionsTrack = track },
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(18.dp))
        }

        SectionHeader("ЧТО ЗАЦЕПИЛО?")
        CardBox(Modifier.fillMaxWidth(), padding = 16.dp) {
            Column {
                Text("Отметьте до трёх треков", style = PulseType.h2, color = colors.text)
                Spacer(Modifier.height(3.dp))
                Text("Pulse сравнит исполнителей, длительность, историю и замеры звучания — и соберёт похожие треки только из вашей библиотеки.", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                Spacer(Modifier.height(12.dp))
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.surfaceHigh).border(1.dp, colors.strokeStrong, RoundedCornerShape(16.dp)).padding(horizontal = 13.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(PulseIcons.Search, contentDescription = null, tint = colors.muted, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(9.dp))
                    BasicTextField(
                        value = seedQuery,
                        onValueChange = { seedQuery = it },
                        singleLine = true,
                        textStyle = PulseType.body.copy(color = colors.text, fontSize = 14.sp),
                        cursorBrush = SolidColor(colors.accent),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = {}),
                        modifier = Modifier.weight(1f).padding(vertical = 12.dp),
                        decorationBox = { inner ->
                            Box {
                                if (seedQuery.isEmpty()) Text("Найти трек в своей библиотеке", style = PulseType.body.copy(fontSize = 14.sp), color = colors.muted)
                                inner()
                            }
                        },
                    )
                    if (seedQuery.isNotEmpty()) {
                        Icon(
                            PulseIcons.Close,
                            contentDescription = "Очистить поиск",
                            tint = colors.muted,
                            modifier = Modifier.size(18.dp).clip(CircleShape).clickable { seedQuery = "" },
                        )
                    }
                }
                Spacer(Modifier.height(10.dp))
                if (seedCandidates.isEmpty()) {
                    Text("Ничего не найдено. Попробуйте другое название или исполнителя.", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                } else {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        seedCandidates.forEach { t ->
                            var chosen = t.id in seedIds
                            PulseChip(
                                text = t.title + " · " + t.artist.substringBefore(","),
                                selected = chosen,
                                icon = if (chosen) PulseIcons.Check else PulseIcons.Note,
                                onClick = { toggleSeed(t) },
                            )
                        }
                    }
                }
                if (selectedSeeds.isNotEmpty()) {
                    Spacer(Modifier.height(12.dp))
                    Text("ВЫБРАНО: " + selectedSeeds.joinToString(" · ") { it.title }, style = PulseType.caption.copy(fontWeight = FontWeight.SemiBold), color = colors.accent, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Spacer(Modifier.height(10.dp))
                    PrimaryButton(
                        text = if (matchBusy) "Подбираем похожие…" else "Найти похожее",
                        icon = PulseIcons.Sparkle,
                        onClick = { findSimilar(false) },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
        if (matches.isNotEmpty()) {
            Spacer(Modifier.height(12.dp))
            CardBox(Modifier.fillMaxWidth(), padding = 14.dp) {
                Column {
                    Text(matchLabel, style = PulseType.title, color = colors.text)
                    Spacer(Modifier.height(3.dp))
                    Text("Сортировка по совпадению исполнителя, настроения и звучания.", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                    Spacer(Modifier.height(10.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        PrimaryButton(
                            text = "Слушать подборку",
                            icon = PulseIcons.Play,
                            onClick = {
                                controller.play(matches.map { it.track }, 0, "Похожее на «" + (selectedSeeds.firstOrNull()?.title ?: "ваш трек") + "»")
                                lastPlayed = "Похожее на ваш выбор"
                            },
                            modifier = Modifier.weight(1f),
                        )
                        CircleAction(
                            icon = PulseIcons.Heart,
                            onClick = {
                                controller.pinVibe(
                                    "match:" + System.currentTimeMillis(),
                                    "Похоже на «" + (selectedSeeds.firstOrNull()?.title ?: "выбор") + "»",
                                    "Ваша подборка",
                                    "match",
                                    matches.map { it.track.id },
                                )
                            },
                            size = 46.dp,
                            iconSize = 20.dp,
                            contentDescription = "Закрепить подборку",
                        )
                    }
                    Spacer(Modifier.height(8.dp))
                    matches.take(8).forEach { match ->
                        Column {
                            TrackRow(
                                track = match.track,
                                active = false,
                                playing = false,
                                onClick = {
                                    controller.play(matches.map { it.track }, matches.indexOf(match), "Похожее на ваш выбор")
                                    lastPlayed = "Похожее на ваш выбор"
                                },
                                onMore = { actionsTrack = match.track },
                            )
                            Text(
                                match.reasons.joinToString(" · "),
                                style = PulseType.caption.copy(fontWeight = FontWeight.Normal, fontSize = 11.sp),
                                color = colors.accent.copy(alpha = 0.85f),
                                modifier = Modifier.padding(start = 64.dp, bottom = 4.dp),
                            )
                        }
                    }
                    if (matches.size > 8) {
                        Spacer(Modifier.height(4.dp))
                        PrimaryButton(
                            text = "Ещё вариант · " + matches.size + " треков",
                            icon = PulseIcons.Refresh,
                            filled = false,
                            onClick = { findSimilar(true) },
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
            }
        }
        Spacer(Modifier.height(26.dp))
    }

    actionsTrack?.let { track -> TrackActionsSheet(controller, track, onDismiss = { actionsTrack = null }) }
}

