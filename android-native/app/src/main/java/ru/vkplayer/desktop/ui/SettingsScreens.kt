package ru.vkplayer.desktop.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.drag
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ru.vkplayer.desktop.BuildConfig
import ru.vkplayer.desktop.app.AppController
import ru.vkplayer.desktop.data.NativeSettings

private val customAccentSwatches = listOf(
    "Лаймовый" to 0xFFB6F36A, "Жёлтый" to 0xFFF2E14C, "Голубой" to 0xFF7AD7FF, "Мятный" to 0xFF6EE7B7,
    "Сиреневый" to 0xFFC792EA, "Оранжевый" to 0xFFFF8A65, "Розовый" to 0xFFFF6FA8, "Белый" to 0xFFF3F6F2,
)

private val eqFrequencies = listOf("31", "62", "125", "250", "500", "1K", "2K", "4K", "8K", "16K")
private data class EqPreset(val id: String, val name: String, val bands: List<Float>)
private val eqPresets = listOf(
    EqPreset("flat", "Ровный", List(10) { 0f }),
    EqPreset("rap", "Рэп", listOf(4f, 4f, 2f, -1f, -2f, 1f, 3f, 3f, 2f, 1f)),
    EqPreset("hip-hop", "Хип-хоп", listOf(5f, 5f, 3f, 0f, -2f, 0f, 2f, 3f, 3f, 2f)),
    EqPreset("pop", "Поп", listOf(-1f, 1f, 2f, 2f, 1f, 2f, 3f, 2f, 1f, 0f)),
    EqPreset("rock", "Рок", listOf(3f, 2f, 1f, -1f, -2f, 1f, 3f, 4f, 2f, 1f)),
    EqPreset("electronic", "Электроника", listOf(5f, 4f, 2f, 0f, -1f, 1f, 2f, 3f, 4f, 4f)),
    EqPreset("jazz", "Джаз", listOf(2f, 1f, 0f, 1f, 2f, 2f, 1f, 2f, 3f, 3f)),
    EqPreset("classical", "Классика", listOf(3f, 2f, 1f, 0f, 0f, 0f, 1f, 2f, 3f, 4f)),
)

@Composable
fun SettingsPage(controller: AppController, page: String, onBack: () -> Unit) {
    when (page) {
        "appearance" -> AppearanceSettingsPage(controller, onBack)
        "playback" -> PlaybackSettingsPage(controller, onBack)
        "equalizer" -> EqualizerSettingsPage(controller, onBack)
        "sources" -> SourcesSettingsPage(controller, onBack)
        "library" -> LibrarySettingsPage(controller, onBack)
        else -> SystemSettingsPage(controller, onBack)
    }
}

@Composable
private fun SettingsScaffold(title: String, subtitle: String, onBack: () -> Unit, content: @Composable () -> Unit) {
    val colors = Pulse.colors
    Column(Modifier.fillMaxSize().background(colors.bg).statusBarsPadding().navigationBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            CircleAction(PulseIcons.ArrowBack, onClick = onBack, size = 42.dp, iconSize = 20.dp, contentDescription = "Назад")
            Spacer(Modifier.width(12.dp))
            Column {
                Text(title, style = PulseType.h2, color = colors.text)
                Text(subtitle, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp, vertical = 4.dp)) {
            content()
            Spacer(Modifier.height(30.dp))
        }
    }
}

@Composable
private fun SettingCard(title: String? = null, content: @Composable () -> Unit) {
    val colors = Pulse.colors
    CardBox(Modifier.fillMaxWidth()) {
        Column {
            if (title != null) {
                Text(title.uppercase(), style = PulseType.label, color = colors.muted)
                Spacer(Modifier.height(10.dp))
            }
            content()
        }
    }
}

