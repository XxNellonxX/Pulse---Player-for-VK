package ru.vkplayer.desktop.ui

import androidx.compose.animation.animateColorAsState
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import ru.vkplayer.desktop.app.AppController
import ru.vkplayer.desktop.data.Track
import ru.vkplayer.desktop.lyrics.Lyrics

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PlayerSheet(controller: AppController, onClose: () -> Unit) {
    val colors = Pulse.colors
    val track by controller.player.current.collectAsState()
    val playing by controller.player.playing.collectAsState()
    val buffering by controller.player.buffering.collectAsState()
    val position by controller.player.position.collectAsState()
    val duration by controller.player.duration.collectAsState()
    val shuffle by controller.player.shuffle.collectAsState()
    val repeat by controller.player.repeat.collectAsState()
    val visualizer by controller.player.visualizer.collectAsState()
    val error by controller.player.error.collectAsState()
    val queueSource by controller.player.queueSource.collectAsState()
    val trackMap by controller.trackMap.collectAsState()
    val scope = rememberCoroutineScope()
    val busy by controller.libraryBusy.collectAsState()
    val overrides by controller.libraryOverrides.collectAsState()
    val aliases by controller.libraryAliases.collectAsState()

    var panel by remember { mutableStateOf("none") }
    var dragSeek by remember { mutableStateOf<Float?>(null) }
    BackHandler(enabled = panel != "none") { panel = "none" }

    val accent = colors.accent
    val t = track

    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(colors.surfaceTop, colors.bg, colors.bg)))) {
        if (t == null) {
            Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    CircleAction(PulseIcons.ChevronDown, onClose, size = 42.dp, iconSize = 22.dp, contentDescription = "Свернуть")
                    Spacer(Modifier.width(12.dp))
                    Text("Плеер", style = PulseType.title, color = colors.textDim)
                }
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Icon(PulseIcons.Wave, contentDescription = null, tint = colors.muted, modifier = Modifier.size(54.dp))
                        Spacer(Modifier.height(14.dp))
                        Text("Ничего не играет", style = PulseType.h2, color = colors.text)
                        Spacer(Modifier.height(6.dp))
                        Text("Выберите трек в библиотеке или поиске", style = PulseType.body, color = colors.textDim)
                    }
                }
            }
            return@Box
        }

        val dur = if (duration > 0) duration else t.duration.toDouble()
        val fraction = if (dur > 0) ((dragSeek ?: (position / dur).toFloat()).coerceIn(0f, 1f)) else 0f
        val shownPosition = if (dragSeek != null) dragSeek!! * dur else position
        val inLibrary = overrides[t.id] ?: (aliases.containsKey(t.id) || (trackMap[t.id] ?: t).inLibrary)
        val isBusy = busy.contains(t.id)

        Column(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .then(if (panel == "none") Modifier else Modifier.clearAndSetSemantics {}),
        ) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                CircleAction(PulseIcons.ChevronDown, onClose, size = 42.dp, iconSize = 22.dp, contentDescription = "Свернуть")
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text("СЕЙЧАС ИГРАЕТ", style = PulseType.label, color = accent)
                    Text(queueSource, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                PulseChip("Текст", selected = panel == "lyrics", onClick = { panel = if (panel == "lyrics") "none" else "lyrics" }, icon = PulseIcons.Lyrics)
                Spacer(Modifier.width(8.dp))
                CircleAction(PulseIcons.Queue, onClick = { panel = if (panel == "queue") "none" else "queue" }, size = 42.dp, iconSize = 21.dp, contentDescription = "Очередь")
            }

            BoxWithConstraints(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                val cover = minOf(maxWidth * 0.72f, maxHeight * 0.94f)
                // Живой звук: та же аура, что в настольном плеере, — контур,
                // ленты сияния, кометы и искры на бите вокруг обложки.
                PulseAura(
                    player = controller.player,
                    trackKey = t.id.ifBlank { t.artist + "|" + t.title },
                    artworkUrl = t.artwork,
                    cover = cover,
                    corner = 30.dp,
                    modifier = Modifier.requiredSize(cover * AURA_SPAN),
                )
                Box(
                    Modifier.size(cover).shadow(
                        elevation = 28.dp,
                        shape = RoundedCornerShape(30.dp),
                        ambientColor = accent.copy(alpha = 0.35f),
                        spotColor = accent.copy(alpha = 0.5f),
                    )
                ) {
                    Cover(t.artwork, cover, radius = 30.dp, icon = PulseIcons.Wave)
                }
            }

            Column(Modifier.fillMaxWidth().padding(horizontal = 26.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(t.title, style = PulseType.h2.copy(fontSize = 21.sp, fontWeight = FontWeight.ExtraBold), color = colors.text, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(4.dp))
                Text(t.artist.ifBlank { "Неизвестный артист" }, style = PulseType.body.copy(color = colors.textDim, fontSize = 15.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (error != null) {
                    Spacer(Modifier.height(4.dp))
                    Text(error ?: "", style = PulseType.caption, color = colors.danger, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                }
            }

            Spacer(Modifier.height(10.dp))

            Column(Modifier.fillMaxWidth().padding(horizontal = 22.dp)) {
                PulseSlider(
                    value = fraction,
                    onValueChange = { dragSeek = it },
                    onValueChangeFinished = { f ->
                        dragSeek = null
                        if (dur > 0) controller.player.seek(f * dur)
                    },
                    height = 34.dp,
                    contentDescription = "Позиция трека",
                )
                Row(Modifier.fillMaxWidth().padding(horizontal = 2.dp)) {
                    Text(FormatTime(shownPosition), style = PulseType.clock, color = if (dragSeek != null) accent else colors.textDim)
                    Spacer(Modifier.weight(1f))
                    Text(FormatTime(dur), style = PulseType.clock, color = colors.textDim)
                }
            }

            Spacer(Modifier.height(6.dp))
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 24.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                CircleAction(
                    icon = PulseIcons.Shuffle, onClick = { controller.player.setShuffle(!shuffle) },
                    size = 44.dp, filled = false, iconSize = 21.dp,
                    tint = if (shuffle) accent else colors.textDim,
                    contentDescription = "Перемешивание: " + if (shuffle) "включено" else "выключено",
                )
                CircleAction(
                    icon = PulseIcons.Prev, onClick = { controller.player.previous() },
                    size = 52.dp, filled = false, iconSize = 28.dp,
                    contentDescription = "Предыдущий трек",
                )
                Box(
                    Modifier.size(76.dp).pulseGlow(CircleShape, 0.42f, 22.dp).clip(CircleShape).background(accent).clickable { controller.player.toggle() },
                    contentAlignment = Alignment.Center,
                ) {
                    if (buffering) {
                        CircularProgressIndicator(color = colors.accentInk, strokeWidth = 2.5.dp, modifier = Modifier.size(28.dp))
                    } else {
                        Icon(if (playing) PulseIcons.Pause else PulseIcons.Play, contentDescription = if (playing) "Пауза" else "Играть", tint = colors.accentInk, modifier = Modifier.size(34.dp))
                    }
                }
                CircleAction(
                    icon = PulseIcons.Next, onClick = { controller.player.next() },
                    size = 52.dp, filled = false, iconSize = 28.dp,
                    contentDescription = "Следующий трек",
                )
                CircleAction(
                    icon = if (repeat == "one") PulseIcons.RepeatOne else PulseIcons.Repeat,
                    onClick = { controller.player.cycleRepeat() },
                    size = 44.dp, filled = false, iconSize = 21.dp,
                    tint = if (repeat != "off") accent else colors.textDim,
                    contentDescription = "Повтор: " + when (repeat) {
                        "one" -> "один трек"
                        "all" -> "очередь"
                        else -> "выключен"
                    },
                )
            }

            Spacer(Modifier.height(12.dp))
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 22.dp),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (isBusy) {
                    Box(Modifier.height(44.dp).padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = accent, strokeWidth = 2.dp, modifier = Modifier.size(20.dp))
                    }
                } else if (inLibrary) {
                    Row(
                        Modifier.clip(RoundedCornerShape(50)).background(accent.copy(alpha = 0.13f)).border(1.dp, accent.copy(alpha = 0.34f), RoundedCornerShape(50)).padding(start = 15.dp, end = 5.dp, top = 5.dp, bottom = 5.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(PulseIcons.Heart, contentDescription = null, tint = accent, modifier = Modifier.size(17.dp))
                        Spacer(Modifier.width(7.dp))
                        Text("В моей музыке VK", style = PulseType.caption.copy(fontWeight = FontWeight.Bold), color = colors.text)
                        Spacer(Modifier.width(10.dp))
                        Row(
                            Modifier.clip(RoundedCornerShape(50)).background(colors.surfaceHigh).clickable { scope.launch { controller.setInLibrary(t, false) } }.padding(horizontal = 11.dp, vertical = 7.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(PulseIcons.Trash, contentDescription = null, tint = colors.danger, modifier = Modifier.size(15.dp))
                            Spacer(Modifier.width(5.dp))
                            Text("Убрать", style = PulseType.caption.copy(fontWeight = FontWeight.Bold), color = colors.danger)
                        }
                    }
                } else {
                    PrimaryButton("Добавить в мою музыку VK", icon = PulseIcons.HeartOutline, onClick = { scope.launch { controller.setInLibrary(t, true) } }, modifier = Modifier.fillMaxWidth())
                }
            }
            Spacer(Modifier.height(14.dp))
        }

        if (panel == "lyrics") {
            LyricsPanel(controller, t, position, onClose = { panel = "none" })
        }
        if (panel == "queue") {
            QueuePanel(controller, onClose = { panel = "none" })
        }
    }
}

