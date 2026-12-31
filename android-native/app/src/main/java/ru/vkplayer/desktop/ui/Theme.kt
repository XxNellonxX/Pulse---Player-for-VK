package ru.vkplayer.desktop.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Immutable
data class PulseColors(
    val bg: Color,
    val surface: Color,
    val surfaceHigh: Color,
    val surfaceTop: Color,
    val stroke: Color,
    val strokeStrong: Color,
    val text: Color,
    val textDim: Color,
    val muted: Color,
    val accent: Color,
    val accentInk: Color,
    val danger: Color,
    val isLight: Boolean = false,
)

fun pulseColors(accentArgb: Long, light: Boolean = false): PulseColors {
    val accent = Color(accentArgb)
    return if (!light) PulseColors(
        bg = Color(0xFF070908),
        surface = Color(0xFF101413),
        surfaceHigh = Color(0xFF161B19),
        surfaceTop = Color(0xFF1D2421),
        stroke = Color(0x14FFFFFF),
        strokeStrong = Color(0x26FFFFFF),
        text = Color(0xFFF3F6F2),
        textDim = Color(0xFFAEB8B2),
        muted = Color(0xFF7C8882),
        accent = accent,
        accentInk = Color(0xFF0A1105),
        danger = Color(0xFFFF6F6F),
    ) else PulseColors(
        bg = Color(0xFFF3F5F1),
        surface = Color(0xFFFFFFFF),
        surfaceHigh = Color(0xFFEDF1EB),
        surfaceTop = Color(0xFFE3E9E1),
        stroke = Color(0x14000000),
        strokeStrong = Color(0x26000000),
        text = Color(0xFF0B100D),
        textDim = Color(0xFF3D473F),
        muted = Color(0xFF6A766E),
        accent = accent,
        accentInk = Color(0xFF0A1105),
        danger = Color(0xFFD94848),
        isLight = true,
    )
}

val LocalPulseColors = staticCompositionLocalOf { pulseColors(0xFFB6F36A) }

object Pulse {
    val colors: PulseColors
        @Composable get() = LocalPulseColors.current
}

object PulseType {
    val display = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Black, fontSize = 32.sp, lineHeight = 35.sp, letterSpacing = (-0.6).sp)
    val h1 = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.ExtraBold, fontSize = 26.sp, lineHeight = 30.sp, letterSpacing = (-0.4).sp)
    val h2 = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Bold, fontSize = 19.sp, lineHeight = 23.sp, letterSpacing = (-0.2).sp)
    val title = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, lineHeight = 19.sp)
    val body = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Normal, fontSize = 14.sp, lineHeight = 19.sp)
    val caption = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Medium, fontSize = 12.sp, lineHeight = 15.sp)
    val label = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Bold, fontSize = 11.sp, lineHeight = 14.sp, letterSpacing = 1.1.sp)
    val button = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Bold, fontSize = 14.sp, lineHeight = 18.sp)
    val clock = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Medium, fontSize = 11.sp, lineHeight = 14.sp)
}

object PulseDims {
    val gutter = 18.dp
    val gap = 12.dp
    val radius = 22.dp
    val radiusSmall = 14.dp
    val navHeight = 62.dp
    val miniHeight = 66.dp
}

@Composable
fun PulseTheme(accentArgb: Long, light: Boolean = false, content: @Composable () -> Unit) {
    val colors = pulseColors(accentArgb, light)
    val scheme = darkColorScheme(
        primary = colors.accent,
        onPrimary = colors.accentInk,
        background = colors.bg,
        onBackground = colors.text,
        surface = colors.surface,
        onSurface = colors.text,
        surfaceVariant = colors.surfaceHigh,
        onSurfaceVariant = colors.textDim,
        outline = colors.strokeStrong,
        error = colors.danger,
    )
    CompositionLocalProvider(LocalPulseColors provides colors) {
        MaterialTheme(colorScheme = scheme, typography = MaterialTheme.typography, content = content)
    }
}