@Composable
private fun ToggleSetting(title: String, description: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    val colors = Pulse.colors
    Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title, style = PulseType.title, color = colors.text)
            Text(description, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
        }
        Spacer(Modifier.width(12.dp))
        PulseSwitch(checked = checked, contentDescription = title, onChange = onChange)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AppearanceSettingsPage(controller: AppController, onBack: () -> Unit) {
    val colors = Pulse.colors
    val settings by controller.settings.collectAsState()
    var scaleDraft by remember(settings.textScale) { mutableFloatStateOf(settings.textScale) }
    val choices = listOf("system" to "Как в системе") + PulsePalettes.map { it.id to it.name }
    SettingsScaffold("Оформление", "Темы, акцент, свечение и размер текста", onBack) {
        SettingCard("Палитра") {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                choices.chunked(2).forEach { pair ->
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        pair.forEach { (id, name) ->
                            val system = id == "system"
                            val palette = if (system) paletteById(if (settings.palette == "porcelain") "porcelain" else "graphite") else paletteById(id)
                            val selected = settings.palette == id
                            Column(
                                Modifier.weight(1f).clip(RoundedCornerShape(16.dp)).background(Color(palette.bg))
                                    .border(if (selected) 2.dp else 1.dp, if (selected) colors.accent else Color(palette.line), RoundedCornerShape(16.dp))
                                    .clickable {
                                        controller.updateSettings {
                                            if (system) it.copy(palette = "system", accentFollowsPalette = true, accent = 0L)
                                            else it.copy(palette = id, accentFollowsPalette = true, accent = palette.accent)
                                        }
                                    }.padding(10.dp),
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Box(Modifier.size(22.dp).clip(CircleShape).background(Color(palette.panel2)).border(1.dp, Color(palette.line), CircleShape))
                                    Spacer(Modifier.width(5.dp))
                                    Box(Modifier.size(16.dp).clip(CircleShape).background(Color(palette.accent)))
                                    Spacer(Modifier.weight(1f))
                                    if (selected) Icon(PulseIcons.Check, contentDescription = "Выбрано", tint = colors.accent, modifier = Modifier.size(17.dp))
                                }
                                Spacer(Modifier.height(9.dp))
                                Text(if (system) "Как в системе" else palette.name, style = PulseType.caption.copy(fontWeight = FontWeight.Bold, fontSize = 12.5.sp), color = Color(palette.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(if (system) "Авто днём и ночью" else palette.description, style = PulseType.caption.copy(fontWeight = FontWeight.Normal, fontSize = 10.sp), color = Color(palette.subtle), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                        if (pair.size == 1) Spacer(Modifier.weight(1f))
                    }
                }
            }
        }
        Spacer(Modifier.height(12.dp))
        SettingCard("Акцентный цвет") {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                PulseChip("Авто", selected = settings.accentFollowsPalette, onClick = {
                    controller.updateSettings { it.copy(accentFollowsPalette = true, accent = paletteById(if (it.palette == "system") "graphite" else it.palette).accent) }
                }, icon = PulseIcons.Sparkle)
                customAccentSwatches.forEach { (name, argb) ->
                    val selected = !settings.accentFollowsPalette && settings.accent == argb
                    Box(
                        Modifier.size(34.dp).pulseGlow(CircleShape, if (selected) 0.35f else 0f, 10.dp).clip(CircleShape)
                            .border(2.dp, if (selected) colors.text else Color.Transparent, CircleShape).padding(4.dp)
                            .clip(CircleShape).background(Color(argb))
                            .semantics { contentDescription = "Акцент: " + name }
                            .clickable { controller.updateSettings { it.copy(accent = argb, accentFollowsPalette = false) } },
                    )
                }
            }
            Spacer(Modifier.height(12.dp))
            ToggleSetting("Свечение и живой фон", "Мягкий акцентный свет у кнопок, активных вкладок и карточек", settings.ambientEffects) { on ->
                controller.updateSettings { it.copy(ambientEffects = on) }
            }
        }
        Spacer(Modifier.height(12.dp))
        SettingCard("Текст и плотность") {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Размер текста", style = PulseType.title, color = colors.text, modifier = Modifier.weight(1f))
                Text(((scaleDraft * 100).toInt()).toString() + "%", style = PulseType.caption.copy(fontWeight = FontWeight.Bold), color = colors.accent)
            }
            Spacer(Modifier.height(4.dp))
            PulseSlider(
                value = ((scaleDraft - 0.85f) / 0.45f).coerceIn(0f, 1f),
                onValueChange = { scaleDraft = 0.85f + it * 0.45f },
                onValueChangeFinished = { controller.updateSettings { it.copy(textScale = scaleDraft) } },
                contentDescription = "Размер текста",
            )
            Row(Modifier.fillMaxWidth()) {
                Text("Компактнее", style = PulseType.caption, color = colors.muted)
                Spacer(Modifier.weight(1f))
                Text("Крупнее", style = PulseType.caption, color = colors.muted)
            }
            Spacer(Modifier.height(12.dp))
            Text("Плотность интерфейса", style = PulseType.title, color = colors.text)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PulseChip("Свободная", selected = settings.density != "compact", onClick = { controller.updateSettings { it.copy(density = "comfortable") } })
                PulseChip("Компактная", selected = settings.density == "compact", onClick = { controller.updateSettings { it.copy(density = "compact") } })
            }
        }
    }
}