@Composable
private fun LyricsPanel(controller: AppController, track: Track, position: Double, onClose: () -> Unit) {
    val colors = Pulse.colors
    var loading by remember(track.id) { mutableStateOf(true) }
    var lyrics by remember(track.id) { mutableStateOf<Lyrics?>(null) }
    val listState = rememberLazyListState()

    LaunchedEffect(track.id) {
        loading = true
        lyrics = controller.lyrics.load(track)
        loading = false
    }

    val currentIndex = lyrics?.indexAt(position) ?: -1
    LaunchedEffect(currentIndex, lyrics) {
        val l = lyrics
        if (l != null && l.synced && currentIndex >= 0) {
            try { listState.animateScrollToItem(index = currentIndex, scrollOffset = -260) } catch (_: Exception) { }
        }
    }

    Column(Modifier.fillMaxSize().background(colors.bg).statusBarsPadding().navigationBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            CircleAction(PulseIcons.ChevronDown, onClose, size = 42.dp, iconSize = 22.dp, contentDescription = "Закрыть текст")
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text("Текст песни", style = PulseType.title, color = colors.text)
                Text(track.title + " · " + track.artist, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            val l = lyrics
            if (l != null) {
                Box(Modifier.clip(RoundedCornerShape(50)).background(colors.surfaceHigh).padding(horizontal = 10.dp, vertical = 5.dp)) {
                    Text(l.source + (if (l.synced) " · синхро" else " · текст"), style = PulseType.label.copy(fontSize = 9.sp, letterSpacing = 0.6.sp), color = colors.muted)
                }
            }
        }
        when {
            loading -> Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(28.dp))
                    Spacer(Modifier.height(14.dp))
                    Text("Ищем текст…", style = PulseType.body, color = colors.textDim)
                    Spacer(Modifier.height(4.dp))
                    Text("Проверяем LRCLIB и lyrics.ovh параллельно", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.muted)
                }
            }
            lyrics == null -> Box(Modifier.fillMaxWidth().weight(1f).padding(horizontal = 30.dp), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(PulseIcons.Lyrics, contentDescription = null, tint = colors.muted, modifier = Modifier.size(40.dp))
                    Spacer(Modifier.height(14.dp))
                    Text("Текст не найден", style = PulseType.h2, color = colors.text)
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "Мы проверили оба источника. Такое бывает с редкими, новыми или концертными версиями. Попробуйте открыть текст у другой версии трека.",
                        style = PulseType.body, color = colors.textDim, textAlign = TextAlign.Center,
                    )
                }
            }
            else -> {
                val l = lyrics!!
                if (l.synced) {
                    LazyColumn(
                        state = listState,
                        modifier = Modifier.fillMaxWidth().weight(1f),
                        contentPadding = PaddingValues(start = 24.dp, end = 24.dp, top = 10.dp, bottom = 20.dp),
                        verticalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                        item(key = "top-gap") { Spacer(Modifier.height(80.dp)) }
                        itemsIndexed(l.lines) { index, line ->
                            val active = index == currentIndex
                            val color by animateColorAsState(
                                targetValue = if (active) colors.accent else if (index < currentIndex) colors.muted else colors.text,
                                animationSpec = tween(240), label = "lyricColor",
                            )
                            Text(
                                text = line.text,
                                style = PulseType.title.copy(
                                    fontSize = if (active) 21.sp else 17.sp,
                                    lineHeight = if (active) 27.sp else 23.sp,
                                    fontWeight = if (active) FontWeight.ExtraBold else FontWeight.SemiBold,
                                ),
                                color = color,
                                textAlign = TextAlign.Center,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(12.dp))
                                    .clickable { controller.player.seek(line.time) }
                                    .padding(horizontal = 8.dp, vertical = 4.dp),
                            )
                        }
                        item(key = "bottom-gap") { Spacer(Modifier.height(160.dp)) }
                    }
                    Text("Нажмите на строку, чтобы перемотать", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.muted, modifier = Modifier.fillMaxWidth().background(colors.bg).padding(vertical = 9.dp), textAlign = TextAlign.Center)
                } else {
                    LazyColumn(
                        state = listState,
                        modifier = Modifier.fillMaxWidth().weight(1f),
                        contentPadding = PaddingValues(horizontal = 24.dp, vertical = 14.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        itemsIndexed(l.plain) { _, line ->
                            Text(line, style = PulseType.title.copy(fontSize = 16.sp, lineHeight = 24.sp), color = colors.text, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                        }
                        item(key = "bottom-gap") { Spacer(Modifier.height(120.dp)) }
                    }
                    Text("Этот текст без таймингов, поэтому синхронная подсветка недоступна", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.muted, modifier = Modifier.fillMaxWidth().background(colors.bg).padding(vertical = 9.dp), textAlign = TextAlign.Center)
                }
            }
        }
    }
}

