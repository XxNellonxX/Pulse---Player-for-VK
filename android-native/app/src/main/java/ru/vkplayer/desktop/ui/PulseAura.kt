package ru.vkplayer.desktop.ui

import android.graphics.Bitmap
import android.graphics.RadialGradient
import android.graphics.Shader
import android.provider.Settings
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Fill
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import ru.vkplayer.desktop.player.PlayerController
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Pulse aura — живой звук вокруг иконки трека.
 *
 * Перенос настольной реализации (src/PulseAura.tsx) один в один по характеру
 * движения: обложку обнимает жидкий свет из её собственной палитры — контур
 * повторяет силуэт скруглённого квадрата, поверх плывут ленты северного
 * сияния с кометами-головами, на каждом измеренном бите свет наливается,
 * уходит волной-рябью и сбрасывает искры. Громкость низа раздувает нижнюю
 * кромку, верхи мерцают сверху. В тишине и на паузе цикл паркуется на
 * спокойной картинке и не расходует кадры.
 */

/** Во сколько раз канва ауры больше обложки (телефонный бюджет настольной версии: 140% обёртки при 84% обложке). */
const val AURA_SPAN = 1.667f

private const val TAU = 6.2831855f
private const val PI_F = 3.1415927f
private const val POINTS = 52
private const val BANDS = 24
private const val SILK_STEPS = 14
private const val MOTES = 7
private const val EMBERS = 12
private const val RIPPLES = 4
private const val FRAME_BUDGET_MS = 33.0

private class Rgb(val r: Float, val g: Float, val b: Float) {
    fun same(other: Rgb): Boolean = r == other.r && g == other.g && b == other.b
}

private val WHITE = Rgb(255f, 255f, 255f)
private val FALLBACK_A = Rgb(185f, 166f, 247f)
private val FALLBACK_B = Rgb(133f, 220f, 212f)

private fun mix(from: Rgb, to: Rgb, amount: Float): Rgb = Rgb(
    from.r + (to.r - from.r) * amount,
    from.g + (to.g - from.g) * amount,
    from.b + (to.b - from.b) * amount,
)

/** Уводит цвет обложки от серого, чтобы аддитивные слои держали его оттенок. */
private fun vivid(color: Rgb, amount: Float): Rgb {
    val mid = (color.r + color.g + color.b) / 3f
    return Rgb(
        (mid + (color.r - mid) * amount).coerceIn(0f, 255f),
        (mid + (color.g - mid) * amount).coerceIn(0f, 255f),
        (mid + (color.b - mid) * amount).coerceIn(0f, 255f),
    )
}

private fun Rgb.ink(alpha: Float): Color = Color(r / 255f, g / 255f, b / 255f, alpha.coerceIn(0f, 1f))

private fun Rgb.argb(alpha: Float): Int = android.graphics.Color.argb(
    (alpha.coerceIn(0f, 1f) * 255f).roundToInt().coerceIn(0, 255),
    r.roundToInt().coerceIn(0, 255),
    g.roundToInt().coerceIn(0, 255),
    b.roundToInt().coerceIn(0, 255),
)

private fun parseHex(hex: String, fallback: Rgb): Rgb {
    val text = hex.trim().removePrefix("#")
    return if (text.length == 6) {
        val value = text.toLongOrNull(16) ?: return fallback
        Rgb(((value shr 16) and 0xFF).toFloat(), ((value shr 8) and 0xFF).toFloat(), (value and 0xFF).toFloat())
    } else fallback
}

/**
 * Расстояние от центра до контура скруглённого квадрата (форма обложки) по
 * направлению (cos, sin). Аура повторяет реальный силуэт обложки.
 */
private fun contourRadius(cosine: Float, sine: Float, half: Float, corner: Float): Float {
    val ax = abs(cosine)
    val ay = abs(sine)
    if (ax < 1e-5f || ay < 1e-5f) return half
    val straight = max(0f, half - corner)
    if (half * ay <= straight * ax) return half / ax
    if (half * ax <= straight * ay) return half / ay
    val reach = straight * (ax + ay)
    val disc = reach * reach - 2f * straight * straight + corner * corner
    return reach + sqrt(if (disc > 0f) disc else 0f)
}

/** Сколько ореолу можно занять в данной точке силуэта: снизу шире, сверху чуть теснее. */
private fun roomAt(sine: Float): Float = .72f + .28f * (.5f + .5f * sine)

// ---- палитра обложки --------------------------------------------------------

/**
 * Два тона света: сначала пробуем снять их с настоящей обложки (как в
 * настольной версии), а без картинки берём ту же хеш-палитру, что рисует
 * сгенерированные обложки на ПК (src/TrackArtwork.tsx, artworkPalette).
 */
private object ArtworkPalette {
    private val fallbacks = arrayOf(
        Triple("#152b47", "#84d5de", "#e9b4ef"),
        Triple("#3c2037", "#ffb08f", "#e7d2a3"),
        Triple("#19382f", "#b5d77e", "#f5d494"),
        Triple("#352354", "#b9a6f7", "#85dcd4"),
        Triple("#233a51", "#f3a981", "#f6d99e"),
        Triple("#3d263e", "#e3a7d8", "#94c8f2"),
    )
    private val cache = HashMap<String, Array<Rgb>>()

