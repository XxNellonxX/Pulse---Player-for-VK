package ru.vkplayer.desktop.ui

import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ru.vkplayer.desktop.app.AppController
import ru.vkplayer.desktop.data.Playlist

@Composable
fun LibraryScreen(controller: AppController, onOpenPlaylist: (String) -> Unit) {
    val colors = Pulse.colors
    val tracks by controller.tracks.collectAsState()
    val playlists by controller.playlists.collectAsState()
    val current by controller.player.current.collectAsState()
    val playing by controller.player.playing.collectAsState()
    var tab by rememberSaveable { mutableIntStateOf(0) }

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
    val current by controller.player.current.collectAsState()
    val playing by controller.player.playing.collectAsState()
    val playlist = map[playlistId]
    val tracks = remember(playlistId, playlist, trackMap) { playlist?.trackIds?.mapNotNull { trackMap[it] } ?: emptyList() }

    Column(Modifier.fillMaxSize().background(colors.bg)) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            CircleAction(PulseIcons.ArrowBack, onBack, size = 42.dp, iconSize = 20.dp, contentDescription = "Назад")
            Spacer(Modifier.width(12.dp))
            Text("Плейлист", style = PulseType.title, color = colors.textDim, modifier = Modifier.weight(1f))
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
                    Spacer(Modifier.height(12.dp))
                }
            }
            itemsIndexed(tracks, key = { _, t -> t.id }, contentType = { _, _ -> "track" }) { index, t ->
                TrackRow(
                    track = t,
                    active = current?.id == t.id,
                    playing = playing && current?.id == t.id,
                    onClick = { controller.play(tracks, index, playlist.title) },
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
}
