package ru.vkplayer.desktop.ui

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ru.vkplayer.desktop.data.NativeSettings
import kotlin.math.pow

@Immutable
data class PulsePalette(
    val id: String,
    val name: String,
    val description: String,
    val accent: Long,
    val bg: Long,
    val panel: Long,
    val panel2: Long,
    val panel3: Long,
    val line: Long,
    val text: Long,
    val muted: Long,
    val subtle: Long,
    val light: Boolean = false,
    val contrast: Boolean = false,
)

/** The same seventeen palettes as the desktop client. */
val PulsePalettes: List<PulsePalette> = listOf(
    PulsePalette("graphite", "Графит", "Спокойный тёмный", 0xFFBDFF62, 0xFF0C0E10, 0xFF15181B, 0xFF1D2226, 0xFF283037, 0xFF343E45, 0xFFF2F5F6, 0xFFA5AFB7, 0xFF929DA5),
    PulsePalette("porcelain", "Фарфор", "Воздух и мягкий свет", 0xFF366839, 0xFFF4F5F1, 0xFFFFFFFF, 0xFFEDF0E9, 0xFFE2E8DD, 0xFFCBD3C6, 0xFF20271F, 0xFF566050, 0xFF65705E, light = true),
    PulsePalette("contrast", "Контраст", "Чёткие границы", 0xFFFFFF70, 0xFF000000, 0xFF000000, 0xFF111111, 0xFF242424, 0xFFC8C8C8, 0xFFFFFFFF, 0xFFEEEEEE, 0xFFCCCCCC, contrast = true),
    PulsePalette("retro", "Кассета", "Тёплый аналоговый вечер", 0xFFF3BD74, 0xFF211B1A, 0xFF2B2321, 0xFF382B25, 0xFF49372C, 0xFF685044, 0xFFFFF1DD, 0xFFCEB59E, 0xFFBAA48F),
    PulsePalette("cyberpunk", "Киберпанк", "Жёлтый сигнал на асфальте", 0xFFF4F656, 0xFF11121B, 0xFF191B29, 0xFF23273C, 0xFF31384D, 0xFF424D66, 0xFFF4F4FD, 0xFFABB6D5, 0xFF95A4C4),
    PulsePalette("neon", "Неон", "Лазерный розовый и мята", 0xFFFF88D6, 0xFF130C1A, 0xFF1F1429, 0xFF2D1C3C, 0xFF40294D, 0xFF58376B, 0xFFFFF1FB, 0xFFC9ACD3, 0xFFB99AC4),
    PulsePalette("aurora", "Аврора", "Холодный свет севера", 0xFF8DE8DA, 0xFF0B181C, 0xFF10262B, 0xFF17343B, 0xFF22454E, 0xFF315C63, 0xFFEAFCF9, 0xFFA0C5C6, 0xFF90B6B9),
    PulsePalette("deepsea", "Батискаф", "Глубокий синий океан", 0xFF8BBDFF, 0xFF09121F, 0xFF101F32, 0xFF172B43, 0xFF213B55, 0xFF35516C, 0xFFEDF5FF, 0xFFA6BDD4, 0xFF90A9C2),
    PulsePalette("forest", "Хвойный", "Тихая зелень и туман", 0xFFB3D6A2, 0xFF111A15, 0xFF1A271E, 0xFF26352A, 0xFF33463A, 0xFF4B6050, 0xFFEDF4E9, 0xFFAFC0AB, 0xFF9AAF97),
    PulsePalette("desert", "Дюна", "Песок, глина и охра", 0xFF995321, 0xFFF2E8D8, 0xFFFAF4E9, 0xFFEADCC8, 0xFFDDC8AD, 0xFFC7AE90, 0xFF392C20, 0xFF6C5842, 0xFF79644C, light = true),
    PulsePalette("blossom", "Сакура", "Розовое утро", 0xFF9A3E68, 0xFFF9EDF1, 0xFFFFF9FB, 0xFFF2DFE8, 0xFFEACBDC, 0xFFD7ADC2, 0xFF412635, 0xFF7A5267, 0xFF856075, light = true),
    PulsePalette("paper", "Бумага", "Чернила и архивный лист", 0xFF2C5F72, 0xFFEFEEE7, 0xFFF9F8F1, 0xFFE8E6DC, 0xFFDAD8CA, 0xFFBEBFB1, 0xFF282D2B, 0xFF575F59, 0xFF657066, light = true),
    PulsePalette("midnight", "Полночь", "Индиго после заката", 0xFFB9B4FF, 0xFF121323, 0xFF1C1E33, 0xFF282A45, 0xFF343855, 0xFF4D5271, 0xFFF0EFFF, 0xFFB5B5D2, 0xFFA1A3C0),
    PulsePalette("ember", "Уголь и медь", "Глубина с тёплым акцентом", 0xFFFFA27E, 0xFF1B1211, 0xFF291C1A, 0xFF382623, 0xFF4A3330, 0xFF654741, 0xFFFFF1EB, 0xFFD2AEA4, 0xFFBF9B91),
    PulsePalette("ultraviolet", "Ультрафиолет", "Космический фиолетовый", 0xFFD0A0FF, 0xFF170E26, 0xFF251638, 0xFF34224C, 0xFF483162, 0xFF64447E, 0xFFF9F0FF, 0xFFCBB0E3, 0xFFB79BD0),
    PulsePalette("y2k", "Y2K / 90-е", "Хром, лёд и цифровая ностальгия", 0xFF2455C6, 0xFFE4EAF3, 0xFFF8FBFF, 0xFFE7EEF9, 0xFFD5E0F2, 0xFFA8B8D0, 0xFF17253D, 0xFF4D5E78, 0xFF5B6C85, light = true),
    PulsePalette("glass", "Стекло", "Полупрозрачные слои и мягкий свет", 0xFF9CDDFF, 0xFF101B2C, 0xFF192C42, 0xFF223B54, 0xFF2E4C65, 0xFF49647D, 0xFFF0F7FF, 0xFFBDCCDD, 0xFFA7BACE),
)