    fun fallback(trackKey: String): Pair<Rgb, Rgb> {
        var hash = -2128831035 // 2166136261, FNV-1a как в artworkSeed
        for (ch in trackKey) hash = (hash xor ch.code) * 16777619
        val entry = fallbacks[((hash ushr 4) % fallbacks.size + fallbacks.size) % fallbacks.size]
        return parseHex(entry.second, FALLBACK_A) to parseHex(entry.third, FALLBACK_B)
    }

    fun tonesFor(key: String, bitmap: ImageBitmap): Pair<Rgb, Rgb>? {
        synchronized(cache) { cache[key]?.let { return it[0] to it[1] } }
        val tones = fromBitmap(bitmap) ?: return null
        synchronized(cache) { cache[key] = arrayOf(tones.first, tones.second) }
        return tones
    }

    /** Раскладывает 28×28 пикселей обложки по 12 оттенкам и берёт два весомых. */
    private fun fromBitmap(bitmap: ImageBitmap): Pair<Rgb, Rgb>? {
        return try {
            val source = bitmap.asAndroidBitmap()
            val side = 28
            val small = Bitmap.createScaledBitmap(source, side, side, false)
            val pixels = IntArray(side * side)
            small.getPixels(pixels, 0, side, 0, 0, side, side)
            if (small !== source) small.recycle()
            val weight = FloatArray(12)
            val sumR = FloatArray(12)
            val sumG = FloatArray(12)
            val sumB = FloatArray(12)
            for (px in pixels) {
                val r = ((px shr 16) and 0xFF).toFloat()
                val g = ((px shr 8) and 0xFF).toFloat()
                val b = (px and 0xFF).toFloat()
                val hi = max(r, max(g, b))
                val lo = min(r, min(g, b))
                val light = (hi + lo) / 510f
                val delta = hi - lo
                if (delta < 18f || light < .10f || light > .92f) continue
                val sat = delta / (if (hi + lo > 255f) 510f - hi - lo else hi + lo)
                val hue = when (hi) {
                    r -> ((g - b) / delta + (if (g < b) 6f else 0f)) * 60f
                    g -> ((b - r) / delta + 2f) * 60f
                    else -> ((r - g) / delta + 4f) * 60f
                }
                val bin = (hue / 30f).toInt().coerceIn(0, 11)
                val w = sat * (.3f + light) * (.35f + hi / 255f)
                weight[bin] += w
                sumR[bin] += r * w
                sumG[bin] += g * w
                sumB[bin] += b * w
            }
            var first = 0
            for (bin in 1 until 12) if (weight[bin] > weight[first]) first = bin
            if (weight[first] < 1f) return null
            var second = first
            for (bin in 0 until 12) {
                val gap = min(abs(bin - first), 12 - abs(bin - first))
                if (gap >= 2 && weight[bin] > weight[second] && weight[bin] > weight[first] * .18f) second = bin
            }
            fun pick(bin: Int) = Rgb(sumR[bin] / weight[bin], sumG[bin] / weight[bin], sumB[bin] / weight[bin])
            fun lift(color: Rgb) = mix(color, WHITE, .14f)
            val a = lift(pick(first))
            val b = if (second == first) lift(mix(pick(first), WHITE, .25f)) else lift(pick(second))
            a to b
        } catch (_: Throwable) {
            null
        }
    }
}

// ---- анализ ритма (порт src/shared/audioRhythm.ts) --------------------------

private class BeatTracker(private val channels: Int) {
    private val previous = FloatArray(max(8, channels))
    private val onsets = ArrayList<Double>()
    private var lastOnset = Double.NEGATIVE_INFINITY
    private var lastSampleAt = Double.NEGATIVE_INFINITY
    private var slowFlux = 0f
    private var fluxVariance = 0f
    private var period = 0f
    private var pulse = 0f

