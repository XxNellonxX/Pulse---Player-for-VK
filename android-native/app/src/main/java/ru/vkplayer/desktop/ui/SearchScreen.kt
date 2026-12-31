package ru.vkplayer.desktop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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

@Composable
fun SearchScreen(controller: AppController) {
    val colors = Pulse.colors
    var query by rememberSaveable { mutableStateOf("") }
    var results by remember { mutableStateOf<List<Track>?>(null) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableStateOf(0) }
    val trackMap by controller.trackMap.collectAsState()
    val busy by controller.libraryBusy.collectAsState()
    val overrides by controller.libraryOverrides.collectAsState()
    val aliases by controller.libraryAliases.collectAsState()
    val history by controller.player.history.collectAsState()
    val current by controller.player.current.collectAsState()
    val playing by controller.player.playing.collectAsState()
    val scope = rememberCoroutineScope()
    val keyboard = LocalSoftwareKeyboardController.current

    LaunchedEffect(query, attempt) {
        val q = query.trim()
        if (q.isEmpty()) { results = null; loading = false; error = null; return@LaunchedEffect }
        delay(380)
        loading = true
        error = null
        val out = controller.search(q)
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
            Text("Поиск", style = PulseType.h1, color = colors.text, modifier = Modifier.padding(top = 10.dp, bottom = 10.dp))
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(18.dp))
                    .background(colors.surface)
                    .border(1.dp, colors.strokeStrong, RoundedCornerShape(18.dp))
                    .padding(horizontal = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(PulseIcons.Search, contentDescription = null, tint = colors.muted, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(10.dp))
                BasicTextField(
                    value = query,
                    onValueChange = { query = it },
                    singleLine = true,
                    textStyle = PulseType.body.copy(color = colors.text, fontSize = 15.sp),
                    cursorBrush = SolidColor(colors.accent),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { keyboard?.hide() }),
                    modifier = Modifier.weight(1f).padding(vertical = 13.dp),
                    decorationBox = { inner ->
                        Box {
                            if (query.isEmpty()) Text("Треки, артисты, альбомы…", style = PulseType.body.copy(fontSize = 15.sp), color = colors.muted)
                            inner()
                        }
                    },
                )
                if (query.isNotEmpty()) {
                    Icon(
                        PulseIcons.Close, contentDescription = "Очистить", tint = colors.muted,
                        modifier = Modifier.size(20.dp).clip(CircleShape).clickable { query = "" },
                    )
                }
            }
            Spacer(Modifier.height(10.dp))
            if (loading && results != null) {
                LinearProgressIndicator(
                    modifier = Modifier.fillMaxWidth().height(3.dp).clip(RoundedCornerShape(2.dp)),
                    color = colors.accent, trackColor = colors.strokeStrong,
                )
                Spacer(Modifier.height(6.dp))
            }
        }

        val list = results
        when {
            query.isBlank() -> SearchLanding(suggestions) { query = it }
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
            list.isEmpty() -> Text("Ничего не нашлось. Попробуйте изменить запрос.", style = PulseType.body, color = colors.textDim, modifier = Modifier.padding(24.dp))
            else -> LazyColumn(
                contentPadding = PaddingValues(start = 18.dp, end = 18.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                itemsIndexed(list, key = { _, t -> t.id }, contentType = { _, _ -> "search" }) { index, t ->
                    val inLib = overrides[t.id] ?: (aliases.containsKey(t.id) || (trackMap[t.id] ?: t).inLibrary)
                    TrackRow(
                        track = t,
                        active = current?.id == t.id,
                        playing = playing && current?.id == t.id,
                        onClick = {
                            keyboard?.hide()
                            controller.play(list, index, "Поиск VK")
                        },
                        trailing = {
                            if (busy.contains(t.id)) {
                                CircularProgressIndicator(color = colors.accent, strokeWidth = 2.dp, modifier = Modifier.size(20.dp))
                            } else {
                                CircleAction(
                                    icon = if (inLib) PulseIcons.Check else PulseIcons.Plus,
                                    onClick = { scope.launch { controller.setInLibrary(t, !inLib) } },
                                    size = 36.dp, filled = inLib, iconSize = 18.dp,
                                    contentDescription = if (inLib) "Убрать из VK" else "Добавить в VK",
                                )
                            }
                        },
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SearchLanding(suggestions: List<String>, onPick: (String) -> Unit) {
    val colors = Pulse.colors
    Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp)) {
        Text("Что можно найти", style = PulseType.label, color = colors.muted, modifier = Modifier.padding(top = 6.dp, bottom = 8.dp))
        Text(
            "Pulse ищет по всей музыке VK: треки, которых нет в вашей библиотеке, можно слушать сразу и добавлять в VK одним касанием.",
            style = PulseType.body, color = colors.textDim,
        )
        if (suggestions.isNotEmpty()) {
            Spacer(Modifier.height(16.dp))
            Text("АРТИСТЫ ИЗ ИСТОРИИ", style = PulseType.label, color = colors.muted)
            Spacer(Modifier.height(8.dp))
            FlowRow(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                suggestions.take(8).forEach { a -> PulseChip(a, onClick = { onPick(a) }, icon = PulseIcons.Search) }
            }
        }
    }
}