fun paletteById(id: String): PulsePalette = PulsePalettes.firstOrNull { it.id == id } ?: PulsePalettes[0]

fun settingsPalette(settings: NativeSettings, systemDark: Boolean = true): PulsePalette {
    if (settings.palette == "system") return paletteById(if (systemDark) "graphite" else "porcelain")
    return paletteById(settings.palette)
}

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
    val glowEnabled: Boolean = true,
)

private fun channel(value: Int): Double {
    val x = value / 255.0
    return if (x <= 0.04045) x / 12.92 else ((x + 0.055) / 1.055).pow(2.4)
}

private fun luminance(color: Color): Double =
    0.2126 * channel((color.red * 255f).toInt()) +
        0.7152 * channel((color.green * 255f).toInt()) +
        0.0722 * channel((color.blue * 255f).toInt())

fun accentInkFor(accent: Color): Color {
    val l = luminance(accent)
    return if ((l + 0.05) / 0.05 > 1.05 / (l + 0.05)) Color(0xFF11130F) else Color.White
}

fun pulseColors(palette: PulsePalette, accentArgb: Long?, glow: Boolean = true): PulseColors {
    val accent = Color(accentArgb ?: palette.accent)
    val light = palette.light
    return PulseColors(
        bg = Color(palette.bg),
        surface = Color(palette.panel),
        surfaceHigh = Color(palette.panel2),
        surfaceTop = Color(palette.panel3),
        stroke = Color(palette.line).copy(alpha = if (light) 0.55f else 0.50f),
        strokeStrong = Color(palette.line).copy(alpha = if (light) 0.82f else 0.78f),
        text = Color(palette.text),
        textDim = Color(palette.subtle),
        muted = Color(palette.muted),
        accent = accent,
        accentInk = accentInkFor(accent),
        danger = if (light) Color(0xFFA72B37) else Color(0xFFFFACA1),
        isLight = light,
        glowEnabled = glow && !palette.contrast,
    )
}

fun pulseColors(accentArgb: Long, light: Boolean = false): PulseColors {
    val base = if (light) paletteById("porcelain") else paletteById("graphite")
    return pulseColors(base, accentArgb)
}

val LocalPulseColors = staticCompositionLocalOf { pulseColors(paletteById("graphite"), null) }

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

/** Soft accent light behind interactive surfaces. Android 9+ draws the real
 * coloured shadow; older devices simply keep the crisp surface. */
@Composable
fun Modifier.pulseGlow(shape: Shape, alpha: Float = 0.32f, elevation: Dp = 18.dp): Modifier {
    val colors = Pulse.colors
    if (!colors.glowEnabled || Build.VERSION.SDK_INT < 28) return this
    val tint = colors.accent.copy(alpha = alpha.coerceIn(0f, 1f))
    return this.shadow(elevation, shape, clip = false, ambientColor = tint, spotColor = tint)
}

@Composable
fun PulseTheme(settings: NativeSettings, content: @Composable () -> Unit) {
    val systemDark = isSystemInDarkTheme()
    val palette = settingsPalette(settings, systemDark)
    val accent = if (settings.accentFollowsPalette || settings.accent == 0L) palette.accent else settings.accent
    val colors = pulseColors(palette, accent, settings.ambientEffects)
    val scheme = if (colors.isLight) lightColorScheme(
        primary = colors.accent, onPrimary = colors.accentInk, background = colors.bg, onBackground = colors.text,
        surface = colors.surface, onSurface = colors.text, surfaceVariant = colors.surfaceHigh,
        onSurfaceVariant = colors.textDim, outline = colors.strokeStrong, error = colors.danger,
    ) else darkColorScheme(
        primary = colors.accent, onPrimary = colors.accentInk, background = colors.bg, onBackground = colors.text,
        surface = colors.surface, onSurface = colors.text, surfaceVariant = colors.surfaceHigh,
        onSurfaceVariant = colors.textDim, outline = colors.strokeStrong, error = colors.danger,
    )
    val baseDensity = LocalDensity.current
    val scale = settings.textScale.coerceIn(0.85f, 1.30f)
    CompositionLocalProvider(
        LocalPulseColors provides colors,
        LocalDensity provides Density(baseDensity.density, baseDensity.fontScale * scale),
    ) {
        MaterialTheme(colorScheme = scheme, typography = MaterialTheme.typography, content = content)
    }
}

@Composable
fun PulseTheme(accentArgb: Long, light: Boolean = false, content: @Composable () -> Unit) {
    val palette = paletteById(if (light) "porcelain" else "graphite")
    val colors = pulseColors(palette, accentArgb)
    val scheme = if (light) lightColorScheme(
        primary = colors.accent, onPrimary = colors.accentInk, background = colors.bg, onBackground = colors.text,
        surface = colors.surface, onSurface = colors.text, surfaceVariant = colors.surfaceHigh,
        onSurfaceVariant = colors.textDim, outline = colors.strokeStrong, error = colors.danger,
    ) else darkColorScheme(
        primary = colors.accent, onPrimary = colors.accentInk, background = colors.bg, onBackground = colors.text,
        surface = colors.surface, onSurface = colors.text, surfaceVariant = colors.surfaceHigh,
        onSurfaceVariant = colors.textDim, outline = colors.strokeStrong, error = colors.danger,
    )
    CompositionLocalProvider(LocalPulseColors provides colors) {
        MaterialTheme(colorScheme = scheme, typography = MaterialTheme.typography, content = content)
    }
}