    /** Один измеренный кадр. Возвращает pulse > 0 только на настоящем ударе. */
    fun sample(now: Double, bands: FloatArray, live: Boolean): Float {
        val count = max(8, channels)
        if (!live) {
            previous.fill(0f)
            lastSampleAt = now
            pulse = 0f
            return 0f
        }
        if (now - lastSampleAt > 750) {
            if (now - lastSampleAt > 2500) {
                onsets.clear()
                period = 0f
                lastOnset = Double.NEGATIVE_INFINITY
            }
            previous.fill(0f)
        }
        lastSampleAt = now

        val lowEnd = max(1, Math.round(count * .3f))
        val midEnd = max(lowEnd + 1, Math.round(count * .72f))
        var low = 0f
        var lowWeight = 0f
        var mid = 0f
        var high = 0f
        var energy = 0f
        var flux = 0f
        var lowFlux = 0f
        for (index in 0 until count) {
            val value = (bands[index]).coerceIn(0f, 1f)
            val prev = previous[index]
            val weight = if (index < lowEnd) 1.35f - index / max(1, lowEnd).toFloat() * .42f else if (index < midEnd) 1f else .82f
            if (index < lowEnd) {
                low += value * weight
                lowWeight += weight
            } else if (index < midEnd) {
                mid += value
            } else {
                high += value
            }
            flux += max(0f, value - prev) * weight
            if (index < lowEnd) lowFlux += max(0f, value - prev) * weight
            energy += value * value
            previous[index] = value
        }
        low /= max(1e-6f, lowWeight)
        mid /= max(1, midEnd - lowEnd).toFloat()
        high /= max(1, count - midEnd).toFloat()
        flux = (flux / count * 2.3f).coerceIn(0f, 1f)
        lowFlux = (lowFlux / max(1e-6f, lowWeight) * 1.8f).coerceIn(0f, 1f)
        val level = (kotlin.math.sqrt(energy / count) * 2.15f).coerceIn(0f, 1f)
        val score = lowFlux * .86f + flux * .52f

        fluxVariance += ((flux - slowFlux) * (flux - slowFlux) - fluxVariance) * .035f
        val deviation = kotlin.math.sqrt(max(0f, fluxVariance))
        val threshold = max(.018f, slowFlux * 1.12f + deviation * .72f + .002f)
        val minimumGap = if (period > 0f) max(.16f, period * .55f) else .16f
        val candidate = low > .065f && lowFlux > .018f && score > threshold * 1.18f && now - lastOnset >= minimumGap * 1000.0
        slowFlux += (flux - slowFlux) * .055f

        pulse = 0f
        if (candidate) {
            val gapSeconds = (now - lastOnset) / 1000.0
            if (lastOnset > Double.NEGATIVE_INFINITY && gapSeconds >= .2 && gapSeconds <= 1.5) {
                var normalized = gapSeconds
                while (normalized < .32) normalized *= 2
                while (normalized > 1.08) normalized /= 2
                val recent = ArrayList<Double>(onsets)
                recent.add(now)
                val tail = recent.takeLast(7)
                val gaps = ArrayList<Double>()
                for (i in 1 until tail.size) {
                    var gap = (tail[i] - tail[i - 1]) / 1000.0
                    if (gap < .2 || gap > 1.7) continue
                    while (gap < .32) gap *= 2
                    while (gap > 1.08) gap /= 2
                    if (abs(gap - normalized) <= max(.07, normalized * .14)) gaps.add(gap)
                }
                if (gaps.size >= 2 || period == 0f) {
                    val measured = median(if (gaps.isNotEmpty()) gaps else arrayListOf(normalized))
                    period = if (period > 0f) period * .68f + measured.toFloat() * .32f else measured.toFloat()
                }
            }
            val capacity = max(.42f, min(1f, .5f + min(.5f, (score / threshold - 1f) * .26f)))
            pulse = capacity
            lastOnset = now
            onsets.add(now)
            val keep = ArrayList<Double>()
            for (time in onsets) if (now - time < 8000.0) keep.add(time)
            while (keep.size > 8) keep.removeAt(0)
            onsets.clear()
            onsets.addAll(keep)
        }
        return pulse
    }

    private fun median(values: List<Double>): Double {
        if (values.isEmpty()) return 0.0
        val sorted = values.sorted()
        val middle = sorted.size shr 1
        return if (sorted.size % 2 == 1) sorted[middle] else (sorted[middle - 1] + sorted[middle]) / 2.0
    }
}

private val cleanBands = FloatArray(48)

/** Повторная дискретизация измеренных полос с мягким сжатием тихих гармоник. */
private fun normalizeSpectrum(values: FloatArray, channels: Int, out: FloatArray) {
    val count = max(1, channels)
    if (values.isEmpty()) {
        out.fill(0f)
        return
    }
    val source = min(48, values.size)
    var audible = false
    for (index in 0 until source) {
        val raw = values[index]
        val value = if (raw.isFinite() && raw > 0f) min(1f, raw) else 0f
        cleanBands[index] = value
        if (value > .001f) audible = true
    }
    if (!audible) {
        out.fill(0f)
        return
    }
    for (index in 0 until count) {
        val position = if (count == 1) 0f else index / (count - 1).toFloat() * (source - 1)
        val from = floor(position).toInt()
        val to = min(source - 1, from + 1)
        val f = position - from
        val value = cleanBands[from] * (1f - f) + cleanBands[to] * f
        out[index] = value.toDouble().pow(.72).toFloat().coerceIn(0f, 1f)
    }
}

// ---- рендерер ауры ----------------------------------------------------------

private class AuraRenderer {
    /** Тик кадрового цикла: изменение перерисовывает Canvas. */
    var frame by mutableIntStateOf(0)

    private var canvasW = 0f
    private var half = 0f
    private var corner = 0f
    private var cx = 0f
    private var cy = 0f

    private val cosT = FloatArray(POINTS)
    private val sinT = FloatArray(POINTS)
    private val room = FloatArray(POINTS)
    private val baseR = FloatArray(POINTS)
    private val rBody = FloatArray(POINTS)
    private val rOuter = FloatArray(POINTS)
    private val rCore = FloatArray(POINTS)
    private val rRing = FloatArray(POINTS)

    private val bands = FloatArray(BANDS)
    private val energy = FloatArray(BANDS)
    private val soft = FloatArray(BANDS)
    private val tracker = BeatTracker(BANDS)