@Composable
private fun PlaybackSettingsPage(controller: AppController, onBack: () -> Unit) {
    val colors = Pulse.colors
    val settings by controller.settings.collectAsState()
    val visualizer by controller.player.visualizer.collectAsState()
    val volume by controller.player.volume.collectAsState()
    var volumeDraft by remember(volume) { mutableFloatStateOf(volume) }
    SettingsScaffold("Воспроизведение", "Живой звук, автопереходы и громкость плеера", onBack) {
        SettingCard("Плеер") {
            ToggleSetting("Живой звук", "Аура обложки пульсирует в такт реальному спектру трека", visualizer) { on ->
                controller.player.setVisualizer(on)
                controller.updateSettings { it.copy(visualizerEnabled = on) }
            }
            Spacer(Modifier.height(8.dp))
            ToggleSetting("Автопереход", "Включать следующий трек очереди после окончания текущего", settings.autoplay) { on ->
                controller.updateSettings { it.copy(autoplay = on) }
            }
            Spacer(Modifier.height(8.dp))
            ToggleSetting("Пропускать недоступные", "Если VK не отдал трек, перейти к следующему доступному", settings.autoSkip) { on ->
                controller.updateSettings { it.copy(autoSkip = on) }
            }
            Spacer(Modifier.height(8.dp))
            ToggleSetting("Экран блокировки", "Плеер-уведомление и кнопки в шторке", settings.lockscreenControls) { on ->
                controller.updateSettings { it.copy(lockscreenControls = on) }
            }
        }
        Spacer(Modifier.height(12.dp))
        SettingCard("Громкость") {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Громкость плеера", style = PulseType.title, color = colors.text, modifier = Modifier.weight(1f))
                Text((volumeDraft * 100).toInt().toString() + "%", style = PulseType.caption.copy(fontWeight = FontWeight.Bold), color = colors.accent)
            }
            PulseSlider(
                value = volumeDraft,
                onValueChange = { volumeDraft = it },
                onValueChangeFinished = { controller.player.setVolume(volumeDraft) },
                contentDescription = "Громкость плеера",
            )
            Text("Уровень медиагромкости Android остаётся независимым.", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
        }
        Spacer(Modifier.height(12.dp))
        SettingCard("Эквалайзер") {
            val s by controller.settings.collectAsState()
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable { controller.openScreen("settings:equalizer") }.padding(vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(colors.accent.copy(alpha = 0.14f)), contentAlignment = Alignment.Center) {
                    Icon(PulseIcons.Tune, contentDescription = null, tint = colors.accent, modifier = Modifier.size(20.dp))
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text("10-полосный эквалайзер", style = PulseType.title, color = colors.text)
                    Text(if (s.equalizerEnabled) "Включён · " + presetName(s.equalizerPreset) else "Выключен · исходный баланс", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                }
                Icon(PulseIcons.ChevronRight, contentDescription = "Открыть", tint = colors.muted, modifier = Modifier.size(20.dp))
            }
        }
    }
}

private fun presetName(id: String): String = eqPresets.firstOrNull { it.id == id }?.name ?: "Свой"

