package ru.vkplayer.desktop.ui

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import kotlinx.coroutines.launch
import ru.vkplayer.desktop.app.AppController

@Composable
fun HistoryScreen(controller: AppController, onBack: () -> Unit) {
    val colors = Pulse.colors
    val history by controller.player.history.collectAsState()
    val trackMap by controller.trackMap.collectAsState()
    val current by controller.player.current.collectAsState()
    val playing by controller.player.playing.collectAsState()
    val tracks = remember(history, trackMap) { history.mapNotNull { trackMap[it] ?: controller.player.lookup(it) } }
    var actionsTrack by remember { mutableStateOf<ru.vkplayer.desktop.data.Track?>(null) }
    PageScaffold("История", trackCountLabel(tracks.size) + " прослушиваний", onBack) {
        if (tracks.isEmpty()) {
            Box(Modifier.fillMaxWidth().padding(28.dp), contentAlignment = Alignment.Center) {
                Text("Вы ещё ничего не слушали. История появится после первого трека.", style = PulseType.body, color = colors.textDim)
            }
        } else {
            LazyColumn(contentPadding = PaddingValues(horizontal = 18.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                itemsIndexed(tracks, key = { index, t -> t.id + "#" + index }) { index, t ->
                    TrackRow(
                        track = t,
                        active = current?.id == t.id,
                        playing = playing && current?.id == t.id,
                        onClick = { controller.play(tracks, index, "История") },
                        onMore = { actionsTrack = t },
                    )
                }
                item { Spacer(Modifier.height(24.dp)) }
            }
        }
    }
    actionsTrack?.let { TrackActionsSheet(controller, it, onDismiss = { actionsTrack = null }) }
}

@Composable
fun PlaylistsScreen(controller: AppController, onBack: () -> Unit, onOpenPlaylist: (String) -> Unit) {
    val colors = Pulse.colors
    val playlists by controller.playlists.collectAsState()
    val scope = rememberCoroutineScope()
    var createOpen by remember { mutableStateOf(false) }
    var title by remember { mutableStateOf("") }
    var description by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    PageScaffold("Плейлисты", playlists.size.toString() + " в аккаунте VK", onBack, trailing = {
        CircleAction(PulseIcons.Plus, onClick = { title = ""; description = ""; createOpen = true }, filled = true, size = 42.dp, iconSize = 20.dp, contentDescription = "Создать плейлист")
    }) {
        if (playlists.isEmpty()) {
            Box(Modifier.fillMaxWidth().padding(28.dp), contentAlignment = Alignment.Center) {
                Text("Плейлистов пока нет. Нажмите «+», чтобы создать первый.", style = PulseType.body, color = colors.textDim)
            }
        } else {
            LazyColumn(contentPadding = PaddingValues(horizontal = 18.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                itemsIndexed(playlists, key = { _, p -> p.id }) { _, p ->
                    PlaylistRow(p) { onOpenPlaylist(p.id) }
                }
                item { Spacer(Modifier.height(24.dp)) }
            }
        }
    }
    if (createOpen) {
        Dialog(onDismissRequest = { if (!busy) createOpen = false }) {
            Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(colors.surfaceTop).border(1.dp, colors.strokeStrong, RoundedCornerShape(24.dp)).padding(20.dp)) {
                Column {
                    Text("Новый плейлист VK", style = PulseType.h2, color = colors.text)
                    Spacer(Modifier.height(4.dp))
                    Text("Он появится в вашем аккаунте и синхронизируется с VK.", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                    Spacer(Modifier.height(14.dp))
                    FieldBox(title, { if (it.length <= 100) title = it }, "Название")
                    Spacer(Modifier.height(10.dp))
                    FieldBox(description, { if (it.length <= 300) description = it }, "Описание (необязательно)")
                    Spacer(Modifier.height(16.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        PrimaryButton("Отмена", filled = false, onClick = { if (!busy) createOpen = false }, modifier = Modifier.weight(1f))
                        PrimaryButton(if (busy) "Создаём…" else "Создать", icon = if (busy) null else PulseIcons.Check, onClick = {
                            val clean = title.trim()
                            if (clean.isEmpty()) { controller.toast("Введите название плейлиста"); return@PrimaryButton }
                            if (busy) return@PrimaryButton
                            busy = true
                            scope.launch {
                                val out = controller.createPlaylist(clean, description.trim())
                                busy = false
                                if (out.error != null) controller.toast(out.error) else { controller.toast("Плейлист «" + clean + "» создан"); createOpen = false }
                            }
                        }, modifier = Modifier.weight(1f))
                    }
                }
            }
        }
    }
}

private fun queryDisplayName(context: Context, uri: Uri): String {
    try {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val value = cursor.getString(0)
                if (!value.isNullOrBlank()) return value
            }
        }
    } catch (_: Exception) { }
    return uri.lastPathSegment?.substringAfterLast('/') ?: "audio.mp3"
}

@Composable
fun UploadScreen(controller: AppController, onBack: () -> Unit) {
    val colors = Pulse.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var pickedUri by remember { mutableStateOf<Uri?>(null) }
    var pickedName by remember { mutableStateOf("") }
    var title by remember { mutableStateOf("") }
    var artist by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var progress by remember { mutableStateOf<Int?>(null) }
    var statusLine by remember { mutableStateOf("") }
    var success by remember { mutableStateOf(false) }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            val raw = queryDisplayName(context, uri)
            val mime = try { context.contentResolver.getType(uri) ?: "" } catch (_: Exception) { "" }
            val name = if (!raw.lowercase().endsWith(".mp3") && (mime.contains("mpeg") || mime.contains("mp3"))) raw + ".mp3" else raw
            pickedUri = uri
            pickedName = name
            success = false
            statusLine = ""
            progress = null
            val stem = name.substringBeforeLast('.').trim()
            val parts = stem.split(" - ", limit = 2)
            title = if (parts.size == 2) parts[1].trim() else stem
            artist = if (parts.size == 2) parts[0].trim() else ""
        }
    }

    PageScaffold("Загрузить в VK", "Оригинальный MP3 в вашу музыку", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp)) {
            CardBox(Modifier.fillMaxWidth(), padding = 18.dp) {
                Column {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(46.dp).clip(RoundedCornerShape(14.dp)).background(colors.accent.copy(alpha = 0.15f)), contentAlignment = Alignment.Center) {
                            Icon(PulseIcons.Plus, contentDescription = null, tint = colors.accent, modifier = Modifier.size(24.dp))
                        }
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text("Музыка с устройства", style = PulseType.h2, color = colors.text)
                            Text("Файл уйдёт через вашу авторизованную страницу VK", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                        }
                    }
                    Spacer(Modifier.height(12.dp))
                    Text("Поддерживается MP3 до 200 МБ. Перед отправкой можно исправить название и исполнителя. После загрузки трек появится в разделе «Моя музыка».", style = PulseType.body, color = colors.textDim)
                    Spacer(Modifier.height(14.dp))
                    PulseChip(
                        text = if (pickedUri == null) "Выбрать MP3" else "Выбрать другой файл",
                        selected = pickedUri != null,
                        icon = PulseIcons.Note,
                        onClick = { if (!busy) picker.launch(arrayOf("audio/mpeg", "audio/mp3", "audio/*")) },
                    )
                    if (pickedUri != null) {
                        Spacer(Modifier.height(12.dp))
                        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(colors.surfaceHigh).padding(horizontal = 13.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(PulseIcons.Check, contentDescription = null, tint = colors.accent, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(9.dp))
                            Text(pickedName, style = PulseType.title.copy(fontSize = 14.sp), color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
            Spacer(Modifier.height(12.dp))

            CardBox(Modifier.fillMaxWidth(), padding = 16.dp) {
                Column {
                    Text("НАЗВАНИЕ И ИСПОЛНИТЕЛЬ", style = PulseType.label, color = colors.muted)
                    Spacer(Modifier.height(10.dp))
                    Text("Название", style = PulseType.caption, color = colors.textDim)
                    Spacer(Modifier.height(5.dp))
                    FieldBox(title, { if (it.length <= 300) title = it }, "Например, Ночной город")
                    Spacer(Modifier.height(10.dp))
                    Text("Исполнитель", style = PulseType.caption, color = colors.textDim)
                    Spacer(Modifier.height(5.dp))
                    FieldBox(artist, { if (it.length <= 300) artist = it }, "Например, Pulse")
                    Spacer(Modifier.height(6.dp))
                    Text("VK может сам дополнить метаданные из файла, если поля оставить пустыми.", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.muted)
                }
            }
            Spacer(Modifier.height(12.dp))

            if (busy || statusLine.isNotEmpty()) {
                CardBox(Modifier.fillMaxWidth(), padding = 16.dp) {
                    Column {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (busy) CircularProgressIndicator(color = colors.accent, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                            else Icon(if (success) PulseIcons.Check else PulseIcons.Wave, contentDescription = null, tint = if (success) colors.accent else colors.danger, modifier = Modifier.size(19.dp))
                            Spacer(Modifier.width(9.dp))
                            Text(statusLine.ifBlank { "Загружаем…" }, style = PulseType.caption.copy(fontWeight = FontWeight.SemiBold), color = if (success) colors.accent else colors.text)
                        }
                        val p = progress
                        if (busy && p != null) {
                            Spacer(Modifier.height(10.dp))
                            Box(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(50)).background(colors.strokeStrong)) {
                                Box(Modifier.fillMaxWidth(p.coerceIn(0, 100) / 100f).height(6.dp).clip(RoundedCornerShape(50)).background(colors.accent))
                            }
                        }
                    }
                }
                Spacer(Modifier.height(12.dp))
            }

            PrimaryButton(
                text = if (busy) "Загружаем в VK…" else "Загрузить в VK",
                icon = if (busy) null else PulseIcons.Plus,
                onClick = {
                    val uri = pickedUri
                    if (uri == null) { controller.toast("Сначала выберите MP3"); return@PrimaryButton }
                    if (busy) return@PrimaryButton
                    busy = true
                    success = false
                    progress = 0
                    statusLine = "Проверяем файл…"
                    scope.launch {
                        val out = controller.uploadMp3(uri, pickedName, title, artist) { _, pct, message ->
                            progress = pct ?: progress
                            statusLine = message
                        }
                        busy = false
                        success = out.ok
                        statusLine = out.message
                        if (out.ok) {
                            controller.toast(out.message)
                            controller.refresh()
                        } else {
                            controller.toast(out.message)
                        }
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(12.dp))
            Text(
                "Загрузка идёт напрямую в VK. Если соединение прервётся после сохранения, сначала обновите библиотеку — трек может уже быть в аккаунте, и повторная загрузка создаст дубль.",
                style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.muted,
            )
            Spacer(Modifier.height(26.dp))
        }
    }
}


@Composable
fun FieldBox(value: String, onChange: (String) -> Unit, placeholder: String) {
    val colors = Pulse.colors
    Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(colors.surfaceHigh).border(1.dp, colors.strokeStrong, RoundedCornerShape(14.dp)).padding(horizontal = 14.dp, vertical = 12.dp)) {
        BasicTextField(
            value = value,
            onValueChange = onChange,
            singleLine = true,
            textStyle = PulseType.body.copy(color = colors.text, fontSize = 15.sp),
            cursorBrush = SolidColor(colors.accent),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
            modifier = Modifier.fillMaxWidth(),
            decorationBox = { inner -> Box { if (value.isEmpty()) Text(placeholder, style = PulseType.body.copy(fontSize = 15.sp), color = colors.muted); inner() } },
        )
    }
}

@Composable
fun LocalFilesScreen(controller: AppController, onBack: () -> Unit) {
    val colors = Pulse.colors
    PageScaffold("Локальные файлы", "Музыка с этого устройства", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp)) {
            CardBox(Modifier.fillMaxWidth()) {
                Column {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(44.dp).clip(RoundedCornerShape(14.dp)).background(colors.accent.copy(alpha = 0.14f)), contentAlignment = Alignment.Center) {
                            Icon(PulseIcons.Note, contentDescription = null, tint = colors.accent, modifier = Modifier.size(22.dp))
                        }
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text("Локальная музыка", style = PulseType.title.copy(fontWeight = FontWeight.Bold), color = colors.text)
                            Text("В этой сборке плеер работает с музыкой VK. Импорт файлов с телефона появится в следующем обновлении.", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                        }
                    }
                    Spacer(Modifier.height(14.dp))
                    PrimaryButton("Загрузить MP3 в VK", icon = PulseIcons.Plus, onClick = { controller.openScreen("page:upload") }, modifier = Modifier.fillMaxWidth())
                }
            }
            Spacer(Modifier.height(12.dp))
            CardBox(Modifier.fillMaxWidth()) {
                Text(
                    "В этой сборке можно перенести MP3 с телефона в свою музыку VK в разделе «Загрузить». Локальное воспроизведение файлов с устройства появится в следующем обновлении.",
                    style = PulseType.body, color = colors.textDim,
                )
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

