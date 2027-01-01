package ru.vkplayer.desktop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import kotlinx.coroutines.launch
import ru.vkplayer.desktop.app.AppController
import ru.vkplayer.desktop.data.Playlist
import ru.vkplayer.desktop.data.Track

@Composable
fun LibraryScreen(controller: AppController, onOpenPlaylist: (String) -> Unit) {
    val colors = Pulse.colors
    val tracks by controller.tracks.collectAsState()
    val playlists by controller.playlists.collectAsState()
    val current by controller.player.current.collectAsState()
    val playing by controller.player.playing.collectAsState()
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var actionsTrack by remember { mutableStateOf<Track?>(null) }

    Column(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(horizontal = 18.dp)) {
            Text("Моя музыка", style = PulseType.h1, color = colors.text, modifier = Modifier.padding(top = 10.dp))
            Spacer(Modifier.height(2.dp))
            Text(
                if (tab == 0) trackCountLabel(tracks.size) + " · сохранены на устройстве" else playlists.size.toString() + " плейлистов из VK",
                style = PulseType.caption, color = colors.muted,
            )
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PulseChip("Треки", selected = tab == 0, onClick = { tab = 0 }, icon = PulseIcons.Note)
                PulseChip("Плейлисты", selected = tab == 1, onClick = { tab = 1 }, icon = PulseIcons.Album)
            }
            Spacer(Modifier.height(8.dp))
        }
        if (tab == 0) {
            if (tracks.isEmpty()) {
                EmptyNote("Треков пока нет", "Войдите в VK или обновите музыку на главной — библиотека подтянется сама.")
            } else {
                LazyColumn(
                    contentPadding = PaddingValues(start = 18.dp, end = 18.dp, bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(1.dp),
                ) {
                    itemsIndexed(tracks, key = { _, t -> t.id }, contentType = { _, _ -> "track" }) { index, t ->
                        TrackRow(
                            track = t,
                            active = current?.id == t.id,
                            playing = playing && current?.id == t.id,
                            onClick = { controller.play(tracks, index, "Моя музыка") },
                            onMore = { actionsTrack = t },
                        )
                    }
                }
            }
        } else {
            if (playlists.isEmpty()) {
                EmptyNote("Плейлистов пока нет", "Плейлисты из VK появятся здесь после загрузки библиотеки.")
            } else {
                LazyColumn(
                    contentPadding = PaddingValues(start = 18.dp, end = 18.dp, bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    itemsIndexed(playlists, key = { _, p -> p.id }, contentType = { _, _ -> "playlist" }) { _, p ->
                        PlaylistRow(p) { onOpenPlaylist(p.id) }
                    }
                }
            }
        }
    }
    actionsTrack?.let { track -> TrackActionsSheet(controller, track, onDismiss = { actionsTrack = null }) }
}

@Composable
private fun EmptyNote(title: String, text: String) {
    val colors = Pulse.colors
    Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 30.dp)) {
        Text(title, style = PulseType.h2, color = colors.text)
        Spacer(Modifier.height(6.dp))
        Text(text, style = PulseType.body, color = colors.textDim)
    }
}

@Composable
fun PlaylistRow(playlist: Playlist, onClick: () -> Unit) {
    val colors = Pulse.colors
    val count = if (playlist.trackIds.isNotEmpty()) playlist.trackIds.size else playlist.remoteTrackCount
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).clickable(onClick = onClick).padding(horizontal = 6.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Cover(playlist.artwork, 56.dp, radius = 14.dp, icon = PulseIcons.Album)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(playlist.title, style = PulseType.title, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(2.dp))
            Text(
                trackCountLabel(count) + (if (playlist.description.isNotBlank()) " · " + playlist.description else ""),
                style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        Spacer(Modifier.width(8.dp))
        Icon(PulseIcons.Play, contentDescription = null, tint = colors.muted, modifier = Modifier.size(20.dp))
    }
}

