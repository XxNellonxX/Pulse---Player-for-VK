package ru.vkplayer.desktop.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import android.util.LruCache
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/** Loads and caches VK cover art: memory LRU plus a small disk cache. */
object ArtworkLoader {
    private val memory = object : LruCache<String, ImageBitmap>(28 * 1024 * 1024) {
        override fun sizeOf(key: String, value: ImageBitmap): Int = value.width * value.height * 4
    }
    private val failed = HashMap<String, Long>()
    private val running = HashSet<String>()
    private val waiters = HashMap<String, MutableList<(ImageBitmap?) -> Unit>>()
    private val pool = Executors.newFixedThreadPool(4)
    private val main = Handler(Looper.getMainLooper())

    fun peek(url: String?): ImageBitmap? = if (url.isNullOrEmpty()) null else memory.get(url)

    fun request(context: Context, url: String?, onResult: (ImageBitmap?) -> Unit) {
        if (url.isNullOrEmpty()) { onResult(null); return }
        memory.get(url)?.let { onResult(it); return }
        val app = context.applicationContext
        var start = false
        synchronized(this) {
            val at = failed[url]
            if (at != null && System.currentTimeMillis() - at < 45_000) { onResult(null); return }
            waiters.getOrPut(url) { ArrayList() }.add(onResult)
            if (running.add(url)) start = true
        }
        if (!start) return
        pool.execute {
            val bmp = download(app, url)
            synchronized(this) {
                if (bmp != null) memory.put(url, bmp) else failed[url] = System.currentTimeMillis()
                running.remove(url)
            }
            val list = synchronized(this) { waiters.remove(url).orEmpty() }
            main.post { for (callback in list) callback(bmp) }
        }
    }

    private fun download(context: Context, url: String): ImageBitmap? {
        try {
            val dir = File(context.cacheDir, "art").apply { mkdirs() }
            val file = File(dir, Integer.toHexString(url.hashCode()) + ".img")
            if (file.exists() && file.length() > 0) {
                BitmapFactory.decodeFile(file.absolutePath)?.let { return it.asImageBitmap() }
            }
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                connectTimeout = 8000
                readTimeout = 9000
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) Pulse")
            }
            try {
                if (conn.responseCode !in 200..299) return null
                val bytes = conn.inputStream.use { it.readBytes() }
                if (bytes.isEmpty()) return null
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                var sample = 1
                var largest = maxOf(bounds.outWidth, bounds.outHeight)
                while (largest / sample > 560) sample *= 2
                val opts = BitmapFactory.Options().apply { inSampleSize = sample }
                val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts) ?: return null
                try { file.writeBytes(bytes) } catch (_: Exception) { }
                return bmp.asImageBitmap()
            } finally {
                conn.disconnect()
            }
        } catch (_: Exception) {
            return null
        }
    }
}

@Composable
fun rememberArtwork(url: String?): State<ImageBitmap?> {
    val context = LocalContext.current
    val state = remember(url) { mutableStateOf(ArtworkLoader.peek(url)) }
    LaunchedEffect(url) {
        if (url.isNullOrEmpty()) { state.value = null; return@LaunchedEffect }
        val hit = ArtworkLoader.peek(url)
        if (hit != null) { state.value = hit; return@LaunchedEffect }
        state.value = null
        ArtworkLoader.request(context, url) { bmp -> state.value = bmp }
    }
    return state
}
