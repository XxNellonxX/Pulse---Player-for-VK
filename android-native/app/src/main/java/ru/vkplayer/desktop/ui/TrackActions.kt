package ru.vkplayer.desktop.ui

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.launch
import ru.vkplayer.desktop.app.AppController
import ru.vkplayer.desktop.data.Track

@Composable
fun TrackActionsSheet(controller: AppController, track: Track, playlistId: String? = null, onDismiss: () -> Unit) {
    val colors = Pulse.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val trackMap by controller.trackMap.collectAsState()
    val aliases by controller.libraryAliases.collectAsState()
    val overrides by controller.libraryOverrides.collectAsState()
    val playlists by controller.playlists.collectAsState()
    val busy by controller.libraryBusy.collectAsState()
    var picker by remember { mutableStateOf(false) }
    var info by remember { mutableStateOf(false) }
    var jobBusy by remember { mutableStateOf(false) }
    val inLibrary = overrides[track.id] ?: (aliases.containsKey(track.id) || (trackMap[track.id] ?: track).inLibrary)
    val ownedPlaylists = playlists.filter { it.isVk && it.ownerId == controller.engine.accountId && !it.contentUnavailable }

    fun share() {
        val link = when {
            track.ownerId != 0L && track.audioId != 0L -> "https://vk.com/audio?z=audio_" + track.ownerId + "_" + track.audioId
            track.url.startsWith("https://") -> track.url
            else -> ""
        }
        val text = listOf(track.title, track.artist, link, "Слушаю в Pulse for VK").filter { it.isNotBlank() }.joinToString("\n")
        try {
            val send = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_SUBJECT, track.title)
                putExtra(Intent.EXTRA_TEXT, text)
            }
            context.startActivity(Intent.createChooser(send, "Поделиться треком"))
        } catch (_: Exception) {
            controller.toast("Не удалось открыть меню «Поделиться»")
        }
        onDismiss()
    }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.48f)), contentAlignment = Alignment.BottomCenter) {
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)).background(colors.surfaceTop)
                    .navigationBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp, vertical = 16.dp),
            ) {
                Box(Modifier.fillMaxWidth().padding(bottom = 12.dp), contentAlignment = Alignment.Center) {
                    Box(Modifier.size(width = 38.dp, height = 4.dp).clip(RoundedCornerShape(50)).background(colors.strokeStrong))
                }
                if (info) {
                    Text("О треке", style = PulseType.h2, color = colors.text)
                    Spacer(Modifier.height(10.dp))
                    InfoLine("Название", track.title)
                    InfoLine("Исполнитель", track.artist.ifBlank { "Неизвестен" })
                    if (track.album.isNotBlank()) InfoLine("Альбом", track.album)
                    InfoLine("Длительность", if (track.duration > 0) FormatTime(track.duration.toDouble()) else "—")
                    if (track.version != null) InfoLine("Версия", track.version ?: "")
                    if (track.isrc != null) InfoLine("ISRC", track.isrc ?: "")
                    Spacer(Modifier.height(10.dp))
                    PrimaryButton("Назад", icon = PulseIcons.ArrowBack, filled = false, onClick = { info = false }, modifier = Modifier.fillMaxWidth())
                    Spacer(Modifier.height(8.dp))
                    return@Column
                }
                if (picker) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        CircleAction(PulseIcons.ArrowBack, onClick = { picker = false }, size = 36.dp, iconSize = 18.dp, contentDescription = "Назад")
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Text("Добавить в плейлист", style = PulseType.h2, color = colors.text)
                            Text(track.title, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                    if (ownedPlaylists.isEmpty()) {
                        Text("У вас пока нет собственных плейлистов VK. Создайте первый в разделе «Плейлисты».", style = PulseType.body, color = colors.textDim)
                    } else {
                        ownedPlaylists.forEach { p ->
                            ActionRow(
                                icon = PulseIcons.PlaylistAdd,
                                title = p.title,
                                subtitle = trackCountLabel(p.trackIds.size) + if (p.trackIds.contains(track.id)) " · уже в плейлисте" else "",
                                enabled = !jobBusy && !p.trackIds.contains(track.id),
                                onClick = {
                                    if (jobBusy) return@ActionRow
                                    jobBusy = true
                                    scope.launch {
                                        val out = controller.addTrackToPlaylist(p.id, track.id)
                                        jobBusy = false
                                        if (out.error != null) controller.toast(out.error) else { controller.toast("Добавлено в «" + p.title + "»"); onDismiss() }
                                    }
                                },
                            )
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    return@Column
                }

                Row(verticalAlignment = Alignment.CenterVertically) {
                    Cover(track.artwork, 56.dp, radius = 14.dp, icon = PulseIcons.Wave)
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(track.title, style = PulseType.title.copy(fontWeight = FontWeight.Bold), color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text(track.artist.ifBlank { "Неизвестный артист" }, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                Spacer(Modifier.height(12.dp))
                // The queue and VK playlists can only hold VK tracks: external
                // SoundCloud/Yandex results are played through VK matching.
                if (track.isVk) {
                    ActionRow(PulseIcons.Queue, "Добавить в очередь", "Трек встанет в конец текущей очереди") {
                        controller.player.enqueue(listOf(track), "Очередь")
                        controller.toast("Добавлено в очередь")
                        onDismiss()
                    }
                }
                ActionRow(PulseIcons.Share, "Поделиться", "Отправить название и ссылку в любое приложение", onClick = { share() })
                if (track.isVk) {
                    ActionRow(PulseIcons.PlaylistAdd, "Добавить в плейлист", "Выбрать свой плейлист VK") { picker = true }
                }
                ActionRow(PulseIcons.Person, "К исполнителю", track.artist.ifBlank { "Открыть каталог артистов" }) {
                    val id = track.artistRefs.firstOrNull()?.id
                    if (!id.isNullOrBlank()) controller.openScreen("artist:" + id) else controller.openScreen("page:catalog")
                    onDismiss()
                }
                ActionRow(PulseIcons.Note, "О треке", "Название, альбом и длительность") { info = true }
                if (track.isVk) {
                    ActionRow(
                        icon = if (inLibrary) PulseIcons.Trash else PulseIcons.HeartOutline,
                        title = if (inLibrary) "Убрать из моей музыки VK" else "Добавить в мою музыку VK",
                        subtitle = if (inLibrary) "Трек пропадёт из библиотеки VK" else "Трек появится в разделе «Моя музыка»",
                        tint = if (inLibrary) colors.danger else colors.accent,
                        enabled = !busy.contains(track.id) && !jobBusy,
                        onClick = {
                            if (jobBusy) return@ActionRow
                            jobBusy = true
                            scope.launch {
                                controller.setInLibrary(track, !inLibrary)
                                jobBusy = false
                                if (!busy.contains(track.id)) onDismiss()
                            }
                        },
                    )
                }
                if (playlistId != null) {
                    val playlist = playlists.firstOrNull { it.id == playlistId }
                    val editable = playlist != null && playlist.ownerId == controller.engine.accountId && !playlist.contentUnavailable
                    if (editable) {
                        ActionRow(PulseIcons.Trash, "Убрать из этого плейлиста", playlist?.title.orEmpty(), enabled = !jobBusy, tint = colors.danger, onClick = {
                            if (jobBusy) return@ActionRow
                            jobBusy = true
                            scope.launch {
                                val out = controller.removeTrackFromPlaylist(playlistId, track.id)
                                jobBusy = false
                                if (out.error != null) controller.toast(out.error) else { controller.toast("Убрано из плейлиста"); onDismiss() }
                            }
                        })
                    }
                }
                Spacer(Modifier.height(6.dp))
                PrimaryButton("Закрыть", icon = PulseIcons.Close, filled = false, onClick = onDismiss, modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(8.dp))
            }
        }
    }
}

@Composable
private fun ActionRow(icon: ImageVector, title: String, subtitle: String = "", enabled: Boolean = true, tint: Color? = null, onClick: () -> Unit) {
    val colors = Pulse.colors
    val accent = tint ?: colors.accent
    Row(
        Modifier.fillMaxWidth().padding(vertical = 2.dp).clip(RoundedCornerShape(15.dp))
            .clickable(enabled = enabled, onClick = onClick).padding(horizontal = 6.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(accent.copy(alpha = if (enabled) 0.13f else 0.05f)), contentAlignment = Alignment.Center) {
            Icon(icon, contentDescription = null, tint = if (enabled) accent else colors.muted, modifier = Modifier.size(20.dp))
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = PulseType.title, color = if (enabled) colors.text else colors.muted)
            if (subtitle.isNotBlank()) Text(subtitle, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun InfoLine(label: String, value: String) {
    val colors = Pulse.colors
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        Text(label, style = PulseType.caption, color = colors.muted, modifier = Modifier.width(104.dp))
        Text(value, style = PulseType.body, color = colors.text, modifier = Modifier.weight(1f))
    }
}