    private var colA = vivid(FALLBACK_A, 1.32f)
    private var colB = vivid(FALLBACK_B, 1.32f)
    private var spriteHot: ImageBitmap? = null
    private var spriteA: ImageBitmap? = null
    private var spriteB: ImageBitmap? = null
    private var cloudA: ImageBitmap? = null
    private var cloudB: ImageBitmap? = null
    private var gradA: Brush? = null
    private var gradB: Brush? = null
    private var gradC: Brush? = null
    private val path = Path()

    private val cloudAt = floatArrayOf(.5f, 2.45f, 4.6f)
    private val cloudSpin = floatArrayOf(.19f, -.15f, .11f)
    private val cloudSize = floatArrayOf(1.05f, .95f, .8f)
    private val cloudWeight = floatArrayOf(1f, .9f, .8f)

    private val mAngle = FloatArray(MOTES)
    private val mSpeed = FloatArray(MOTES)
    private val mDepth = FloatArray(MOTES)
    private val mPhase = FloatArray(MOTES)
    private val mSize = FloatArray(MOTES)
    private val mTint = IntArray(MOTES)

    private val eAngle = FloatArray(EMBERS)
    private val eStart = FloatArray(EMBERS)
    private val eTravel = FloatArray(EMBERS)
    private val eTtl = FloatArray(EMBERS)
    private val eLife = FloatArray(EMBERS)
    private val eSpin = FloatArray(EMBERS)
    private val eSize = FloatArray(EMBERS)
    private val eTint = IntArray(EMBERS)

    private val ripAge = FloatArray(RIPPLES) { 2f }
    private val ripPower = FloatArray(RIPPLES)
    private var ripNext = 0

    private var phase = 0f
    private var beat = 0f
    private var level = 0f
    private var live = false
    private var lastLive = -1e12

    init {
        for (index in 0 until POINTS) {
            val angle = index / POINTS.toFloat() * TAU - PI_F / 2f
            cosT[index] = cos(angle)
            sinT[index] = sin(angle)
            room[index] = roomAt(sinT[index])
        }
        for (index in 0 until MOTES) {
            mAngle[index] = (index + .3f + rand() * .55f) / MOTES * TAU
            mSpeed[index] = (.05f + rand() * .13f) * (if (index % 2 == 0) 1f else -1f)
            mDepth[index] = .05f + rand() * .15f
            mPhase[index] = rand() * TAU
            mSize[index] = .06f + rand() * .06f
            mTint[index] = if (index % 3 == 0) 1 else 0
        }
        buildSprites()
    }

    private var seed = 0x2545f491
    private fun rand(): Float {
        seed = seed * 1664525 + 1013904223
        return (seed.toLong() and 0xFFFFFFFFL).toFloat() / 4294967296f
    }

    private fun makeGlow(color: Rgb, core: Float): ImageBitmap {
        val side = 48
        val bitmap = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(bitmap)
        val shader = RadialGradient(
            side / 2f, side / 2f, side / 2f,
            intArrayOf(
                mix(color, WHITE, core).argb(1f),
                color.argb(.86f),
                color.argb(.3f),
                color.argb(.06f),
                color.argb(0f),
            ),
            floatArrayOf(0f, .22f, .5f, .78f, 1f),
            Shader.TileMode.CLAMP,
        )
        val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { this.shader = shader }
        canvas.drawRect(0f, 0f, side.toFloat(), side.toFloat(), paint)
        return bitmap.asImageBitmap()
    }

    private fun makeCloud(color: Rgb): ImageBitmap {
        val side = 96
        val bitmap = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(bitmap)
        val shader = RadialGradient(
            side / 2f, side / 2f, side / 2f,
            intArrayOf(
                color.argb(.5f),
                mix(color, WHITE, .1f).argb(.3f),
                color.argb(.1f),
                color.argb(0f),
            ),
            floatArrayOf(0f, .3f, .62f, 1f),
            Shader.TileMode.CLAMP,
        )
        val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { this.shader = shader }
        canvas.drawRect(0f, 0f, side.toFloat(), side.toFloat(), paint)
        return bitmap.asImageBitmap()
    }

    private fun buildSprites() {
        spriteHot = makeGlow(mix(colB, WHITE, .35f), .72f)
        spriteA = makeGlow(colA, .5f)
        spriteB = makeGlow(colB, .5f)
        cloudA = makeCloud(colA)
        cloudB = makeCloud(colB)
    }

    private fun rebuildGradients() {
        val span = max(half * 1.6f, 1f)
        gradA = Brush.linearGradient(
            0f to mix(colA, WHITE, .14f).ink(1f),
            .5f to mix(colB, colA, .18f).ink(1f),
            1f to mix(colA, colB, .2f).ink(1f),
            start = Offset(cx - span, cy - span),
            end = Offset(cx + span, cy + span),
        )
        gradB = Brush.linearGradient(
            0f to mix(colB, colA, .25f).ink(1f),
            .5f to mix(colA, WHITE, .16f).ink(1f),
            1f to mix(colB, WHITE, .12f).ink(1f),
            start = Offset(cx - span, cy + span),
            end = Offset(cx + span, cy - span),
        )
        gradC = Brush.linearGradient(
            0f to mix(colB, WHITE, .2f).ink(1f),
            .5f to mix(colA, WHITE, .38f).ink(1f),
            1f to mix(colB, WHITE, .28f).ink(1f),
            start = Offset(cx - span * .5f, cy + span),
            end = Offset(cx + span, cy - span),
        )
    }

