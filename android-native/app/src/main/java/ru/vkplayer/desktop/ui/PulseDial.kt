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
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ru.vkplayer.desktop.vibe.DialValue
import ru.vkplayer.desktop.vibe.dialTitle
import java.util.Random
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

private data class DialRing(
    val key: String,
    val label: String,
    val hintMin: String,
    val hintMax: String,
    val color: Color,
    val radius: Float,
    val icon: ImageVector,
)

@Composable
fun PulseDial(value: DialValue, onCommit: (DialValue) -> Unit, modifier: Modifier = Modifier, compact: Boolean = false) {
    val colors = Pulse.colors
    val rings = listOf(
        DialRing("energy", "Энергия", "Спокойно", "Драйв", colors.accent, 0.415f, PulseIcons.Wave),
        DialRing("dark", "Мрак", "Светло", "Глубоко", Color(0xFFA39AFF), 0.315f, PulseIcons.Night),
        DialRing("novelty", "Новизна", "Знакомое", "Неизвестное", Color(0xFFFFAD90), 0.215f, PulseIcons.Sparkle),
    )
    var draft by remember(value) { mutableStateOf(value) }
    var active by remember { mutableIntStateOf(-1) }
    val dialSize = if (compact) 232.dp else 270.dp

    fun set(key: String, raw: Float) {
        val next = raw.coerceIn(0f, 1f)
        draft = when (key) {
            "energy" -> draft.copy(energy = next)
            "dark" -> draft.copy(dark = next)
            else -> draft.copy(novelty = next)
        }
    }
    fun commit(next: DialValue = draft) { onCommit(next.copy(energy = next.energy.coerceIn(0f, 1f), dark = next.dark.coerceIn(0f, 1f), novelty = next.novelty.coerceIn(0f, 1f))) }

    CardBox(modifier.fillMaxWidth(), padding = 18.dp) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("PULSE DIAL", style = PulseType.label.copy(letterSpacing = 1.8.sp), color = colors.accent)
                    Text(dialTitle(draft), style = PulseType.h2, color = colors.text)
                }
                Row(
                    Modifier.pulseGlow(RoundedCornerShape(50), 0.22f, 12.dp).clip(RoundedCornerShape(50)).background(colors.accent.copy(alpha = 0.13f))
                        .border(1.dp, colors.accent.copy(alpha = 0.25f), RoundedCornerShape(50)).clickable {
                            val rnd = Random(System.currentTimeMillis())
                            val next = DialValue(0.2f + rnd.nextFloat() * 0.75f, 0.12f + rnd.nextFloat() * 0.78f, 0.08f + rnd.nextFloat() * 0.86f)
                            draft = next
                            commit(next)
                        }.padding(horizontal = 11.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(PulseIcons.Sparkle, contentDescription = null, tint = colors.accent, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(5.dp))
                    Text("Удивить", style = PulseType.caption.copy(fontWeight = FontWeight.Bold), color = colors.text)
                }
            }
            Spacer(Modifier.height(8.dp))
            Box(Modifier.size(dialSize), contentAlignment = Alignment.Center) {
                Canvas(
                    Modifier.size(dialSize).semantics { contentDescription = "Пульс-диал: энергия " + (draft.energy * 100).toInt() + " процентов, мрак " + (draft.dark * 100).toInt() + ", новизна " + (draft.novelty * 100).toInt() }
                        .pointerInput(dialSize) {
                            awaitEachGesture {
                                val down = awaitFirstDown(requireUnconsumed = false)
                                val center = Offset(size.width / 2f, size.height / 2f)
                                val outer = size.width * 0.415f
                                fun pick(pos: Offset): Int {
                                    val dx = pos.x - center.x
                                    val dy = pos.y - center.y
                                    val dist = hypot(dx, dy)
                                    var best = -1
                                    var bestErr = outer * 0.125f
                                    for (i in rings.indices) {
                                        val err = abs(dist - outer * (rings[i].radius / 0.415f))
                                        if (err < bestErr) { bestErr = err; best = i }
                                    }
                                    return best
                                }
                                fun angle(pos: Offset): Float {
                                    val dx = pos.x - center.x
                                    val dy = pos.y - center.y
                                    val turns = (atan2(dy, dx) + Math.PI.toFloat() / 2f) / (Math.PI.toFloat() * 2f)
                                    return ((turns % 1f) + 1f) % 1f
                                }
                                val picked = pick(down.position)
                                if (picked >= 0) {
                                    active = picked
                                    set(rings[picked].key, angle(down.position))
                                    down.consume()
                                    drag(down.id) { change ->
                                        set(rings[picked].key, angle(change.position))
                                        change.consume()
                                    }
                                    active = -1
                                    commit()
                                }
                            }
                        },
                ) {
                    val c = Offset(size.width / 2f, size.height / 2f)
                    val outerR = size.width * 0.415f
                    // Soft ambient core.
                    drawCircle(
                        brush = Brush.radialGradient(listOf(colors.accent.copy(alpha = 0.18f), Color.Transparent), center = c, radius = size.width * 0.5f),
                        radius = size.width * 0.5f, center = c,
                    )
                    drawCircle(color = colors.strokeStrong, radius = size.width * 0.455f, center = c, style = Stroke(1.dp.toPx()))
                    drawCircle(color = colors.surfaceHigh, radius = size.width * 0.275f, center = c)
                    drawCircle(color = colors.stroke, radius = size.width * 0.275f, center = c, style = Stroke(1.dp.toPx()))
                    rings.forEachIndexed { index, ring ->
                        val r = outerR * (ring.radius / 0.415f)
                        val value01 = when (ring.key) { "energy" -> draft.energy; "dark" -> draft.dark; else -> draft.novelty }
                        val top = -90f
                        val sweep = 360f * value01
                        val isActive = active == index
                        drawArc(color = colors.strokeStrong.copy(alpha = 0.65f), startAngle = top, sweepAngle = 360f, useCenter = false, topLeft = Offset(c.x - r, c.y - r), size = Size(r * 2f, r * 2f), style = Stroke(if (isActive) 6.5.dp.toPx() else 5.dp.toPx(), cap = StrokeCap.Round))
                        if (sweep > 0.5f) {
                            drawArc(color = ring.color.copy(alpha = if (active >= 0 && !isActive) 0.25f else 0.18f), startAngle = top - 1f, sweepAngle = sweep + 2f, useCenter = false, topLeft = Offset(c.x - r, c.y - r), size = Size(r * 2f, r * 2f), style = Stroke(15.dp.toPx(), cap = StrokeCap.Round))
                            drawArc(color = ring.color.copy(alpha = if (active >= 0 && !isActive) 0.42f else 0.98f), startAngle = top, sweepAngle = sweep, useCenter = false, topLeft = Offset(c.x - r, c.y - r), size = Size(r * 2f, r * 2f), style = Stroke(if (isActive) 6.5.dp.toPx() else 5.dp.toPx(), cap = StrokeCap.Round))
                        }
                        for (tick in floatArrayOf(0.25f, 0.5f, 0.75f)) {
                            val a = Math.toRadians((tick * 360f - 90f).toDouble())
                            drawCircle(color = colors.text.copy(alpha = 0.28f), radius = 1.2.dp.toPx(), center = Offset(c.x + cos(a).toFloat() * r, c.y + sin(a).toFloat() * r))
                        }
                        val angleRad = Math.toRadians((value01 * 360f - 90f).toDouble())
                        val kp = Offset(c.x + cos(angleRad).toFloat() * r, c.y + sin(angleRad).toFloat() * r)
                        drawCircle(color = colors.surfaceTop, radius = (if (isActive) 9.5.dp else 8.dp).toPx(), center = kp)
                        drawCircle(color = ring.color, radius = (if (isActive) 9.5.dp else 8.dp).toPx(), center = kp, style = Stroke(2.3.dp.toPx()))
                        drawCircle(color = ring.color, radius = 2.6.dp.toPx(), center = kp)
                    }
                }
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("PULSE", style = PulseType.label.copy(fontSize = 9.sp, letterSpacing = 2.2.sp), color = colors.muted)
                    Text(if (active in rings.indices) rings[active].label else "Настроение", style = PulseType.caption.copy(fontSize = 10.sp, fontWeight = FontWeight.SemiBold), color = colors.textDim)
                    Text(if (active in rings.indices) ((if (rings[active].key == "energy") draft.energy else if (rings[active].key == "dark") draft.dark else draft.novelty) * 100).toInt().toString() + "%" else "Dial", style = PulseType.title.copy(fontSize = 17.sp, fontWeight = FontWeight.Black), color = colors.text)
                }
            }
            Spacer(Modifier.height(8.dp))
            rings.forEach { ring ->
                val v = when (ring.key) { "energy" -> draft.energy; "dark" -> draft.dark; else -> draft.novelty }
                Column(Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Icon(ring.icon, contentDescription = null, tint = ring.color, modifier = Modifier.size(15.dp))
                        Spacer(Modifier.width(7.dp))
                        Text(ring.label, style = PulseType.caption.copy(fontWeight = FontWeight.SemiBold, fontSize = 13.sp), color = colors.text, modifier = Modifier.weight(1f))
                        Text((v * 100).toInt().toString() + "%", style = PulseType.caption.copy(fontWeight = FontWeight.Bold), color = ring.color)
                    }
                    PulseSlider(
                        value = v,
                        onValueChange = { set(ring.key, it) },
                        onValueChangeFinished = { commit() },
                        height = 26.dp,
                        accent = ring.color,
                        contentDescription = ring.label,
                    )
                    Row(Modifier.fillMaxWidth()) {
                        Text(ring.hintMin, style = PulseType.clock.copy(fontSize = 9.sp), color = colors.muted)
                        Spacer(Modifier.weight(1f))
                        Text(ring.hintMax, style = PulseType.clock.copy(fontSize = 9.sp), color = colors.muted)
                    }
                }
            }
            Spacer(Modifier.height(4.dp))
            Text(
                "Крутите кольца пальцем или двигайте ползунки. Энергия и мрак учитывают реальные замеры звучания, а новизна добавляет находки из VK к вашей музыке.",
                style = PulseType.caption.copy(fontWeight = FontWeight.Normal, fontSize = 11.sp, lineHeight = 15.sp), color = colors.muted,
            )
        }
    }
}

