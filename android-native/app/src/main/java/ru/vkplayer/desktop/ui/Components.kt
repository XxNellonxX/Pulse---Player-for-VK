package ru.vkplayer.desktop.ui

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.toggleable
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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ru.vkplayer.desktop.data.Track
import kotlin.math.abs

@Composable
fun Cover(
    url: String?,
    size: Dp,
    modifier: Modifier = Modifier,
    radius: Dp = 12.dp,
    icon: ImageVector = PulseIcons.Note,
) {
    val colors = Pulse.colors
    val art by rememberArtwork(url)
    Box(
        modifier = modifier
            .size(size)
            .clip(RoundedCornerShape(radius))
            .background(Brush.linearGradient(listOf(colors.surfaceTop, colors.surfaceHigh))),
        contentAlignment = Alignment.Center,
    ) {
        val bitmap: ImageBitmap? = art
        if (bitmap != null) {
            Image(bitmap = bitmap, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
        } else {
            Icon(icon, contentDescription = null, tint = colors.muted.copy(alpha = 0.7f), modifier = Modifier.size(size * 0.42f))
        }
    }
}

@Composable
fun PlayingBars(active: Boolean, color: Color, modifier: Modifier = Modifier) {
    val transition = rememberInfiniteTransition(label = "bars")
    val a1 by transition.animateFloat(initialValue = 0.35f, targetValue = 1f, animationSpec = infiniteRepeatable(tween(520), RepeatMode.Reverse), label = "b1")
    val a2 by transition.animateFloat(initialValue = 1f, targetValue = 0.3f, animationSpec = infiniteRepeatable(tween(430), RepeatMode.Reverse), label = "b2")
    val a3 by transition.animateFloat(initialValue = 0.5f, targetValue = 0.95f, animationSpec = infiniteRepeatable(tween(610), RepeatMode.Reverse), label = "b3")
    Canvas(modifier.size(width = 16.dp, height = 14.dp)) {
        val gap = size.width / 4f
        val w = gap * 0.62f
        val bars = if (active) floatArrayOf(a1, a2, a3) else floatArrayOf(0.4f, 0.4f, 0.4f)
        for (i in 0 until 3) {
            val h = size.height * bars[i]
            drawRoundRect(
                color = color,
                topLeft = Offset(gap * i + (gap - w) / 2f, size.height - h),
                size = Size(w, h),
                cornerRadius = CornerRadius(w / 2f, w / 2f),
            )
        }
    }
}

@Composable
fun FormatTime(seconds: Double): String {
    val total = seconds.toInt().coerceAtLeast(0)
    val m = total / 60
    val s = total % 60
    return m.toString() + ":" + (if (s < 10) "0" else "") + s.toString()
}

@Composable
fun TrackRow(
    track: Track,
    active: Boolean,
    playing: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    trailing: (@Composable () -> Unit)? = null,
    onMore: (() -> Unit)? = null,
    subtitleOverride: String? = null,
) {
    val colors = Pulse.colors
    Row(
        modifier = modifier
            .then(if (active) Modifier.pulseGlow(RoundedCornerShape(14.dp), 0.16f, 10.dp) else Modifier)
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(if (active) colors.accent.copy(alpha = 0.08f) else Color.Transparent)
            .then(if (active) Modifier.border(1.dp, colors.accent.copy(alpha = 0.22f), RoundedCornerShape(14.dp)) else Modifier)
            .clickable(onClick = onClick)
            .padding(horizontal = 6.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Cover(track.artwork, 46.dp, radius = 11.dp)
        Spacer(Modifier.width(11.dp))
        Column(Modifier.weight(1f)) {
            Text(
                text = track.title,
                style = PulseType.title,
                color = if (active) colors.accent else colors.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(2.dp))
            Text(
                text = subtitleOverride ?: track.artist.ifBlank { "Неизвестный артист" },
                style = PulseType.caption.copy(fontWeight = FontWeight.Normal, fontSize = 12.5.sp),
                color = if (active) colors.accent.copy(alpha = 0.8f) else colors.textDim,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Spacer(Modifier.width(8.dp))
        when {
            trailing != null || onMore != null -> Row(verticalAlignment = Alignment.CenterVertically) {
                if (trailing != null) trailing()
                if (onMore != null) {
                    if (trailing != null) Spacer(Modifier.width(2.dp))
                    CircleAction(PulseIcons.More, onClick = onMore, size = 34.dp, iconSize = 18.dp, contentDescription = "Действия с треком " + track.title)
                }
            }
            active -> PlayingBars(active = playing, color = colors.accent, modifier = Modifier.padding(horizontal = 4.dp))
            track.duration > 0 -> Text(FormatTime(track.duration.toDouble()), style = PulseType.clock, color = colors.muted)
            else -> Text("", style = PulseType.clock)
        }
    }
}

@Composable
fun SectionHeader(
    title: String,
    modifier: Modifier = Modifier,
    action: String? = null,
    onAction: (() -> Unit)? = null,
) {
    val colors = Pulse.colors
    Row(modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title.uppercase(), style = PulseType.label, color = colors.muted, modifier = Modifier.weight(1f))
        if (action != null && onAction != null) {
            Text(
                text = action,
                style = PulseType.caption.copy(fontWeight = FontWeight.Bold),
                color = colors.accent,
                modifier = Modifier.clip(RoundedCornerShape(10.dp)).clickable(onClick = onAction).padding(horizontal = 8.dp, vertical = 4.dp),
            )
        }
    }
}

@Composable
fun PulseChip(
    text: String,
    selected: Boolean = false,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
) {
    val colors = Pulse.colors
    Row(
        modifier = modifier
            .then(if (selected) Modifier.pulseGlow(RoundedCornerShape(50), 0.38f, 16.dp) else Modifier)
            .clip(RoundedCornerShape(50))
            .background(if (selected) colors.accent else colors.surfaceHigh)
            .border(1.dp, if (selected) Color.Transparent else colors.strokeStrong, RoundedCornerShape(50))
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, tint = if (selected) colors.accentInk else colors.text, modifier = Modifier.size(15.dp))
            Spacer(Modifier.width(6.dp))
        }
        Text(text, style = PulseType.caption.copy(fontWeight = FontWeight.SemiBold), color = if (selected) colors.accentInk else colors.text, maxLines = 1)
    }
}

@Composable
fun CircleAction(
    icon: ImageVector,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    size: Dp = 44.dp,
    filled: Boolean = false,
    tint: Color? = null,
    iconSize: Dp = size * 0.5f,
    contentDescription: String? = null,
    containerColor: Color? = null,
    borderColor: Color? = null,
) {
    val colors = Pulse.colors
    Box(
        modifier = modifier
            .then(if (filled) Modifier.pulseGlow(CircleShape, 0.38f, 18.dp) else Modifier)
            .size(size)
            .clip(CircleShape)
            .background(containerColor ?: if (filled) colors.accent else colors.surfaceHigh)
            .border(1.dp, borderColor ?: if (filled) Color.Transparent else colors.strokeStrong, CircleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = contentDescription, tint = tint ?: if (filled) colors.accentInk else colors.text, modifier = Modifier.size(iconSize))
    }
}

@Composable
fun PulseSlider(
    value: Float,
    onValueChange: (Float) -> Unit,
    modifier: Modifier = Modifier,
    onValueChangeFinished: (Float) -> Unit = {},
    height: Dp = 32.dp,
    accent: Color = Pulse.colors.accent,
    contentDescription: String? = null,
) {
    val colors = Pulse.colors
    val currentOnChange by rememberUpdatedState(onValueChange)
    val currentOnFinished by rememberUpdatedState(onValueChangeFinished)
    val last = remember { mutableFloatStateOf(0f) }
    val density = LocalDensity.current
    val thumbPx = with(density) { 6.5.dp.toPx() }
    Canvas(
        modifier = modifier
            .fillMaxWidth()
            .height(height)
            .semantics {
                if (contentDescription != null) this.contentDescription = contentDescription
                progressBarRangeInfo = ProgressBarRangeInfo(value.coerceIn(0f, 1f), 0f..1f)
                stateDescription = ((value.coerceIn(0f, 1f)) * 100).toInt().toString() + "%"
                setProgress { target ->
                    val next = target.coerceIn(0f, 1f)
                    last.floatValue = next
                    currentOnChange(next)
                    currentOnFinished(next)
                    true
                }
            }
            .pointerInput(Unit) {
              awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false)
                val widthF = size.width.toFloat().coerceAtLeast(1f)
                fun apply(x: Float) {
                    val f = (x / widthF).coerceIn(0f, 1f)
                    last.floatValue = f
                    currentOnChange(f)
                }
                // Wait for a clearly horizontal movement before claiming the
                // gesture. A vertical swipe belongs to the parent scroll and
                // must never move a slider by accident.
                val touchSlop = viewConfiguration.touchSlop
                var decided = false
                var horizontal = false
                var pointerUp = false
                while (true) {
                    val event = awaitPointerEvent()
                    val change = event.changes.firstOrNull { it.id == down.id } ?: break
                    if (!change.pressed) { pointerUp = true; break }
                    if (!decided) {
                        val dx = abs(change.position.x - down.position.x)
                        val dy = abs(change.position.y - down.position.y)
                        if (dx > touchSlop && dx > dy) {
                            decided = true; horizontal = true
                            change.consume()
                            apply(change.position.x)
                        } else if (dy > touchSlop) {
                            decided = true; horizontal = false
                            break
                        }
                    } else if (horizontal) {
                        if (change.position != change.previousPosition) {
                            apply(change.position.x)
                            change.consume()
                        }
                    }
                }
                if (pointerUp && !decided) {
                    apply(down.position.x)
                    currentOnFinished(last.floatValue)
                } else if (horizontal) {
                    currentOnFinished(last.floatValue)
                }
              }
            }
    ) {
        val f = value.coerceIn(0f, 1f)
        val cy = size.height / 2f
        val th = 4.dp.toPx()
        val corner = CornerRadius(th / 2f, th / 2f)
        drawRoundRect(color = colors.strokeStrong, topLeft = Offset(0f, cy - th / 2f), size = Size(size.width, th), cornerRadius = corner)
        if (f > 0f) drawRoundRect(color = accent, topLeft = Offset(0f, cy - th / 2f), size = Size(size.width * f, th), cornerRadius = corner)
        val cx = (size.width * f).coerceIn(thumbPx, (size.width - thumbPx).coerceAtLeast(thumbPx))
        drawCircle(color = accent, radius = thumbPx, center = Offset(cx, cy))
        drawCircle(color = colors.bg, radius = thumbPx * 0.38f, center = Offset(cx, cy))
    }
}