@Composable
private fun EqualizerSettingsPage(controller: AppController, onBack: () -> Unit) {
    val colors = Pulse.colors
    val settings by controller.settings.collectAsState()
    var bandsDraft by remember(settings.equalizerBands) { mutableStateOf(settings.equalizerBands) }
    var preampDraft by remember(settings.equalizerPreamp) { mutableFloatStateOf(settings.equalizerPreamp) }
    SettingsScaffold("Эквалайзер", "Звук меняется прямо в аудиотракте VK", onBack) {
        SettingCard {
            ToggleSetting("Включить эквалайзер", "Если выключен, трек звучит как в оригинале", settings.equalizerEnabled) { on ->
                controller.updateSettings { it.copy(equalizerEnabled = on) }
            }
        }
        Spacer(Modifier.height(12.dp))
        SettingCard("Пресеты") {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                eqPresets.forEach { preset ->
                    PulseChip(preset.name, selected = settings.equalizerPreset == preset.id, onClick = {
                        bandsDraft = preset.bands
                        controller.updateSettings { it.copy(equalizerPreset = preset.id, equalizerBands = preset.bands, equalizerEnabled = true) }
                    })
                }
            }
        }
        Spacer(Modifier.height(12.dp))
        SettingCard("Полосы, дБ") {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                eqFrequencies.forEachIndexed { index, label ->
                    val value = bandsDraft.getOrElse(index) { 0f }
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(if (value > 0f) "+" + value.toInt() else value.toInt().toString(), style = PulseType.clock.copy(fontSize = 9.sp), color = if (value != 0f) colors.accent else colors.muted)
                        Spacer(Modifier.height(4.dp))
                        VerticalBandSlider(value = value, onChange = { next ->
                            val list = bandsDraft.toMutableList()
                            while (list.size < 10) list.add(0f)
                            list[index] = next
                            bandsDraft = list
                        }, onFinished = {
                            controller.updateSettings { it.copy(equalizerBands = bandsDraft, equalizerPreset = "custom", equalizerEnabled = true) }
                        }, contentDescription = "Полоса " + label + " герц")
                        Spacer(Modifier.height(4.dp))
                        Text(label, style = PulseType.clock.copy(fontSize = 9.sp, fontWeight = FontWeight.Bold), color = colors.muted)
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Предусиление", style = PulseType.title, color = colors.text, modifier = Modifier.weight(1f))
                Text(preampDraft.toInt().toString() + " дБ", style = PulseType.caption.copy(fontWeight = FontWeight.Bold), color = colors.accent)
            }
            PulseSlider(
                value = ((preampDraft + 12f) / 12f).coerceIn(0f, 1f),
                onValueChange = { f -> preampDraft = -12f + f * 12f },
                onValueChangeFinished = { controller.updateSettings { it.copy(equalizerPreamp = preampDraft) } },
                contentDescription = "Предусиление",
            )
            Text("Отрицательное предусиление уменьшает риск перегруза при подъёме низких частот.", style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
        }
    }
}

