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
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import ru.vkplayer.desktop.app.AppController
import ru.vkplayer.desktop.data.Track

private data class SearchScope(val id: String, val label: String)

private val searchScopes = listOf(
    SearchScope("vk", "VK"),
    SearchScope("mine", "Моя музыка"),
    SearchScope("soundcloud", "SoundCloud"),
    SearchScope("yandex", "Яндекс"),
)

private fun scopeLabel(source: String): String = when (source) {
    "vk" -> "Поиск VK"
    "mine" -> "Моя музыка"
    "soundcloud" -> "SoundCloud"
    "yandex" -> "Яндекс Музыка"
    else -> "Поиск"
}

@Composable
fun SearchScreen(controller: AppController) {
    val colors = Pulse.colors
    val settings by controller.settings.collectAsState()
    val source = settings.searchSource.takeIf { id -> searchScopes.any { it.id == id } } ?: "vk"
    var query by rememberSaveable { mutableStateOf("") }
    var results by remember { mutableStateOf<List<Track>?>(null) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    var actionsTrack by remember { mutableStateOf<Track?>(null) }
    val tracks by controller.tracks.collectAsState()
    val trackMap by controller.trackMap.collectAsState()
    val busy by controller.libraryBusy.collectAsState()
    val overrides by controller.libraryOverrides.collectAsState()
    val aliases by controller.libraryAliases.collectAsState()
    val history by controller.player.history.collectAsState()
    val current by controller.player.current.collectAsState()
    val playing by controller.player.playing.collectAsState()
    val scope = rememberCoroutineScope()
    val keyboard = LocalSoftwareKeyboardController.current

    LaunchedEffect(query, source, attempt, if (source == "mine") tracks else emptyList()) {
        val q = query.trim()
        if (q.isEmpty()) { results = null; loading = false; error = null; return@LaunchedEffect }
        if (source == "mine") {
            loading = false
            error = null
            val needle = q.lowercase().replace('ё', 'е')
            results = tracks.filter { t ->
                (t.title + " " + t.artist + " " + t.album).lowercase().replace('ё', 'е').contains(needle)
            }.take(300)
            return@LaunchedEffect
        }
        delay(300)
        loading = true
        error = null
        val out = if (source == "vk") controller.search(q) else controller.searchExternal(source, q)
        loading = false
        if (out.tracks != null) results = out.tracks
        error = out.error
    }

    val suggestions = remember(history, trackMap) {
        val seen = LinkedHashSet<String>()
        for (id in history) {
            val t = trackMap[id] ?: continue
            val artist = t.artist.substringBefore(",").trim()
            if (artist.isNotEmpty()) seen.add(artist)
            if (seen.size >= 8) break
        }
        seen.toList()
    }

    Column(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(horizontal = 18.dp)) {
            Text("Поиск", style = PulseType.h1, color = colors.text, modifier = Modifier.padding(top = 10.dp, bottom = 4.dp))
            Text("Основа — вся музыка VK. Другие площадки включаются одной кнопкой.", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
            Spacer(Modifier.height(10.dp))
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                searchScopes.forEach { item ->
                    PulseChip(
                        text = item.label,
                        selected = source == item.id,
                        icon = when (item.id) { "vk" -> PulseIcons.Wave; "mine" -> PulseIcons.Library; "soundcloud" -> PulseIcons.Search; else -> PulseIcons.Sparkle },
                        onClick = { controller.updateSettings { it.copy(searchSource = item.id) }; error = null },
                    )
                }
            }
            Spacer(Modifier.height(10.dp))
            Row(
                Modifier.fillMaxWidth().pulseGlow(RoundedCornerShape(18.dp), 0.18f, 12.dp).clip(RoundedCornerShape(18.dp)).background(colors.surface)
                    .border(1.dp, if (query.isNotEmpty()) colors.accent.copy(alpha = 0.35f) else colors.strokeStrong, RoundedCornerShape(18.dp)).padding(horizontal = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(PulseIcons.Search, contentDescription = null, tint = if (query.isNotEmpty()) colors.accent else colors.muted, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(10.dp))
                BasicTextField(
                    value = query,
                    onValueChange = { query = it },
                    singleLine = true,
                    textStyle = PulseType.body.copy(color = colors.text, fontSize = 15.sp),
                    cursorBrush = SolidColor(colors.accent),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { keyboard?.hide(); attempt++ }),
                    modifier = Modifier.weight(1f).padding(vertical = 13.dp),
                    decorationBox = { inner ->
                        Box {
                            if (query.isEmpty()) Text(when (source) { "soundcloud" -> "Что найти в SoundCloud…"; "yandex" -> "Что найти в Яндекс Музыке…"; "mine" -> "Название, артист или альбом из вашей музыки…"; else -> "Треки, артисты, альбомы VK…" }, style = PulseType.body.copy(fontSize = 15.sp), color = colors.muted)
                            inner()
                        }
                    },
                )
                if (query.isNotEmpty()) {
                    Icon(PulseIcons.Close, contentDescription = "Очистить", tint = colors.muted, modifier = Modifier.size(20.dp).clip(CircleShape).clickable { query = "" })
                }
            }
            Spacer(Modifier.height(8.dp))
            if (loading && results != null) {
                LinearProgressIndicator(modifier = Modifier.fillMaxWidth().height(3.dp).clip(RoundedCornerShape(2.dp)), color = colors.accent, trackColor = colors.strokeStrong)
                Spacer(Modifier.height(6.dp))
            }
        }

        val list = results
        when {
            query.isBlank() -> SearchLanding(source, suggestions) { query = it }
            source == "mine" && !loading && (list == null || list.isEmpty()) -> Text("В вашей музыке ничего не нашлось. Попробуйте другое название или артиста.", style = PulseType.body, color = colors.textDim, modifier = Modifier.padding(24.dp))
            loading && list == null -> Box(Modifier.fillMaxWidth().padding(top = 60.dp), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(28.dp))
            }
            error != null && (list == null || list.isEmpty()) -> Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text("Поиск не удался", style = PulseType.h2, color = colors.text)
                Spacer(Modifier.height(6.dp))
                Text(error ?: "", style = PulseType.body, color = colors.textDim)
                Spacer(Modifier.height(14.dp))
                PrimaryButton("Повторить", icon = PulseIcons.Refresh, onClick = { attempt++ })
            }
            list == null -> Unit
            list.isEmpty() && !loading -> Text(emptyText(source), style = PulseType.body, color = colors.textDim, modifier = Modifier.padding(24.dp))
            else -> LazyColumn(
                contentPadding = PaddingValues(start = 18.dp, end = 18.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                item(key = "scope-head") {
                    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(scopeLabel(source).uppercase(), style = PulseType.label, color = colors.muted, modifier = Modifier.weight(1f))
                        if (loading) CircularProgressIndicator(color = colors.accent, strokeWidth = 2.dp, modifier = Modifier.size(14.dp))
                        else Text(trackCountLabel(list.size), style = PulseType.caption, color = colors.muted)
                    }
                }
                itemsIndexed(list, key = { _, t -> t.id + "#" + source }, contentType = { _, _ -> "search" }) { index, t ->
                    val external = source == "soundcloud" || source == "yandex"
                    val inLib = overrides[t.id] ?: (aliases.containsKey(t.id) || (trackMap[t.id] ?: t).inLibrary)
                    TrackRow(
                        track = t,
                        active = current?.id == t.id,
                        playing = playing && current?.id == t.id,
                        subtitleOverride = if (external) t.artist + " · " + if (source == "soundcloud") "SoundCloud → VK" else "Яндекс → VK" else null,
                        onClick = {
                            keyboard?.hide()
                            if (external) controller.playExternal(t, scopeLabel(source))
                            else controller.play(list, if (source == "mine") index else index, scopeLabel(source))
                        },
                        trailing = if (external) {
                            { CircleAction(PulseIcons.Play, onClick = { controller.playExternal(t, scopeLabel(source)) }, size = 36.dp, filled = true, iconSize = 18.dp, contentDescription = "Включить через VK") }
                        } else if (source == "vk") {
                            {
                                if (busy.contains(t.id)) CircularProgressIndicator(color = colors.accent, strokeWidth = 2.dp, modifier = Modifier.size(20.dp))
                                else CircleAction(
                                    icon = if (inLib) PulseIcons.Trash else PulseIcons.HeartOutline,
                                    onClick = { scope.launch { controller.setInLibrary(t, !inLib) } },
                                    size = 36.dp, filled = false, iconSize = 18.dp,
                                    tint = if (inLib) colors.danger else colors.accent,
                                    containerColor = if (inLib) colors.danger.copy(alpha = 0.14f) else null,
                                    borderColor = if (inLib) colors.danger.copy(alpha = 0.36f) else null,
                                    contentDescription = if (inLib) "Убрать из моей музыки" else "Добавить в мою музыку",
                                )
                            }
                        } else null,
                        onMore = { actionsTrack = t },
                    )
                }
            }
        }
    }
    actionsTrack?.let { TrackActionsSheet(controller, it, onDismiss = { actionsTrack = null }) }
}