    /** Новые тона света: перестраивает спрайты и градиенты (вызывается с главного потока). */
    fun setTones(a: Rgb, b: Rgb) {
        val na = vivid(a, 1.32f)
        val nb = vivid(b, 1.32f)
        if (na.same(colA) && nb.same(colB)) return
        colA = na
        colB = nb
        buildSprites()
        if (half > 0f) rebuildGradients()
        frame++
    }

    /** Геометрия меняется только при смене размера; горячий путь читает готовые числа. */
    fun setGeometry(widthPx: Float, halfPx: Float, cornerPx: Float) {
        val c = cornerPx.coerceIn(0f, halfPx)
        if (widthPx == canvasW && halfPx == half && c == corner) return
        canvasW = widthPx
        half = halfPx
        corner = c
        cx = widthPx / 2f
        cy = widthPx / 2f
        for (index in 0 until POINTS) baseR[index] = contourRadius(cosT[index], sinT[index], half, corner)
        rebuildGradients()
    }

    // Мягкая трёхточечная подушка по полосам: органичные лопасти без шума.
    private fun energyAt(wrapped: Float): Float {
        var w = wrapped - floor(wrapped)
        val u = .5f + .5f * cos(TAU * w)
        val pos = u * (BANDS - 1)
        val from = pos.toInt()
        val to = if (from + 1 < BANDS) from + 1 else BANDS - 1
        val f = pos - from
        return soft[from] * (1f - f) + soft[to] * f
    }

    /** Гладкий замкнутый контур через радиусы точек (квадратичные дуги через середины). */
    private fun trace(radius: FloatArray) {
        val last = POINTS - 1
        var px = cx + cosT[last] * radius[last]
        var py = cy + sinT[last] * radius[last]
        var x = cx + cosT[0] * radius[0]
        var y = cy + sinT[0] * radius[0]
        path.rewind()
        var startX = (px + x) / 2f
        var startY = (py + y) / 2f
        path.moveTo(startX, startY)
        for (index in 0 until POINTS) {
            val next = if (index + 1 < POINTS) index + 1 else 0
            val nx = cx + cosT[next] * radius[next]
            val ny = cy + sinT[next] * radius[next]
            val endX = (x + nx) / 2f
            val endY = (y + ny) / 2f
            // Квадратичная кривая (x, y) -> середина заменена эквивалентной кубической.
            path.cubicTo(
                startX + 2f / 3f * (x - startX), startY + 2f / 3f * (y - startY),
                endX + 2f / 3f * (x - endX), endY + 2f / 3f * (y - endY),
                endX, endY,
            )
            startX = endX
            startY = endY
            x = nx
            y = ny
        }
        path.close()
    }

    private fun fillPath(scope: DrawScope, brush: Brush, alpha: Float) {
        if (alpha <= 0f) return
        scope.drawPath(path, brush = brush, alpha = alpha.coerceIn(0f, 1f), style = Fill, blendMode = BlendMode.Plus)
    }

    private fun strokePath(scope: DrawScope, brush: Brush, alpha: Float, width: Float) {
        if (alpha <= 0f) return
        scope.drawPath(
            path, brush = brush, alpha = alpha.coerceIn(0f, 1f),
            style = Stroke(width = max(width, .5f), cap = StrokeCap.Round, join = StrokeJoin.Round),
            blendMode = BlendMode.Plus,
        )
    }

    private fun sprite(scope: DrawScope, image: ImageBitmap, x: Float, y: Float, size: Float, alpha: Float) {
        if (alpha <= 0f) return
        val side = max(1, size.roundToInt())
        scope.drawImage(
            image = image,
            srcOffset = IntOffset.Zero,
            srcSize = IntSize(image.width, image.height),
            dstOffset = IntOffset((x - side / 2f).roundToInt(), (y - side / 2f).roundToInt()),
            dstSize = IntSize(side, side),
            alpha = alpha.coerceIn(0f, 1f),
            blendMode = BlendMode.Plus,
        )
    }