@Composable
private fun QueuePanel(controller: AppController, onClose: () -> Unit) {
    val colors = Pulse.colors
    val queue by controller.player.queue.collectAsState()
    val current by controller.player.current.collectAsState()
    val playing by controller.player.playing.collectAsState()
    val trackMap by controller.trackMap.collectAsState()
    val source by controller.player.queueSource.collectAsState()
    // Keep the position inside the real queue next to every visible row: a
    // stale id that cannot be resolved any more must not shift the tap target.
    val items = remember(queue, trackMap, current) {
        queue.mapIndexedNotNull { index, id ->
            (trackMap[id] ?: controller.player.lookup(id))?.let { index to it }
        }
    }

    Column(Modifier.fillMaxSize().background(colors.bg).statusBarsPadding().navigationBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            CircleAction(PulseIcons.ChevronDown, onClose, size = 42.dp, iconSize = 22.dp, contentDescription = "Закрыть очередь")
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text("Очередь", style = PulseType.title, color = colors.text)
                Text(trackCountLabel(items.size) + " · " + source, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        LazyColumn(
            contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 6.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(1.dp),
        ) {
            itemsIndexed(items, key = { index, pair -> pair.second.id + "#" + index }) { _, pair ->
                val queueIndex = pair.first
                val item = pair.second
                TrackRow(
                    track = item,
                    active = current?.id == item.id,
                    playing = playing && current?.id == item.id,
                    onClick = { controller.player.playAt(queueIndex) },
                )
            }
        }
    }
}