private fun emptyText(source: String): String = when (source) {
    "soundcloud" -> "SoundCloud ничего не нашёл. Попробуйте изменить запрос."
    "yandex" -> "Яндекс Музыка ничего не нашла. Попробуйте изменить запрос."
    else -> "Ничего не нашлось. Попробуйте изменить запрос."
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SearchLanding(source: String, suggestions: List<String>, onPick: (String) -> Unit) {
    val colors = Pulse.colors
    Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp)) {
        CardBox(Modifier.fillMaxWidth().padding(top = 8.dp)) {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(38.dp).clip(RoundedCornerShape(12.dp)).background(colors.accent.copy(alpha = 0.15f)), contentAlignment = Alignment.Center) {
                        Icon(when (source) { "soundcloud", "yandex" -> PulseIcons.Search; "mine" -> PulseIcons.Library; else -> PulseIcons.Wave }, contentDescription = null, tint = colors.accent, modifier = Modifier.size(20.dp))
                    }
                    Spacer(Modifier.width(12.dp))
                    Column {
                        Text(if (source == "vk") "Вся музыка VK" else scopeLabel(source), style = PulseType.title.copy(fontWeight = FontWeight.Bold), color = colors.text)
                        Text(
                            when (source) {
                                "mine" -> "Мгновенный поиск по вашим трекам"
                                "soundcloud" -> "Публичный каталог SoundCloud"
                                "yandex" -> "Каталог Яндекс Музыки"
                                else -> "Треки, которых нет в библиотеке, можно слушать сразу"
                            },
                            style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim,
                        )
                    }
                }
                Spacer(Modifier.height(10.dp))
                Text(
                    when (source) {
                        "vk" -> "Ищите по всей музыке VK. Найденный трек можно сразу включить или добавить в свою музыку одним касанием."
                        "mine" -> "Фильтрует загруженную библиотеку по названию, исполнителю и альбому. Ничего не уходит в сеть."
                        "soundcloud" -> "Результаты SoundCloud можно включить сразу: Pulse найдёт ближайшую запись в VK и поставит её в очередь."
                        else -> "Pulse ищет по каталогу Яндекса, а для прослушивания подбирает соответствующую запись в VK."
                    },
                    style = PulseType.body, color = colors.textDim,
                )
            }
        }
        if (suggestions.isNotEmpty()) {
            Spacer(Modifier.height(16.dp))
            Text("АРТИСТЫ ИЗ ИСТОРИИ", style = PulseType.label, color = colors.muted)
            Spacer(Modifier.height(8.dp))
            FlowRow(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                suggestions.take(8).forEach { a -> PulseChip(a, onClick = { onPick(a) }, icon = PulseIcons.Search) }
            }
        }
    }
}