@Composable
fun PlaylistScreen(controller: AppController, playlistId: String, onBack: () -> Unit) {
    val colors = Pulse.colors
    val map by controller.playlistMap.collectAsState()
    val trackMap by controller.trackMap.collectAsState()
    val library by controller.tracks.collectAsState()
    val current by controller.player.current.collectAsState()
    val playing by controller.player.playing.collectAsState()
    val scope = rememberCoroutineScope()
    val playlist = map[playlistId]
    val tracks = remember(playlistId, playlist, trackMap) { playlist?.trackIds?.mapNotNull { trackMap[it] } ?: emptyList() }

    var actionsTrack by remember { mutableStateOf<Track?>(null) }
    var editOpen by remember { mutableStateOf(false) }
    var editTitle by remember { mutableStateOf("") }
    var editDescription by remember { mutableStateOf("") }
    var deleteOpen by remember { mutableStateOf(false) }
    var addOpen by remember { mutableStateOf(false) }
    var addQuery by remember { mutableStateOf("") }
    var addingId by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    val owned = playlist != null && playlist.isVk && playlist.ownerId == controller.engine.accountId && !playlist.contentUnavailable

    Column(Modifier.fillMaxSize().background(colors.bg).statusBarsPadding().navigationBarsPadding()) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            CircleAction(PulseIcons.ArrowBack, onBack, size = 42.dp, iconSize = 20.dp, contentDescription = "Назад")
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text("Плейлист", style = PulseType.title, color = colors.textDim)
                if (owned) Text("Вы владелец · можно редактировать", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.muted)
            }
            if (owned && playlist != null) {
                CircleAction(PulseIcons.Edit, onClick = {
                    editTitle = playlist.title
                    editDescription = playlist.description
                    editOpen = true
                }, size = 40.dp, iconSize = 18.dp, contentDescription = "Редактировать плейлист")
                Spacer(Modifier.width(8.dp))
                CircleAction(PulseIcons.Trash, onClick = { deleteOpen = true }, size = 40.dp, iconSize = 18.dp, tint = colors.danger, contentDescription = "Удалить плейлист")
            }
        }
        if (playlist == null) {
            Text("Плейлист не найден", style = PulseType.body, color = colors.textDim, modifier = Modifier.padding(24.dp))
            return@Column
        }
        LazyColumn(
            contentPadding = PaddingValues(start = 18.dp, end = 18.dp, bottom = 30.dp),
            verticalArrangement = Arrangement.spacedBy(1.dp),
        ) {
            item(key = "head") {
                Column {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Cover(playlist.artwork, 112.dp, radius = 24.dp, icon = PulseIcons.Album)
                        Spacer(Modifier.width(14.dp))
                        Column(Modifier.weight(1f)) {
                            Text(playlist.title, style = PulseType.h2, color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Spacer(Modifier.height(5.dp))
                            Text(
                                trackCountLabel(tracks.size) + (if (playlist.description.isNotBlank()) " · " + playlist.description else ""),
                                style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 3, overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    Spacer(Modifier.height(14.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        PrimaryButton("Слушать", icon = PulseIcons.Play, onClick = { controller.playPlaylist(playlist) }, modifier = Modifier.weight(1f))
                        PrimaryButton("Перемешать", icon = PulseIcons.Shuffle, onClick = { controller.playPlaylist(playlist, shuffle = true) }, filled = false, modifier = Modifier.weight(1f))
                    }
                    if (owned) {
                        Spacer(Modifier.height(8.dp))
                        PrimaryButton("Добавить треки из моей музыки", icon = PulseIcons.Plus, filled = false, onClick = { addQuery = ""; addOpen = true }, modifier = Modifier.fillMaxWidth())
                    }
                    Spacer(Modifier.height(12.dp))
                }
            }
            itemsIndexed(tracks, key = { _, t -> t.id }, contentType = { _, _ -> "track" }) { index, t ->
                TrackRow(
                    track = t,
                    active = current?.id == t.id,
                    playing = playing && current?.id == t.id,
                    onClick = { controller.play(tracks, index, playlist.title) },
                    onMore = { actionsTrack = t },
                )
            }
            if (tracks.isEmpty()) {
                item(key = "empty") {
                    Box(Modifier.fillMaxWidth().padding(top = 20.dp)) {
                        Text("В этом плейлисте пока нет доступных треков.", style = PulseType.body, color = colors.textDim)
                    }
                }
            }
        }
    }

    actionsTrack?.let { track ->
        TrackActionsSheet(controller, track, playlistId = playlist?.id, onDismiss = { actionsTrack = null })
    }

    if (editOpen && playlist != null) {
        Dialog(onDismissRequest = { if (!busy) editOpen = false }) {
            Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(colors.surfaceTop).border(1.dp, colors.strokeStrong, RoundedCornerShape(24.dp)).padding(20.dp)) {
                Column {
                    Text("Редактировать плейлист", style = PulseType.h2, color = colors.text)
                    Spacer(Modifier.height(4.dp))
                    Text("Изменения сохранятся в вашем аккаунте VK.", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                    Spacer(Modifier.height(14.dp))
                    FieldBox(editTitle, { if (it.length <= 100) editTitle = it }, "Название")
                    Spacer(Modifier.height(10.dp))
                    FieldBox(editDescription, { if (it.length <= 300) editDescription = it }, "Описание (необязательно)")
                    Spacer(Modifier.height(16.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        PrimaryButton("Отмена", filled = false, onClick = { if (!busy) editOpen = false }, modifier = Modifier.weight(1f))
                        PrimaryButton(if (busy) "Сохраняем…" else "Сохранить", icon = if (busy) null else PulseIcons.Check, onClick = {
                            val clean = editTitle.trim()
                            if (clean.isEmpty()) { controller.toast("Введите название плейлиста"); return@PrimaryButton }
                            if (busy) return@PrimaryButton
                            busy = true
                            scope.launch {
                                val out = controller.editPlaylist(playlist.id, clean, editDescription.trim(), playlist.trackIds)
                                busy = false
                                if (out.error != null) controller.toast(out.error) else { controller.toast("Плейлист обновлён"); editOpen = false }
                            }
                        }, modifier = Modifier.weight(1f))
                    }
                }
            }
        }
    }

    if (deleteOpen && playlist != null) {
        Dialog(onDismissRequest = { if (!busy) deleteOpen = false }) {
            Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(colors.surfaceTop).border(1.dp, colors.strokeStrong, RoundedCornerShape(24.dp)).padding(20.dp)) {
                Column {
                    Text("Удалить плейлист?", style = PulseType.h2, color = colors.text)
                    Spacer(Modifier.height(6.dp))
                    Text("«" + playlist.title + "» исчезнет из VK. Треки останутся в вашей музыке.", style = PulseType.body, color = colors.textDim)
                    Spacer(Modifier.height(16.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        PrimaryButton("Оставить", filled = false, onClick = { if (!busy) deleteOpen = false }, modifier = Modifier.weight(1f))
                        PrimaryButton(if (busy) "Удаляем…" else "Удалить", icon = if (busy) null else PulseIcons.Trash, onClick = {
                            if (busy) return@PrimaryButton
                            busy = true
                            scope.launch {
                                val out = controller.deletePlaylist(playlist.id)
                                busy = false
                                if (out.error != null) controller.toast(out.error) else {
                                    controller.toast("Плейлист удалён")
                                    deleteOpen = false
                                    onBack()
                                }
                            }
                        }, modifier = Modifier.weight(1f))
                    }
                }
            }
        }
    }

    if (addOpen && playlist != null) {
        val candidates = remember(addQuery, library, playlist.trackIds) {
            val q = addQuery.trim().lowercase()
            val existing = playlist.trackIds.toSet()
            library.asSequence()
                .filter { it.id !in existing }
                .filter { q.isEmpty() || it.title.lowercase().contains(q) || it.artist.lowercase().contains(q) }
                .take(60)
                .toList()
        }
        Dialog(onDismissRequest = { if (addingId == null) addOpen = false }) {
            Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(colors.surfaceTop).border(1.dp, colors.strokeStrong, RoundedCornerShape(24.dp)).padding(18.dp)) {
                Column {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("Добавить треки", style = PulseType.h2, color = colors.text)
                            Text("Из вашей музыки VK · " + playlist.title, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        CircleAction(PulseIcons.Close, onClick = { if (addingId == null) addOpen = false }, size = 38.dp, iconSize = 18.dp, contentDescription = "Закрыть")
                    }
                    Spacer(Modifier.height(10.dp))
                    FieldBox(addQuery, { addQuery = it }, "Название или исполнитель")
                    Spacer(Modifier.height(8.dp))
                    if (candidates.isEmpty()) {
                        Text(
                            if (library.isEmpty()) "Библиотека ещё не загружена." else "Подходящих треков нет. Возможно, они уже в плейлисте.",
                            style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, modifier = Modifier.padding(vertical = 14.dp),
                        )
                    } else {
                        LazyColumn(Modifier.fillMaxWidth().heightIn(max = 360.dp), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                            itemsIndexed(candidates, key = { _, t -> t.id }) { _, t ->
                                Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Cover(t.artwork, 42.dp, radius = 10.dp, icon = PulseIcons.Wave)
                                    Spacer(Modifier.width(10.dp))
                                    Column(Modifier.weight(1f)) {
                                        Text(t.title, style = PulseType.title.copy(fontSize = 14.sp), color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Text(t.artist, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                    if (addingId == t.id) {
                                        CircularProgressIndicator(color = colors.accent, strokeWidth = 2.dp, modifier = Modifier.size(22.dp))
                                    } else {
                                        CircleAction(PulseIcons.Plus, onClick = {
                                            if (addingId != null) return@CircleAction
                                            addingId = t.id
                                            scope.launch {
                                                val out = controller.addTrackToPlaylist(playlist.id, t.id)
                                                addingId = null
                                                if (out.error != null) controller.toast(out.error) else controller.toast("Добавлено: " + t.title)
                                            }
                                        }, size = 36.dp, iconSize = 18.dp, contentDescription = "Добавить " + t.title + " в плейлист")
                                    }
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                    PrimaryButton("Готово", icon = PulseIcons.Check, filled = false, onClick = { if (addingId == null) addOpen = false }, modifier = Modifier.fillMaxWidth())
                }
            }
        }
    }
}