@Composable
fun PulseSwitch(checked: Boolean, contentDescription: String, onChange: (Boolean) -> Unit) {
    val colors = Pulse.colors
    val offset by animateDpAsState(if (checked) 20.dp else 2.dp, label = "switch")
    Box(
        modifier = Modifier
            .then(if (checked) Modifier.pulseGlow(RoundedCornerShape(50), 0.26f, 12.dp) else Modifier)
            .size(width = 48.dp, height = 28.dp)
            .clip(RoundedCornerShape(50))
            .background(if (checked) colors.accent else colors.strokeStrong)
            .toggleable(value = checked, role = Role.Switch, onValueChange = onChange)
            .semantics { this.contentDescription = contentDescription }
            .padding(2.dp),
    ) {
        Box(
            modifier = Modifier
                .padding(start = offset)
                .size(24.dp)
                .clip(CircleShape)
                .background(if (checked) colors.accentInk else colors.text),
        )
    }
}

@Composable
fun CardBox(
    modifier: Modifier = Modifier,
    padding: Dp = 16.dp,
    content: @Composable () -> Unit,
) {
    val colors = Pulse.colors
    Box(
        modifier = modifier
            .pulseGlow(RoundedCornerShape(PulseDims.radius), 0.10f, 14.dp)
            .clip(RoundedCornerShape(PulseDims.radius))
            .background(colors.surface)
            .border(1.dp, colors.stroke, RoundedCornerShape(PulseDims.radius))
            .padding(padding),
    ) { content() }
}

@Composable
fun PulseSnackbar(message: String?, modifier: Modifier = Modifier) {
    if (message == null) return
    val colors = Pulse.colors
    Box(
        modifier = modifier
            .padding(horizontal = 20.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(colors.surfaceTop)
            .border(1.dp, colors.strokeStrong, RoundedCornerShape(16.dp))
            .padding(horizontal = 16.dp, vertical = 12.dp),
    ) {
        Text(message, style = PulseType.body.copy(fontWeight = FontWeight.Medium), color = colors.text, maxLines = 3, overflow = TextOverflow.Ellipsis)
    }
}