    /** Полная отрисовка одного кадра (аддитивно, в общей палитре обложки). */
    fun render(scope: DrawScope) {
        if (half <= 0f) return
        val lightA = gradA ?: return
        val lightB = gradB ?: return
        val lightC = gradC ?: return

        for (index in 0 until BANDS) {
            val before = if (index == 0) BANDS - 1 else index - 1
            val after = if (index == BANDS - 1) 0 else index + 1
            soft[index] = (energy[before] + energy[index] * 2f + energy[after]) * .25f
        }
        var bass = 0f
        for (index in 0 until 6) bass += energy[index]
        bass /= 6f

        val pulse = min(1f, beat)
        val liveLight = min(1f, level * 1.6f)
        val bright = .62f + .38f * liveLight
        val swell = half * pulse * .055f
        val breath = .40f + .60f * min(1f, level * 1.3f)

        // 1. Свечение: мягкие облака цвета обложки кружат вокруг иконки.
        for (index in 0 until 3) {
            val angle = phase * cloudSpin[index] + cloudAt[index]
            val c = cos(angle)
            val s = sin(angle)
            val reach = contourRadius(c, s, half, corner) + half * .10f
            val image = if (index == 2) cloudB else cloudA
            if (image != null) {
                val size = half * cloudSize[index] * (1.8f + .5f * level + .4f * pulse)
                val alpha = min(1f, (.13f + .18f * level + .16f * pulse) * cloudWeight[index])
                sprite(scope, image, cx + c * reach, cy + s * reach, size, alpha)
            }
        }
        // 1b. Нижняя кромка дышит басом.
        val sub = cloudB ?: cloudA
        if (sub != null) {
            val size = half * (1.9f + .7f * bass + .5f * pulse)
            sprite(scope, sub, cx, cy + half * .82f, size, min(1f, .06f + .3f * bass + .22f * pulse))
        }

        // 2. Рябь на бит: кольцо воздуха сходит с обложки и тает.
        for (k in 0 until RIPPLES) {
            val age = ripAge[k]
            if (age >= 1f) continue
            val ease = 1f - (1f - age) * (1f - age) * (1f - age)
            val fade = ripPower[k] * (1f - age) * (1f - age)
            val grow = 1f + ease * .30f
            for (index in 0 until POINTS) {
                val t = index / POINTS.toFloat()
                rRing[index] = baseR[index] * grow + half * (.03f + .05f * ease) + half * ease * .04f * sin(TAU * 3f * t + age * 6f + k * 1.7f)
            }
            trace(rRing)
            strokePath(scope, lightC, .055f * fade, max(3f, half * .11f * (1f - age * .35f)))
            strokePath(scope, lightC, .30f * fade, max(.8f, half * .011f * (1f - age * .5f)))
        }

        // 3. Жидкое тело — свет, который выливается из-под обложки.
        val turnA = phase * .016f
        val turnB = -phase * .021f
        val w2 = phase * .42f
        val w3 = -phase * .58f
        val w4 = phase * .50f
        val w5 = -phase * .36f
        for (index in 0 until POINTS) {
            val t = index / POINTS.toFloat()
            val rt = room[index]
            val lobeA = energyAt(t + turnA)
            val lobeB = energyAt(t + turnB)
            val h1 = .48f * sin(TAU * 2f * t + w2) + .30f * sin(TAU * 3f * t + w3 + .8f) + .18f * sin(TAU * 4f * t + w4 + 2.1f) + .10f * sin(TAU * 5f * t + w5)
            val h2 = .44f * sin(TAU * 2f * t - w2 * .8f + 1.4f) + .32f * sin(TAU * 3f * t - w3 * 1.1f + .3f) + .18f * sin(TAU * 4f * t - w4 * .9f + 3.1f)
            rBody[index] = baseR[index] + half * rt * (.045f + .155f * lobeA + .115f * h1 * breath + .05f * pulse) + swell
            rOuter[index] = baseR[index] + half * rt * (.075f + .175f * lobeB + .13f * h2 * breath + .065f * pulse) + swell * 1.25f
            rCore[index] = baseR[index] + (rBody[index] - baseR[index]) * .50f
        }

        // Внешняя вуаль: широкая, тусклая, с мягким краем.
        trace(rOuter)
        fillPath(scope, lightB, (.042f + .045f * pulse) * bright)
        strokePath(scope, lightB, (.024f + .028f * pulse) * bright, max(3f, half * .16f))

        // Тело: живой свет, обнимающий обложку.
        trace(rBody)
        fillPath(scope, lightA, (.066f + .062f * pulse) * bright)

        // Ядро: более плотный свет вплотную к обложке.
        trace(rCore)
        fillPath(scope, lightC, (.075f + .07f * pulse) * bright)

        // Жидкая кромка: одна чёткая искра поверх тёплого прохода.
        trace(rBody)
        strokePath(scope, lightC, (.20f + .22f * pulse) * bright, max(.9f, half * .010f))
        strokePath(scope, lightC, (.075f + .075f * pulse) * bright, max(2f, half * .045f))

        // 4. Ленты северного сияния скользят вдоль света.
        fun radiusAt(angle: Float): Float {
            val c = cos(angle)
            val s = sin(angle)
            var w = (angle + PI_F / 2f) / TAU
            w -= floor(w)
            val rt = .72f + .28f * (.5f + .5f * s)
            val lobe = energyAt(w + turnA)
            val h1 = .48f * sin(TAU * 2f * w + w2) + .30f * sin(TAU * 3f * w + w3 + .8f) + .18f * sin(TAU * 4f * w + w4 + 2.1f) + .10f * sin(TAU * 5f * w + w5)
            return contourRadius(c, s, half, corner) + half * rt * (.045f + .155f * lobe + .115f * h1 * breath + .05f * pulse) + swell
        }

        fun silk(center: Float, span: Float, lift: Float, thickness: Float, color: Rgb, strength: Float, head: ImageBitmap?) {
            val tail = center - span
            val headRadius = radiusAt(center) + half * lift
            val tailRadius = radiusAt(tail) + half * lift
            val hx = cx + cos(center) * headRadius
            val hy = cy + sin(center) * headRadius
            val tx = cx + cos(tail) * tailRadius
            val ty = cy + sin(tail) * tailRadius
            val trail = Brush.linearGradient(
                0f to color.ink(0f),
                .45f to color.ink(.12f),
                .78f to color.ink(.55f),
                1f to mix(color, WHITE, .5f).ink(1f),
                start = Offset(tx, ty),
                end = Offset(hx, hy),
            )
            path.rewind()
            for (pass in 0 until 2) {
                for (step in 0..SILK_STEPS) {
                    val u = if (pass == 0) step / SILK_STEPS.toFloat() else 1f - step / SILK_STEPS.toFloat()
                    val angle = tail + span * u
                    val travel = half * (.045f * sin(TAU * 1.4f * u + phase * 1.2f + center) + .02f * sin(TAU * 3.1f * u - phase * .8f))
                    val edge = radiusAt(angle) + half * lift + travel
                    val bulge = sin(PI_F * u.pow(2.1f)).coerceAtLeast(0f)
                    val taper = bulge.pow(.85f)
                    val width = thickness * taper * (1f + pulse * .55f)
                    val radius = if (pass == 0) edge + width else edge - width
                    val px = cx + cos(angle) * radius
                    val py = cy + sin(angle) * radius
                    if (pass == 0 && step == 0) path.moveTo(px, py) else path.lineTo(px, py)
                }
            }
            path.close()
            fillPath(scope, trail, strength * (.72f + .28f * pulse))
            if (head != null) {
                val size = max(5f, half * .2f * (1f + pulse * .5f))
                sprite(scope, head, hx, hy, size, min(1f, strength * (.30f + .3f * pulse + .18f * level)))
            }
        }
        silk(phase * .34f + .65f, 1.75f, .026f, half * .030f, mix(colB, WHITE, .25f), .9f, spriteHot)
        silk(-phase * .27f + 2.65f, 1.45f, .052f, half * .022f, mix(colA, WHITE, .22f), .8f, spriteA)
        silk(phase * .21f + 4.5f, 1.15f, .010f, half * .018f, mix(colB, colA, .45f), .65f, spriteB)

        // 5. Пылинки — медленные светлячки между лентами.
        val dust = .25f + .5f * level + .35f * pulse
        for (index in 0 until MOTES) {
            val angle = mAngle[index] + phase * mSpeed[index]
            val c = cos(angle)
            val s = sin(angle)
            var w = (angle + PI_F / 2f) / TAU
            w -= floor(w)
            val radius = contourRadius(c, s, half, corner) + half * roomAt(s) * (.11f + mDepth[index] + .12f * energyAt(w + turnB)) + swell * .9f
            val twinkle = .45f + .55f * (.5f + .5f * sin(phase * 1.4f + mPhase[index]))
            val size = max(3f, mSize[index] * half * (1f + .55f * pulse))
            val image = if (mTint[index] == 1) spriteB else spriteA
            if (image != null) sprite(scope, image, cx + c * radius, cy + s * radius, size, min(1f, (.16f + twinkle * .5f) * dust))
        }

        // 6. Искры срываются с кромки на каждом измеренном ударе.
        for (index in 0 until EMBERS) {
            val life = eLife[index]
            if (life <= 0f) continue
            val u = 1f - life / eTtl[index]
            val angle = eAngle[index] + eSpin[index] * u
            val travel = half * eTravel[index] * (1f - (1f - u).pow(2.2f))
            val radius = eStart[index] + travel
            val fade = (1f - u).pow(1.5f) * min(1f, u * 9f)
            val size = max(2.5f, eSize[index] * half * (1f - u * .45f))
            val image = when (eTint[index]) {
                0 -> spriteHot
                1 -> spriteA
                else -> spriteB
            }
            if (image != null) sprite(scope, image, cx + cos(angle) * radius, cy + sin(angle) * radius, size, min(1f, fade * (.7f + .3f * pulse)))
        }
    }

