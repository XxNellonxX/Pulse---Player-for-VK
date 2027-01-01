package ru.vkplayer.desktop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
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
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ru.vkplayer.desktop.app.AppController

@Composable
fun MiniPlayer(controller: AppController, onOpen: () -> Unit) {
    val colors = Pulse.colors
    val track by controller.player.current.collectAsState()
    val playing by controller.player.playing.collectAsState()
    val buffering by controller.player.buffering.collectAsState()
    val position by controller.player.position.collectAsState()
    val duration by controller.player.duration.collectAsState()
    val t = track ?: return
    val progress = if (duration > 0) (position / duration).toFloat().coerceIn(0f, 1f) else 0f
    Column(
        Modifier
            .fillMaxWidth()
            .background(Brush.verticalGradient(listOf(colors.surfaceTop, colors.surfaceHigh)))
            .clickable(onClick = onOpen)
    ) {
        Box(Modifier.fillMaxWidth().height(2.dp).background(colors.stroke)) {
            Box(Modifier.fillMaxWidth(progress).height(2.dp).background(colors.accent))
        }
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Cover(t.artwork, 44.dp, radius = 12.dp, icon = PulseIcons.Wave)
            Spacer(Modifier.width(11.dp))
            Column(Modifier.weight(1f)) {
                Text(t.title, style = PulseType.title, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(1.dp))
                Text(
                    t.artist.ifBlank { "VK Музыка" },
                    style = PulseType.caption.copy(fontWeight = FontWeight.Normal, fontSize = 12.5.sp),
                    color = colors.textDim,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.width(8.dp))
            Box(
                Modifier.size(42.dp).pulseGlow(CircleShape, 0.34f, 16.dp).clip(CircleShape).background(colors.accent)
                    .semantics {
                        contentDescription = when {
                            buffering -> "Загрузка"
                            playing -> "Пауза"
                            else -> "Играть"
                        }
                    }
                    .clickable { controller.player.toggle() },
                contentAlignment = Alignment.Center,
            ) {
                if (buffering) {
                    CircularProgressIndicator(color = colors.accentInk, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                } else {
                    Icon(if (playing) PulseIcons.Pause else PulseIcons.Play, contentDescription = null, tint = colors.accentInk, modifier = Modifier.size(24.dp))
                }
            }
            Spacer(Modifier.width(4.dp))
            Box(
                Modifier.size(42.dp).clip(CircleShape)
                    .semantics { contentDescription = "Следующий трек" }
                    .clickable { controller.player.next() },
                contentAlignment = Alignment.Center,
            ) {
                Icon(PulseIcons.Next, contentDescription = null, tint = colors.text, modifier = Modifier.size(26.dp))
            }
        }
    }
}

private data class PulseTab(val label: String, val icon: ImageVector)

private val pulseTabs = listOf(
    PulseTab("Главная", PulseIcons.Home),
    PulseTab("Поиск", PulseIcons.Search),
    PulseTab("Микс", PulseIcons.Mix),
    PulseTab("Вайб", PulseIcons.Vibe),
    PulseTab("Музыка", PulseIcons.Library),
    PulseTab("Профиль", PulseIcons.Person),
)

@Composable
fun PulseBottomBar(selected: Int, onSelect: (Int) -> Unit) {
    val colors = Pulse.colors
    Column(Modifier.fillMaxWidth().background(colors.bg)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.stroke))
        Row(
            Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .height(PulseDims.navHeight)
                .padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            pulseTabs.forEachIndexed { index, tab ->
                val sel = index == selected
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .selectable(selected = sel, role = Role.Tab, interactionSource = remember { MutableInteractionSource() }, indication = null) { onSelect(index) },
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    Box(
                        Modifier
                            .then(if (sel) Modifier.pulseGlow(RoundedCornerShape(14.dp), 0.38f, 14.dp) else Modifier)
                            .clip(RoundedCornerShape(14.dp))
                            .background(if (sel) colors.accent.copy(alpha = 0.16f) else Color.Transparent)
                            .padding(horizontal = 13.dp, vertical = 5.dp),
                    ) {
                        Icon(tab.icon, contentDescription = null, tint = if (sel) colors.accent else colors.muted, modifier = Modifier.size(22.dp))
                    }
                    Spacer(Modifier.height(3.dp))
                    Text(
                        text = tab.label,
                        style = TextStyle(fontSize = 10.sp, fontWeight = if (sel) FontWeight.Bold else FontWeight.Medium, letterSpacing = 0.1.sp),
                        color = if (sel) colors.accent else colors.muted,
                        maxLines = 1,
                    )
                }
            }
        }
    }
}
