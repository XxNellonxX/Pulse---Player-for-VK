package ru.vkplayer.desktop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import ru.vkplayer.desktop.app.AppController

private val accentSwatches = listOf(
    "лаймовый" to 0xFFB6F36A, "жёлтый" to 0xFFF2E14C, "голубой" to 0xFF7AD7FF, "мятный" to 0xFF6EE7B7,
    "сиреневый" to 0xFFC792EA, "оранжевый" to 0xFFFF8A65, "розовый" to 0xFFFF6FA8, "белый" to 0xFFF3F6F2,
)

@Composable
fun ProfileScreen(controller: AppController) {
    val colors = Pulse.colors
    val settings by controller.settings.collectAsState()
    val status by controller.vkStatus.collectAsState()
    val tracks by controller.tracks.collectAsState()
    val volume by controller.player.volume.collectAsState()
    val visualizer by controller.player.visualizer.collectAsState()

    var renameOpen by remember { mutableStateOf(false) }
    var logoutOpen by remember { mutableStateOf(false) }
    var nameDraft by remember { mutableStateOf("") }
    var dragVolume by remember { mutableStateOf<Float?>(null) }

    val vkName = status.userName.trim()
    val display = settings.displayName.trim().ifBlank { vkName.ifBlank { "Слушатель" } }
    val connected = status.phase == "ready" || status.accountId > 0 || tracks.isNotEmpty()

    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp)) {
        Text("Профиль", style = PulseType.h1, color = colors.text, modifier = Modifier.padding(top = 10.dp))
        Spacer(Modifier.height(14.dp))

        CardBox(Modifier.fillMaxWidth()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.size(64.dp).clip(CircleShape).background(colors.accent.copy(alpha = 0.18f)).border(1.5.dp, colors.accent.copy(alpha = 0.5f), CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(display.take(1).uppercase(), style = PulseType.h1.copy(fontWeight = FontWeight.Black), color = colors.accent)
                }
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(display, style = PulseType.h2, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("Это имя видят только вы", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                }
                CircleAction(PulseIcons.Edit, onClick = { nameDraft = display; renameOpen = true }, size = 42.dp, iconSize = 19.dp, contentDescription = "Переименоваться")
            }
        }
        Spacer(Modifier.height(12.dp))

        CardBox(Modifier.fillMaxWidth()) {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        Modifier.size(38.dp).clip(RoundedCornerShape(12.dp)).background(colors.accent.copy(alpha = 0.16f)),
                        contentAlignment = Alignment.Center,
                    ) { Icon(PulseIcons.Users, contentDescription = null, tint = colors.accent, modifier = Modifier.size(20.dp)) }
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(
                            if (connected) "VK · " + vkName.ifBlank { "аккаунт подключён" } else "VK не подключён",
                            style = PulseType.title, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            if (connected) (if (status.accountId > 0) "ID " + status.accountId + " · " else "") + trackCountLabel(tracks.size) + " в библиотеке"
                            else "Войдите, чтобы загрузить музыку и плейлисты",
                            style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 2, overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                Spacer(Modifier.height(12.dp))
                if (!connected) {
                    PrimaryButton("Войти через VK", icon = PulseIcons.Person, onClick = { controller.login() }, modifier = Modifier.fillMaxWidth())
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PrimaryButton("Обновить", icon = PulseIcons.Refresh, onClick = { controller.refresh() }, filled = false, modifier = Modifier.weight(1f))
                        PrimaryButton("Выйти", icon = PulseIcons.Logout, onClick = { logoutOpen = true }, filled = false, modifier = Modifier.weight(1f))
                    }
                }
            }
        }
        Spacer(Modifier.height(12.dp))

        CardBox(Modifier.fillMaxWidth()) {
            Column {
                Text("ОФОРМЛЕНИЕ", style = PulseType.label, color = colors.muted)
                Spacer(Modifier.height(10.dp))
                Text("Акцентный цвет", style = PulseType.title, color = colors.text)
                Spacer(Modifier.height(10.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    accentSwatches.forEach { (name, c) ->
                        val selected = settings.accent == c
                        Box(
                            Modifier.size(34.dp).clip(CircleShape).border(2.dp, if (selected) colors.text else Color.Transparent, CircleShape).padding(4.dp)
                                .clip(CircleShape).background(Color(c))
                                .semantics {
                                    contentDescription = "Акцентный цвет: $name"
                                    if (selected) stateDescription = "выбран"
                                }
                                .clickable { controller.updateSettings { it.copy(accent = c) } },
                        )
                    }
                }
                Spacer(Modifier.height(16.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Живой звук", style = PulseType.title, color = colors.text)
                        Text("Обложка и эквалайзер пульсируют в такт музыке", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                    }
                    Spacer(Modifier.width(10.dp))
                    PulseSwitch(checked = visualizer, contentDescription = "Живой звук") { on ->
                        controller.player.setVisualizer(on)
                        controller.updateSettings { it.copy(visualizerEnabled = on) }
                    }
                }
                Spacer(Modifier.height(14.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Экран блокировки", style = PulseType.title, color = colors.text)
                        Text("Плеер-уведомление и кнопки в шторке", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                    }
                    Spacer(Modifier.width(10.dp))
                    PulseSwitch(checked = settings.lockscreenControls, contentDescription = "Экран блокировки") { on ->
                        controller.updateSettings { it.copy(lockscreenControls = on) }
                    }
                }
            }
        }
        Spacer(Modifier.height(12.dp))

        CardBox(Modifier.fillMaxWidth()) {
            Column {
                Text("ЗВУК", style = PulseType.label, color = colors.muted)
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Громкость плеера", style = PulseType.title, color = colors.text, modifier = Modifier.weight(1f))
                    Text(((dragVolume ?: volume) * 100).toInt().toString() + "%", style = PulseType.caption.copy(fontWeight = FontWeight.Bold), color = colors.accent)
                }
                Spacer(Modifier.height(2.dp))
                PulseSlider(
                    value = dragVolume ?: volume,
                    contentDescription = "Громкость плеера",
                    onValueChange = { dragVolume = it },
                    onValueChangeFinished = { f ->
                        dragVolume = null
                        controller.player.setVolume(f)
                    },
                )
                Text("Громкость самого плеера. Уровень медиагромкости Android остаётся независимым.", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
            }
        }
        Spacer(Modifier.height(12.dp))

        CardBox(Modifier.fillMaxWidth()) {
            Column {
                Text("О ПРИЛОЖЕНИИ", style = PulseType.label, color = colors.muted)
                Spacer(Modifier.height(8.dp))
                Text("Pulse 2.0.0 · Native Android", style = PulseType.title, color = colors.text)
                Spacer(Modifier.height(4.dp))
                Text(
                    "Нативное приложение на Kotlin и Jetpack Compose. Музыка VK звучит через официальную страницу в системном WebView, а весь интерфейс работает на устройстве. Библиотека, очередь, имя и настройки хранятся только на этом телефоне.",
                    style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim,
                )
            }
        }
        Spacer(Modifier.height(24.dp))
    }

    if (renameOpen) {
        Dialog(onDismissRequest = { renameOpen = false }) {
            Box(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(colors.surfaceTop).border(1.dp, colors.strokeStrong, RoundedCornerShape(24.dp)).padding(20.dp)
            ) {
                Column {
                    Text("Как вас называть?", style = PulseType.h2, color = colors.text)
                    Spacer(Modifier.height(4.dp))
                    Text("Имя появится на главной и в профиле. Оно сохранится на устройстве.", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                    Spacer(Modifier.height(14.dp))
                    Box(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(colors.surfaceHigh).border(1.dp, colors.strokeStrong, RoundedCornerShape(14.dp)).padding(horizontal = 14.dp, vertical = 12.dp)
                    ) {
                        BasicTextField(
                            value = nameDraft,
                            onValueChange = { if (it.length <= 40) nameDraft = it.replace("\n", "") },
                            singleLine = true,
                            textStyle = PulseType.body.copy(color = colors.text, fontSize = 16.sp),
                            cursorBrush = SolidColor(colors.accent),
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                            keyboardActions = KeyboardActions(onDone = {
                                controller.setDisplayName(nameDraft)
                                renameOpen = false
                            }),
                            modifier = Modifier.fillMaxWidth(),
                            decorationBox = { inner ->
                                Box {
                                    if (nameDraft.isEmpty()) Text("Ваше имя", style = PulseType.body.copy(fontSize = 16.sp), color = colors.muted)
                                    inner()
                                }
                            },
                        )
                    }
                    Spacer(Modifier.height(16.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            Modifier.weight(1f).clip(RoundedCornerShape(14.dp)).background(colors.surfaceHigh).clickable { renameOpen = false }.padding(vertical = 12.dp),
                            horizontalArrangement = Arrangement.Center,
                        ) { Text("Отмена", style = PulseType.button, color = colors.text) }
                        Row(
                            Modifier.weight(1f).clip(RoundedCornerShape(14.dp)).background(colors.accent).clickable {
                                controller.setDisplayName(nameDraft)
                                renameOpen = false
                            }.padding(vertical = 12.dp),
                            horizontalArrangement = Arrangement.Center,
                        ) { Text("Сохранить", style = PulseType.button, color = colors.accentInk) }
                    }
                }
            }
        }
    }

    if (logoutOpen) {
        Dialog(onDismissRequest = { logoutOpen = false }) {
            Box(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(colors.surfaceTop).border(1.dp, colors.strokeStrong, RoundedCornerShape(24.dp)).padding(20.dp)
            ) {
                Column {
                    Text("Выйти из VK?", style = PulseType.h2, color = colors.text)
                    Spacer(Modifier.height(6.dp))
                    Text("Сессия VK на этом устройстве будет удалена. Музыка останется в VK, а библиотека в Pulse скроется до нового входа.", style = PulseType.body, color = colors.textDim)
                    Spacer(Modifier.height(16.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            Modifier.weight(1f).clip(RoundedCornerShape(14.dp)).background(colors.surfaceHigh).clickable { logoutOpen = false }.padding(vertical = 12.dp),
                            horizontalArrangement = Arrangement.Center,
                        ) { Text("Остаться", style = PulseType.button, color = colors.text) }
                        Row(
                            Modifier.weight(1f).clip(RoundedCornerShape(14.dp)).background(colors.danger).clickable {
                                logoutOpen = false
                                controller.logout()
                            }.padding(vertical = 12.dp),
                            horizontalArrangement = Arrangement.Center,
                        ) { Text("Выйти", style = PulseType.button, color = Color(0xFF1B0A0A)) }
                    }
                }
            }
        }
    }
}

@Suppress("unused")
private val keepTextAlign = TextAlign.Start