    // ---- кадровый цикл ------------------------------------------------------

    private fun atRest(): Boolean {
        for (index in 0 until BANDS) if (energy[index] > .0005f) return false
        if (beat != 0f) return false
        for (k in 0 until RIPPLES) if (ripAge[k] < 1f) return false
        for (index in 0 until EMBERS) if (eLife[index] > 0f) return false
        return true
    }

    private fun rest() {
        energy.fill(0f)
        beat = 0f
        level = 0f
        live = false
        for (k in 0 until RIPPLES) ripAge[k] = 2f
        for (index in 0 until EMBERS) eLife[index] = 0f
        frame++
    }

    private fun onBeat(strength: Float) {
        beat = max(beat, strength)
        ripAge[ripNext] = 0f
        ripPower[ripNext] = .55f + .45f * strength
        ripNext = (ripNext + 1) % RIPPLES
        spawnEmbers(strength)
    }

    private fun spawnEmbers(strength: Float) {
        for (n in 0 until 2) {
            var slot = -1
            for (index in 0 until EMBERS) if (eLife[index] <= 0f) { slot = index; break }
            if (slot < 0) {
                var oldest = Float.MAX_VALUE
                for (index in 0 until EMBERS) if (eLife[index] < oldest) { oldest = eLife[index]; slot = index }
            }
            val angle = rand() * TAU
            val c = cos(angle)
            val s = sin(angle)
            eAngle[slot] = angle
            eStart[slot] = contourRadius(c, s, half, corner) + half * .05f
            eTravel[slot] = .14f + rand() * .26f * (.7f + .3f * strength)
            eTtl[slot] = .62f + rand() * .5f
            eLife[slot] = eTtl[slot]
            eSpin[slot] = (rand() - .5f) * .55f
            eSize[slot] = .055f + rand() * .05f
            eTint[slot] = (rand() * 3f).toInt()
        }
    }