@Composable
private fun VerticalBandSlider(value: Float, onChange: (Float) -> Unit, onFinished: () -> Unit, contentDescription: String) {
    val colors = Pulse.colors
    val density = LocalDensity.current
    val currentOnChange by rememberUpdatedState(onChange)
    val currentOnFinished by rememberUpdatedState(onFinished)
    val widthPx = with(density) { 24.dp.toPx() }
    val heightPx = with(density) { 112.dp.toPx() }
    Canvas(
        Modifier.width(24.dp).height(112.dp).semantics {
            this.contentDescription = contentDescription
            val clamped = value.coerceIn(-12f, 12f)
            progressBarRangeInfo = ProgressBarRangeInfo(clamped, -12f..12f)
            stateDescription = if (clamped == 0f) "0 децибел" else (if (clamped > 0f) "плюс " else "минус ") + kotlin.math.abs(clamped).toInt() + " децибел"
            setProgress { target ->
                currentOnChange(target.coerceIn(-12f, 12f))
                currentOnFinished()
                true
            }
        }.pointerInput(Unit) {
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false)
                fun apply(y: Float) {
                    val f = 1f - (y / heightPx).coerceIn(0f, 1f)
                    currentOnChange(((f * 24f) - 12f).coerceIn(-12f, 12f))
                }
                apply(down.position.y)
                down.consume()
                drag(down.id) { change -> apply(change.position.y); change.consume() }
                currentOnFinished()
            }
        },
    ) {
        val cx = widthPx / 2f
        val top = 4.dp.toPx()
        val bottom = heightPx - 4.dp.toPx()
        val mid = (top + bottom) / 2f
        val th = 4.dp.toPx()
        drawRoundRect(color = colors.strokeStrong, topLeft = Offset(cx - th / 2f, top), size = Size(th, bottom - top), cornerRadius = CornerRadius(th / 2f, th / 2f))
        val f = ((value.coerceIn(-12f, 12f) + 12f) / 24f)
        val knobY = bottom - f * (bottom - top)
        val y0 = minOf(mid, knobY)
        val y1 = maxOf(mid, knobY)
        drawRoundRect(color = colors.accent.copy(alpha = 0.85f), topLeft = Offset(cx - th / 2f, y0), size = Size(th, y1 - y0), cornerRadius = CornerRadius(th / 2f, th / 2f))
        drawCircle(color = colors.accent, radius = 5.dp.toPx(), center = Offset(cx, knobY))
        drawCircle(color = colors.bg, radius = 2.dp.toPx(), center = Offset(cx, knobY))
    }
}

@Composable
private fun SourcesSettingsPage(controller: AppController, onBack: () -> Unit) {
    val colors = Pulse.colors
    val status by controller.vkStatus.collectAsState()
    val connected = status.phase == "ready" || status.accountId > 0
    SettingsScaffold("Источники", "VK — основа поиска и воспроизведения", onBack) {
        SourceInfo(
            title = "VK Музыка", subtitle = if (connected) "Подключён · " + status.userName.ifBlank { "аккаунт VK" } else "Войдите, чтобы слушать и добавлять треки",
            badge = if (connected) "ОСНОВНОЙ" else "ВОЙТИ", active = true,
            action = if (connected) "Обновить" else "Войти через VK",
            onClick = { if (connected) controller.refresh() else controller.login() },
        )
        Spacer(Modifier.height(10.dp))
        SourceInfo(
            title = "SoundCloud", subtitle = "Публичный поиск без входа. Найденный трек можно открыть и сопоставить с VK для прослушивания.",
            badge = "ПОИСК", action = "Открыть поиск SoundCloud", onClick = { controller.openScreen("search:soundcloud") },
        )
        Spacer(Modifier.height(10.dp))
        SourceInfo(
            title = "Яндекс Музыка", subtitle = "Поиск по каталогу Яндекс Музыки. Для прослушивания Pulse подберёт запись в VK.",
            badge = "ПОИСК", action = "Открыть поиск Яндекса", onClick = { controller.openScreen("search:yandex") },
        )
        Spacer(Modifier.height(12.dp))
        SettingCard("Как это работает") {
            Text(
                "Во вкладке «Поиск» основа — вся музыка VK. Кнопки областей переключают запрос на SoundCloud, Яндекс Музыку или вашу библиотеку. Результаты из внешних каталогов можно сразу сопоставить с VK и включить в очередь.",
                style = PulseType.body, color = colors.textDim,
            )
        }
    }
}

@Composable
private fun SourceInfo(title: String, subtitle: String, badge: String, action: String, onClick: () -> Unit, active: Boolean = false) {
    val colors = Pulse.colors
    SettingCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.size(42.dp).pulseGlow(RoundedCornerShape(13.dp), if (active) 0.28f else 0.12f, 12.dp).clip(RoundedCornerShape(13.dp))
                    .background(if (active) colors.accent.copy(alpha = 0.18f) else colors.surfaceHigh),
                contentAlignment = Alignment.Center,
            ) { Icon(if (active) PulseIcons.Wave else PulseIcons.Search, contentDescription = null, tint = if (active) colors.accent else colors.text, modifier = Modifier.size(21.dp)) }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(title, style = PulseType.title.copy(fontWeight = FontWeight.Bold), color = colors.text)
                    Spacer(Modifier.width(8.dp))
                    Box(Modifier.clip(RoundedCornerShape(50)).background(colors.accent.copy(alpha = 0.15f)).padding(horizontal = 7.dp, vertical = 2.dp)) {
                        Text(badge, style = PulseType.label.copy(fontSize = 8.sp, letterSpacing = 0.7.sp), color = colors.accent)
                    }
                }
                Spacer(Modifier.height(3.dp))
                Text(subtitle, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
            }
        }
        Spacer(Modifier.height(12.dp))
        PrimaryButton(action, icon = PulseIcons.Search, onClick = onClick, filled = active, modifier = Modifier.fillMaxWidth())
    }
}

