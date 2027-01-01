package ru.vkplayer.desktop.ui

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
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ru.vkplayer.desktop.app.AppController
import ru.vkplayer.desktop.data.Playlist
import ru.vkplayer.desktop.data.Track
import java.util.Calendar

@Composable
fun PlaylistCard(playlist: Playlist, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val colors = Pulse.colors
    Column(
        modifier.width(138.dp).clickable(onClick = onClick)
            .semantics(mergeDescendants = true) { contentDescription = playlist.title + ", " + trackCountLabel(playlist.trackIds.size) },
    ) {
        Cover(playlist.artwork, 138.dp, radius = 18.dp, icon = PulseIcons.Album)
        Spacer(Modifier.height(8.dp))
        Text(playlist.title, style = PulseType.title.copy(fontSize = 14.sp), color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(
            trackCountLabel(playlist.trackIds.size),
            style = PulseType.caption.copy(fontWeight = FontWeight.Normal),
            color = colors.muted,
            maxLines = 1,
        )
    }
}

fun trackCountLabel(count: Int): String {
    val mod10 = count % 10
    val mod100 = count % 100
    val word = when {
        mod10 == 1 && mod100 != 11 -> "трек"
        mod10 in 2..4 && mod100 !in 12..14 -> "трека"
        else -> "треков"
    }
    return count.toString() + " " + word
}

@Composable
fun ArtCard(track: Track, active: Boolean, onClick: () -> Unit) {
    val colors = Pulse.colors
    Column(
        Modifier.width(124.dp).clickable(onClick = onClick)
            .semantics(mergeDescendants = true) {
                contentDescription = track.title + if (track.artist.isBlank()) "" else ", " + track.artist
            },
    ) {
        Cover(track.artwork, 124.dp, radius = 18.dp, icon = PulseIcons.Wave)
        Spacer(Modifier.height(7.dp))
        Text(track.title, style = PulseType.title.copy(fontSize = 13.5.sp), color = if (active) colors.accent else colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(track.artist, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun HomeScreen(controller: AppController, onOpenTab: (Int) -> Unit, onOpenPlaylist: (String) -> Unit, onOpenPage: (String) -> Unit = {}) {
    val colors = Pulse.colors
    val status by controller.vkStatus.collectAsState()
    val tracks by controller.tracks.collectAsState()
    val playlists by controller.playlists.collectAsState()
    val settings by controller.settings.collectAsState()
    val current by controller.player.current.collectAsState()
    val playing by controller.player.playing.collectAsState()
    val history by controller.player.history.collectAsState()
    val trackMap by controller.trackMap.collectAsState()

    val recent = remember(tracks) { tracks.sortedByDescending { it.addedAt }.take(24) }
    val historyTracks = remember(history, trackMap) { history.mapNotNull { trackMap[it] }.take(6) }
    val hour = remember { Calendar.getInstance().get(Calendar.HOUR_OF_DAY) }
    val greeting = when (hour) {
        in 5..11 -> "Доброе утро"
        in 12..17 -> "Добрый день"
        in 18..22 -> "Добрый вечер"
        else -> "Доброй ночи"
    }
    val name = settings.displayName.trim().ifBlank { status.userName.trim().substringBefore(" ").ifBlank { "меломан" } }

    LazyColumn(
        modifier = Modifier.fillMaxWidth(),
        contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 6.dp, bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        item(key = "header") {
            Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.Bottom) {
                        Text("PULSE", style = PulseType.h1.copy(fontWeight = FontWeight.Black, letterSpacing = 1.5.sp, fontSize = 23.sp), color = colors.text)
                        Box(Modifier.padding(start = 3.dp, bottom = 4.dp).size(7.dp).clip(CircleShape).background(colors.accent))
                    }
                    Text("музыка без лишнего", style = PulseType.caption, color = colors.muted)
                }
                CircleAction(
                    PulseIcons.Refresh, onClick = { controller.refresh() }, size = 40.dp, iconSize = 19.dp,
                    contentDescription = "Обновить библиотеку",
                )
                Spacer(Modifier.width(8.dp))
                Box(
                    Modifier.size(40.dp).clip(CircleShape).background(colors.accent.copy(alpha = 0.18f)).border(1.dp, colors.accent.copy(alpha = 0.4f), CircleShape)
                        .semantics { contentDescription = "Открыть профиль" }
                        .clickable { onOpenTab(5) },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(name.take(1).uppercase(), style = PulseType.title.copy(fontWeight = FontWeight.Black), color = colors.accent)
                }
            }
        }
        item(key = "greeting") {
            Column(Modifier.padding(top = 8.dp, bottom = 6.dp)) {
                Text(greeting, style = PulseType.display, color = colors.text)
                Text(name, style = PulseType.display, color = colors.accent)
            }
        }
        item(key = "status") {
            VkStatusCard(
                phase = status.phase,
                accountId = status.accountId,
                userName = status.userName,
                message = status.message,
                error = status.error,
                progressTracks = status.progressTracks,
                progressTotal = status.progressTotal,
                progressPlaylists = status.playlistsDone,
                trackCount = if (tracks.isNotEmpty()) tracks.size else status.trackCount,
                playlistCount = if (playlists.isNotEmpty()) playlists.size else status.playlistCount,
                onLogin = { controller.login() },
                onRetry = { controller.refresh() },
            )
            Spacer(Modifier.height(6.dp))
        }
        item(key = "hero") {
            MixHero(onOpen = { onOpenTab(2) })
            Spacer(Modifier.height(8.dp))
        }
        item(key = "shortcuts") {
            val shortcuts = listOf(
                triple("Моя музыка", PulseIcons.Library) { onOpenTab(4) },
                triple("Плейлисты", PulseIcons.Album) { onOpenPage("page:playlists") },
                triple("История", PulseIcons.History) { onOpenPage("page:history") },
                triple("Вайб", PulseIcons.Vibe) { onOpenTab(3) },
                triple("Каталог", PulseIcons.Users) { onOpenPage("page:catalog") },
                triple("Сниппеты", PulseIcons.Mic) { onOpenPage("page:snippets") },
                triple("Новинки", PulseIcons.Sparkle) { onOpenPage("page:updates") },
                triple("Рекоменд.", PulseIcons.Wave) { onOpenPage("page:recommend") },
                triple("Локальные", PulseIcons.Note) { onOpenPage("page:local") },
                triple("Загрузить", PulseIcons.Plus) { onOpenPage("page:upload") },
                triple("Эквалайзер", PulseIcons.Tune) { onOpenPage("settings:equalizer") },
                triple("Настройки", PulseIcons.More) { onOpenPage("settings:system") },
            )
            val largeText = LocalDensity.current.fontScale > 1.15f
            BoxWithConstraints(Modifier.fillMaxWidth()) {
                val columns = if (maxWidth >= 360.dp && !largeText) 4 else 3
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    shortcuts.chunked(columns).forEach { row ->
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            row.forEach { (label, icon, action) ->
                                Shortcut(label, icon, Modifier.weight(1f), action)
                            }
                            repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                        }
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
        }
        if (recent.isNotEmpty()) {
            item(key = "recent_head") { SectionHeader("Из вашей музыки", action = "Все ›") { onOpenTab(4) } }
            item(key = "recent_row") {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp), contentPadding = PaddingValues(horizontal = 2.dp, vertical = 2.dp)) {
                    items(recent, key = { it.id }) { t ->
                        ArtCard(t, active = current?.id == t.id) {
                            controller.play(recent, recent.indexOf(t), "Недавно добавленные")
                        }
                    }
                }
            }
        }
        if (historyTracks.isNotEmpty()) {
            item(key = "history_head") { SectionHeader("Вы недавно слушали") }
            items(historyTracks, key = { "h-" + it.id }) { t ->
                TrackRow(
                    track = t,
                    active = current?.id == t.id,
                    playing = playing && current?.id == t.id,
                    onClick = { controller.play(historyTracks, historyTracks.indexOf(t), "История") },
                )
            }
        }
        if (playlists.isNotEmpty()) {
            item(key = "playlists_head") { SectionHeader("Плейлисты VK", action = "Все ›") { onOpenTab(4) } }
            item(key = "playlists_row") {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp), contentPadding = PaddingValues(horizontal = 2.dp, vertical = 2.dp)) {
                    items(playlists.take(20), key = { it.id }) { p ->
                        PlaylistCard(p, onClick = { onOpenPlaylist(p.id) })
                    }
                }
            }
        }
        if (recent.isEmpty() && status.phase != "ready") {
            item(key = "empty") {
                CardBox(Modifier.fillMaxWidth().padding(top = 12.dp)) {
                    Column {
                        Text("Пока пусто", style = PulseType.h2, color = colors.text)
                        Spacer(Modifier.height(4.dp))
                        Text(
                            "Подключите VK, чтобы Pulse загрузил вашу музыку, плейлисты и рекомендации. Всё сохранится на устройстве.",
                            style = PulseType.body, color = colors.textDim,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun VkStatusCard(
    phase: String,
    accountId: Long,
    userName: String,
    message: String,
    error: String?,
    progressTracks: Int,
    progressTotal: Int,
    progressPlaylists: Int,
    trackCount: Int,
    playlistCount: Int,
    onLogin: () -> Unit,
    onRetry: () -> Unit,
) {
    val colors = Pulse.colors
    val connected = phase == "ready" || trackCount > 0
    CardBox(Modifier.fillMaxWidth()) {
        Column {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.size(38.dp).clip(RoundedCornerShape(12.dp)).background(colors.accent.copy(alpha = 0.16f)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(PulseIcons.Wave, contentDescription = null, tint = colors.accent, modifier = Modifier.size(20.dp))
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(
                        text = when (phase) {
                            "ready" -> "VK подключён"
                            "syncing" -> "Загружаем музыку VK"
                            "needs-login" -> "Нужно войти в VK"
                            "error" -> "Не удалось обновить"
                            else -> "Подключаемся к VK…"
                        },
                        style = PulseType.title,
                        color = colors.text,
                    )
                    val subtitle = when (phase) {
                        "ready" -> trackCountLabel(trackCount) + " · " + playlistCount + " плейлистов"
                        "syncing" -> if (progressTotal > 0) "Треков: " + progressTracks + " из " + progressTotal else (message.ifBlank { "Собираем библиотеку…" })
                        "needs-login" -> "Войдите один раз — дальше всё загрузится само"
                        "error" -> error ?: message.ifBlank { "Проверьте соединение" }
                        else -> message.ifBlank { "Открываем vk.com/audio" }
                    }
                    Text(subtitle, style = PulseType.caption.copy(fontWeight = FontWeight.Normal, fontSize = 12.5.sp), color = colors.textDim, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                if (phase == "ready") {
                    Box(Modifier.size(10.dp).clip(CircleShape).background(colors.accent))
                }
            }
            if (phase == "syncing" || phase == "opening" || phase == "idle") {
                Spacer(Modifier.height(12.dp))
                if (progressTotal > 0) {
                    LinearProgressIndicator(
                        progress = { (progressTracks.toFloat() / progressTotal.toFloat()).coerceIn(0.02f, 1f) },
                        modifier = Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)),
                        color = colors.accent,
                        trackColor = colors.strokeStrong,
                    )
                } else {
                    LinearProgressIndicator(
                        modifier = Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)),
                        color = colors.accent,
                        trackColor = colors.strokeStrong,
                    )
                }
            }
            if (phase == "needs-login") {
                Spacer(Modifier.height(12.dp))
                PrimaryButton("Войти через VK", icon = PulseIcons.Person, onClick = onLogin, modifier = Modifier.fillMaxWidth())
            }
            if (phase == "error") {
                Spacer(Modifier.height(12.dp))
                PrimaryButton("Повторить", icon = PulseIcons.Refresh, onClick = onRetry, modifier = Modifier.fillMaxWidth())
            }
            if (connected && phase != "ready" && phase != "syncing") {
                Spacer(Modifier.height(8.dp))
                Text(trackCountLabel(trackCount) + " уже на устройстве", style = PulseType.caption, color = colors.muted)
            }
        }
    }
}

@Composable
fun PrimaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    filled: Boolean = true,
) {
    val colors = Pulse.colors
    Row(
        modifier = modifier
            .then(if (filled) Modifier.pulseGlow(RoundedCornerShape(16.dp), 0.34f, 18.dp) else Modifier)
            .clip(RoundedCornerShape(16.dp))
            .background(if (filled) colors.accent else colors.surfaceHigh)
            .border(1.dp, if (filled) Color.Transparent else colors.strokeStrong, RoundedCornerShape(16.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 13.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, tint = if (filled) colors.accentInk else colors.text, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
        }
        Text(
            text,
            style = PulseType.button,
            color = if (filled) colors.accentInk else colors.text,
            textAlign = TextAlign.Center,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun Shortcut(label: String, icon: ImageVector, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val colors = Pulse.colors
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(18.dp))
            .background(colors.surface)
            .border(1.dp, colors.stroke, RoundedCornerShape(18.dp))
            .clickable(onClick = onClick)
            .padding(vertical = 12.dp, horizontal = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier.size(36.dp).pulseGlow(RoundedCornerShape(12.dp), 0.22f, 12.dp).clip(RoundedCornerShape(12.dp)).background(colors.accent.copy(alpha = 0.14f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, contentDescription = null, tint = colors.accent, modifier = Modifier.size(19.dp))
        }
        Spacer(Modifier.height(7.dp))
        Text(label, style = PulseType.caption.copy(fontWeight = FontWeight.SemiBold), color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

private fun triple(label: String, icon: ImageVector, action: () -> Unit): Triple<String, ImageVector, () -> Unit> =
    Triple(label, icon, action)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MixHero(onOpen: () -> Unit) {
    val colors = Pulse.colors
    Box(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(24.dp))
            .background(Brush.linearGradient(listOf(colors.accent.copy(alpha = 0.32f), colors.surfaceTop, colors.surface)))
            .border(1.dp, colors.accent.copy(alpha = 0.28f), RoundedCornerShape(24.dp))
            .clickable(onClick = onOpen)
            .padding(18.dp),
    ) {
        Column {
            Text("PULSE MIX", style = PulseType.label.copy(letterSpacing = 1.8.sp), color = colors.accent)
            Spacer(Modifier.height(8.dp))
            Text("Микс под ваше настроение", style = PulseType.h1.copy(fontSize = 24.sp), color = colors.text)
            Spacer(Modifier.height(6.dp))
            Text("Соберём бесконечную очередь из вашей библиотеки, истории и похожих артистов.", style = PulseType.body, color = colors.textDim)
            Spacer(Modifier.height(14.dp))
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(
                    Modifier.pulseGlow(RoundedCornerShape(50), 0.32f, 16.dp).clip(RoundedCornerShape(50)).background(colors.accent).clickable(onClick = onOpen).padding(horizontal = 18.dp, vertical = 11.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(PulseIcons.Play, contentDescription = null, tint = colors.accentInk, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Открыть микс", style = PulseType.button, color = colors.accentInk)
                }
                Row(
                    Modifier.clip(RoundedCornerShape(50)).background(colors.surfaceHigh).clickable(onClick = onOpen).padding(horizontal = 16.dp, vertical = 11.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(PulseIcons.Tune, contentDescription = null, tint = colors.text, modifier = Modifier.size(17.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Настроить", style = PulseType.button, color = colors.text)
                }
            }
        }
    }
}