    private fun tick(player: PlayerController, now: Double, dt: Double, playing: Boolean) {
        if (now - lastSample >= 30.0) {
            lastSample = now
            normalizeSpectrum(player.spectrum.value, BANDS, bands)
            var audible = false
            for (index in 0 until BANDS) if (bands[index] > .004f) { audible = true; break }
            if (audible && playing) {
                lastLive = now
                live = true
                val onset = tracker.sample(now, bands, true)
                if (onset > 0f) onBeat(onset)
            } else {
                tracker.sample(now, bands, false)
                if (now - lastLive > 450.0) live = false
            }
        }
        val sounding = live && playing
        var lowSum = 0f
        var midSum = 0f
        var highSum = 0f
        for (index in 0 until BANDS) {
            val goal = if (sounding) bands[index] else 0f
            val tau = if (goal > energy[index]) .04f else .16f
            energy[index] += (goal - energy[index]) * (1f - exp(-dt.toFloat() / tau))
            if (energy[index] < .0004f) energy[index] = 0f
            val value = energy[index]
            if (index < 6) lowSum += value else if (index < 14) midSum += value else highSum += value
        }
        level = min(1f, (lowSum / 6f) * .5f + (midSum / 8f) * .3f + (highSum / 10f) * .2f)
        beat *= exp(-dt.toFloat() / .24f)
        if (beat < .002f) beat = 0f
        if (playing) phase += (dt * (.85f + .45f * level)).toFloat()
        for (k in 0 until RIPPLES) if (ripAge[k] < 1f) ripAge[k] += (dt / .95).toFloat()
        for (index in 0 until EMBERS) if (eLife[index] > 0f) {
            eLife[index] -= dt.toFloat()
            if (eLife[index] < 0f) eLife[index] = 0f
        }
    }

    private var last = 0.0
    private var lastPaint = 0.0
    private var lastSample = 0.0

    /**
     * Крутит кадры, пока идёт звук. На паузе дожидается затухания, рисует
     * спокойный покой и паркуется до следующего включения — кадры не тратятся.
     */
    suspend fun runLoop(player: PlayerController) {
        while (currentCoroutineContext().isActive) {
            val playing = player.playing.value && player.visualizer.value
            if (!playing && atRest()) {
                frame++
                combine(player.playing, player.visualizer) { playingNow, visualizing ->
                    playingNow && visualizing
                }.first { it }
                last = 0.0
                lastPaint = 0.0
                lastSample = 0.0
                continue
            }
            val now = withFrameNanos { it } / 1_000_000.0
            if (now - lastPaint < FRAME_BUDGET_MS) continue
            val dt = if (last == 0.0) .016 else min(.08, max(0.0, (now - last) / 1000.0))
            last = now
            lastPaint = now
            tick(player, now, dt, playing)
            frame++
            if (!playing && atRest()) rest()
        }
    }

    /** Покой для режима «уменьшить движение»: статичная картинка без цикла. */
    fun restNow() {
        if (energy.any { it != 0f } || beat != 0f || level != 0f) rest()
    }
}

/**
 * Живой звук вокруг обложки в полноэкранном плеере.
 *
 * @param cover сторона обложки; канва ауры строится вокруг неё с запасом [AURA_SPAN].
 * @param corner радиус скругления обложки — контур ауры повторяет её силуэт.
 */
@Composable
fun PulseAura(
    player: PlayerController,
    trackKey: String,
    artworkUrl: String?,
    cover: Dp,
    corner: Dp,
    modifier: Modifier = Modifier,
) {
    val density = LocalDensity.current
    val context = LocalContext.current
    val renderer = remember { AuraRenderer() }
    val artwork by rememberArtwork(artworkUrl)
    val halfPx = with(density) { (cover / 2).toPx() }
    val cornerPx = with(density) { corner.toPx() }
    val reduced = remember(context) {
        runCatching {
            Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
        }.getOrDefault(false)
    }

    LaunchedEffect(trackKey, artworkUrl, artwork) {
        val bitmap = artwork
        if (bitmap != null && !artworkUrl.isNullOrEmpty()) {
            val tones = withContext(Dispatchers.Default) { ArtworkPalette.tonesFor(artworkUrl, bitmap) }
            if (tones != null) {
                renderer.setTones(tones.first, tones.second)
                return@LaunchedEffect
            }
        }
        val tones = ArtworkPalette.fallback(trackKey)
        renderer.setTones(tones.first, tones.second)
    }

    LaunchedEffect(renderer, reduced) {
        if (reduced) renderer.restNow() else renderer.runLoop(player)
    }

    Canvas(modifier) {
        renderer.frame
        renderer.setGeometry(size.width, halfPx, cornerPx)
        renderer.render(this)
    }
}