@Composable
private fun LibrarySettingsPage(controller: AppController, onBack: () -> Unit) {
    val colors = Pulse.colors
    val tracks by controller.tracks.collectAsState()
    val playlists by controller.playlists.collectAsState()
    val settings by controller.settings.collectAsState()
    SettingsScaffold("Библиотека", "Состав музыки и плотность списков", onBack) {
        SettingCard("На устройстве") {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                MiniStat("Треки", tracks.size.toString(), Modifier.weight(1f))
                MiniStat("Плейлисты", playlists.size.toString(), Modifier.weight(1f))
                MiniStat("Замеры", controller.moods.collectAsState().value.size.toString(), Modifier.weight(1f))
            }
            Spacer(Modifier.height(12.dp))
            PrimaryButton("Обновить музыку VK", icon = PulseIcons.Refresh, onClick = { controller.refresh() }, filled = false, modifier = Modifier.fillMaxWidth())
        }
        Spacer(Modifier.height(12.dp))
        SettingCard("Плотность списков") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PulseChip("Свободная", selected = settings.density != "compact", onClick = { controller.updateSettings { it.copy(density = "comfortable") } })
                PulseChip("Компактная", selected = settings.density == "compact", onClick = { controller.updateSettings { it.copy(density = "compact") } })
            }
        }
    }
}

@Composable
private fun MiniStat(label: String, value: String, modifier: Modifier = Modifier) {
    val colors = Pulse.colors
    Column(modifier.clip(RoundedCornerShape(14.dp)).background(colors.surfaceHigh).padding(vertical = 12.dp, horizontal = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(value, style = PulseType.h2, color = colors.accent)
        Text(label, style = PulseType.caption, color = colors.textDim, maxLines = 1)
    }
}

@Composable
private fun SystemSettingsPage(controller: AppController, onBack: () -> Unit) {
    val colors = Pulse.colors
    val settings by controller.settings.collectAsState()
    SettingsScaffold("Система", "Движение, эффекты и информация о приложении", onBack) {
        SettingCard("Движение и эффекты") {
            ToggleSetting("Меньше движения", "Без пульсации ауры и лишних анимаций", settings.reducedMotion) { on ->
                controller.updateSettings { it.copy(reducedMotion = on) }
            }
            Spacer(Modifier.height(8.dp))
            ToggleSetting("Свечение элементов", "Акцентный свет у активных кнопок и вкладок", settings.ambientEffects) { on ->
                controller.updateSettings { it.copy(ambientEffects = on) }
            }
        }
        Spacer(Modifier.height(12.dp))
        SettingCard("О приложении") {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(48.dp).pulseGlow(RoundedCornerShape(15.dp), 0.28f, 14.dp).clip(RoundedCornerShape(15.dp)).background(colors.accent), contentAlignment = Alignment.Center) {
                    Icon(PulseIcons.Wave, contentDescription = null, tint = colors.accentInk, modifier = Modifier.size(25.dp))
                }
                Spacer(Modifier.width(12.dp))
                Column {
                    Text("Pulse for VK", style = PulseType.h2, color = colors.text)
                    Text("Версия " + BuildConfig.VERSION_NAME, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                }
            }
            Spacer(Modifier.height(12.dp))
            Text(
                "Музыкальный плеер для VK: библиотека, поиск, живые подборки, тексты песен и синхронная подсветка строк. История, имя, настройки и замеры звучания хранятся только на этом устройстве.",
                style = PulseType.body, color = colors.textDim,
            )
        }
    }
}

