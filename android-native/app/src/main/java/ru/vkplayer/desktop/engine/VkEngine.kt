package ru.vkplayer.desktop.engine

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.util.Log
import android.webkit.CookieManager
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import ru.vkplayer.desktop.BuildConfig
import ru.vkplayer.desktop.data.Playlist
import ru.vkplayer.desktop.data.Store
import ru.vkplayer.desktop.data.Track
import ru.vkplayer.desktop.data.VkSnapshot
import java.util.concurrent.atomic.AtomicInteger
import kotlin.coroutines.resume

data class VkStatus(
    val phase: String = "idle", // idle | opening | syncing | ready | error | needs-login
    val accountId: Long = 0,
    val userName: String = "",
    val avatar: String? = null,
    val message: String = "",
    val progressPhase: String = "",
    val progressTracks: Int = 0,
    val progressTotal: Int = 0,
    val playlistsDone: Int = 0,
    val trackCount: Int = 0,
    val playlistCount: Int = 0,
    val error: String? = null,
    val syncedAt: Long = 0,
)

data class SearchOutcome(val tracks: List<Track>?, val error: String?)
data class CommandOutcome(val ok: Boolean, val error: String?)

interface VkListener {
    fun onVkStatus(status: VkStatus) {}
    fun onVkCatalog(accountId: Long, syncedAt: Long, tracks: List<Track>, playlists: List<Playlist>, tracksRaw: String, playlistsRaw: String, indexRaw: String) {}
    fun onVkPlayback(playback: JSONObject) {}
    fun onVkCommand(command: JSONObject) {}
    fun onVkLoginVisible(visible: Boolean) {}
    fun onVkSpectrum(values: FloatArray) {}
}

/**
 * Drives VK's own website inside an off-screen WebView: the same page adapter
 * the desktop build uses collects the library, resolves playable sources and
 * plays direct audio, while this class only exchanges small JSON messages.
 */
class VkEngine(private val context: Context, private val store: Store) {
    companion object {
        private const val TAG = "PulseEngine"
        const val DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        const val MOBILE_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
        const val AUDIO_URL = "https://vk.com/audio"
        const val LOGIN_URL = "https://m.vk.com/login"
        private val EMPTY_SPECTRUM = FloatArray(0)
    }

    private val scope = CoroutineScope(Dispatchers.Main.immediate + SupervisorJob())
    private var webView: WebView? = null
    var listener: VkListener? = null

    private val _status = MutableStateFlow(VkStatus())
    val status: StateFlow<VkStatus> = _status

    @Volatile var accountId: Long = 0
        private set
    @Volatile var loginVisible: Boolean = false
        private set

    /** Incremented on every main-frame document load. A new document means the
     *  hidden VK page lost its audio adapter state: nothing is loaded any more. */
    @Volatile var audioEpoch: Int = 0
        private set

    private var pageReady = false
    private var loginMode = false
    private var currentRun = ""
    private var runCounter = 0
    private var committed = false
    private var pollJob: Job? = null
    private var loginJob: Job? = null
    private var spectrumJob: Job? = null
    private var spectrumWanted = false
    private var pendingForceFull = false
    private var cachedSeed: String? = null
    private var cachedSeedLoaded = false
    private val requestSeq = AtomicInteger(0)

    private var assetsHls: String? = null
    private var assetsEqualizer: String? = null
    private var assetsDirect: String? = null
    private var assetsSearch: String? = null
    private var assetsAdapter: String? = null
    private var assetsLibraryActions: String? = null

    // ---- public API --------------------------------------------------------

    @SuppressLint("SetJavaScriptEnabled")
    fun createWebView(ctx: Context): WebView {
        val wv = WebView(ctx)
        wv.setBackgroundColor(0xFF070908.toInt())
        val s = wv.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.databaseEnabled = true
        s.mediaPlaybackRequiresUserGesture = false
        s.javaScriptCanOpenWindowsAutomatically = true
        s.setSupportMultipleWindows(false)
        s.cacheMode = WebSettings.LOAD_DEFAULT
        s.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        s.userAgentString = DESKTOP_UA
        s.useWideViewPort = true
        s.loadWithOverviewMode = true
        s.builtInZoomControls = false
        s.displayZoomControls = false
        s.allowFileAccess = false
        s.allowContentAccess = false
        s.textZoom = 100
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
        val cookies = CookieManager.getInstance()
        cookies.setAcceptCookie(true)
        cookies.setAcceptThirdPartyCookies(wv, true)
        wv.webViewClient = client
        wv.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage?): Boolean {
                val text = message?.message() ?: return true
                if (text.startsWith("PULSE_") || BuildConfig.DEBUG) Log.d(TAG, "console: " + text)
                return true
            }
        }
        webView = wv
        return wv
    }

    /** First call from the UI thread. Loads the music page with the session
     * cookies the previous versions of Pulse already stored on this device. */
    fun start() {
        if (loginMode) return
        updateStatus { it.copy(phase = "opening", message = "Открываем музыку VK…", error = null) }
        val wv = webView ?: return
        loginMode = false
        pageReady = false
        wv.settings.userAgentString = DESKTOP_UA
        wv.loadUrl(AUDIO_URL)
    }

    /** Full resync: new adapter run, no playlist reuse. */
    fun refresh() {
        if (loginMode) return
        pendingForceFull = true
        committed = false
        val wv = webView ?: return
        if (pageReady) {
            scope.launch { injectAndStart() }
        } else {
            updateStatus { it.copy(phase = "opening", message = "Открываем музыку VK…", error = null) }
            wv.settings.userAgentString = DESKTOP_UA
            wv.loadUrl(AUDIO_URL)
        }
    }

    /** Opens VK's mobile sign-in form in the same WebView over the app. */
    fun showLogin() {
        if (loginMode) return
        val wv = webView ?: return
        loginMode = true
        pageReady = false
        pollJob?.cancel()
        spectrumWanted = false
        spectrumJob?.cancel()
        loginVisible = true
        listener?.onVkLoginVisible(true)
        updateStatus { it.copy(phase = "needs-login", message = "Войдите в VK. Музыка загрузится автоматически.") }
        wv.settings.userAgentString = MOBILE_UA
        wv.loadUrl(LOGIN_URL)
        startLoginWatch()
    }

    fun cancelLogin() {
        if (!loginMode) return
        loginMode = false
        loginVisible = false
        loginJob?.cancel()
        listener?.onVkLoginVisible(false)
        updateStatus { it.copy(phase = "needs-login", message = "Войдите в VK, чтобы слушать музыку.") }
    }

    fun onMainActivityDestroyed() {
        // The WebView is bound to the activity window; stop loops with it.
        pollJob?.cancel(); loginJob?.cancel(); spectrumJob?.cancel()
        webView = null; pageReady = false
    }

    fun setSpectrumActive(active: Boolean) {
        if (spectrumWanted == active) return
        spectrumWanted = active
        if (!active) { spectrumJob?.cancel(); spectrumJob = null; return }
        spectrumJob = scope.launch {
            val script = "(()=>{const a=window.__PULSE_VK_WEB__;if(!a||typeof a.spectrum!=='function')return null;return a.spectrum();})()"
            while (isActive && spectrumWanted) {
                val v = evaluate(script)
                if (!v.isNullOrEmpty() && v != "null") {
                    try {
                        val o = JSONObject(v)
                        val arr = o.optJSONArray("spectrum")
                        if (arr != null && arr.length() > 0) {
                            val floats = FloatArray(arr.length()) { arr.optDouble(it, 0.0).toFloat().coerceIn(0f, 1f) }
                            listener?.onVkSpectrum(floats)
                        } else listener?.onVkSpectrum(EMPTY_SPECTRUM)
                    } catch (_: Exception) { }
                }
                delay(62)
            }
        }
    }

    suspend fun searchTracks(query: String): SearchOutcome {
        if (!pageReady || loginMode) return SearchOutcome(null, "VK ещё не подключён. Дождитесь загрузки музыки.")
        val owner = accountId
        if (owner <= 0) return SearchOutcome(null, "Войдите в VK, чтобы искать музыку.")
        val key = "s" + System.nanoTime()
        val start = "(()=>{const s=window.__PULSE_VK_SEARCH__;if(!s)return false;return s.start(${JSONObject.quote(key)},${JSONObject.quote(query)},$owner)===true;})()"
        if (evaluate(start) != "true") return SearchOutcome(null, "Поиск VK пока недоступен. Дождитесь загрузки музыки.")
        val deadline = System.currentTimeMillis() + 25000
        while (System.currentTimeMillis() < deadline) {
            delay(160)
            val v = evaluate("(()=>{const s=window.__PULSE_VK_SEARCH__;if(!s)return null;return s.read(${JSONObject.quote(key)},$owner);})()") ?: continue
            val o = try { JSONObject(v) } catch (_: Exception) { continue }
            if (!o.optBoolean("complete", false)) continue
            val err = if (o.isNull("error")) "" else o.optString("error", "")
            if (err.isNotEmpty()) return SearchOutcome(null, err)
            return SearchOutcome(Track.listFromArray(o.optJSONArray("tracks")), null)
        }
        return SearchOutcome(null, "Поиск VK не ответил. Проверьте соединение и повторите.")
    }

    suspend fun changeLibrary(operation: String, trackId: String): String? {
        val owner = accountId
        if (!pageReady || loginMode || owner <= 0) return "VK ещё не подключён."
        val key = "lib" + System.nanoTime()
        val start = "(()=>{const l=window.__PULSE_VK_LIBRARY_ACTIONS__;if(!l)return {accepted:false};return {accepted:l.start(${JSONObject.quote(key)},${JSONObject.quote(operation)},${JSONObject.quote(trackId)},$owner)===true};})()"
        val s = evaluate(start) ?: return "VK не подтвердил изменение."
        val so = try { JSONObject(s) } catch (_: Exception) { return "VK не подтвердил изменение." }
        if (!so.optBoolean("accepted", false)) return "Изменение библиотеки VK пока недоступно. Дождитесь загрузки музыки и повторите."
        val deadline = System.currentTimeMillis() + 90000
        while (System.currentTimeMillis() < deadline) {
            delay(200)
            val v = evaluate("(()=>{const l=window.__PULSE_VK_LIBRARY_ACTIONS__;if(!l)return null;return l.read(${JSONObject.quote(key)},$owner);})()") ?: continue
            val o = try { JSONObject(v) } catch (_: Exception) { continue }
            if (!o.optBoolean("complete", false)) continue
            val err = if (o.isNull("error")) "" else o.optString("error", "")
            if (err.isNotEmpty()) return err
            if (!o.optBoolean("verified", false)) return "VK не подтвердил изменение."
            return null
        }
        return "VK не подтвердил изменение вовремя. Обновите библиотеку и повторите."
    }

    /** Sends one transport command and waits for the page's own receipt. */
    suspend fun control(request: JSONObject, timeoutMs: Long = 15000): CommandOutcome {
        if (!pageReady || loginMode) return CommandOutcome(false, "VK ещё не подключён.")
        val rid = "r" + requestSeq.incrementAndGet()
        request.put("requestId", rid)
        val replyKey = JSONObject.quote("__PULSE_RECEIPT_$rid")
        val start = "(()=>{if(window.top!==window.self)return {accepted:false,error:'Страница VK изменилась.'};const a=window.__PULSE_VK_WEB__;if(!a)return {accepted:false,error:'Плеер VK недоступен.'};return window[$replyKey]=a.command($request);})()"
        val first = evaluate(start) ?: return CommandOutcome(false, "Плеер VK недоступен.")
        var obj = try { JSONObject(first) } catch (_: Exception) { return CommandOutcome(false, "Плеер VK недоступен.") }
        val deadline = System.currentTimeMillis() + timeoutMs
        while (obj.optBoolean("pending", false)) {
            if (System.currentTimeMillis() > deadline) {
                evaluate("(()=>{const a=window.__PULSE_VK_WEB__;if(a)a.command({operation:'pause'});})()")
                return CommandOutcome(false, "VK не подтвердил команду воспроизведения. Повторите попытку.")
            }
            delay(150)
            val next = evaluate("(()=>{return window[$replyKey]||{accepted:false,error:'Команда отменена.'};})()") ?: continue
            obj = try { JSONObject(next) } catch (_: Exception) { continue }
        }
        evaluate("(()=>{try{delete window[$replyKey];}catch(e){}})()")
        val error = obj.optString("error", "")
        if (!obj.optBoolean("accepted", false) || error.isNotEmpty()) {
            return CommandOutcome(false, error.ifBlank { "VK не подтвердил команду воспроизведения." })
        }
        return CommandOutcome(true, null)
    }

    // ---- WebView callbacks -------------------------------------------------

    private val client = object : WebViewClient() {
        override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
            audioEpoch++
            if (!loginMode) pageReady = false
        }

        override fun onPageFinished(view: WebView?, url: String?) {
            if (url != null) handlePageFinished(url)
        }

        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
            val uri = request?.url ?: return true
            val host = uri.host ?: return true
            val vkHost = host == "vk.com" || host.endsWith(".vk.com") || host == "vk.ru" || host.endsWith(".vk.ru") || host == "vk.me" || host.endsWith(".vk.me") || host == "vk.cc"
            if (loginMode) return !vkHost
            return false
        }

        override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: android.webkit.WebResourceError?) {
            if (request?.isForMainFrame == true && !loginMode) {
                Log.w(TAG, "main frame error " + error?.description)
                updateStatus { it.copy(phase = "error", error = "Нет связи со страницей VK. Проверьте интернет и повторите.", message = "") }
            }
        }
    }

    private fun handlePageFinished(url: String) {
        val uri = Uri.parse(url)
        val host = uri.host ?: ""
        val vkHost = host == "vk.com" || host == "vk.ru"
        if (loginMode) {
            scope.launch { probeLoginOnce() }
            return
        }
        if (uri.scheme == "https" && vkHost) {
            pageReady = true
            accountId = 0
            scope.launch { injectAndStart() }
            return
        }
        if (host.endsWith("vk.com") || host.endsWith("vk.ru")) {
            // A sign-in or interstitial screen instead of the music page.
            showLogin()
        } else {
            // Unexpected redirect (captcha host, etc.): bring the mobile form.
            showLogin()
        }
    }

    // ---- login -------------------------------------------------------------

    private fun startLoginWatch() {
        loginJob?.cancel()
        loginJob = scope.launch {
            while (isActive && loginMode) {
                delay(700)
                probeLoginOnce()
            }
        }
    }

    private suspend fun probeLoginOnce() {
        if (!loginMode) return
        val script = "(()=>{try{const v=window.vk||{};return {id:Number(v.id)||0,acl:Array.isArray(v.acl)?v.acl.length:0,host:String(location.hostname||''),path:String(location.pathname||'')};}catch(e){return {id:0,acl:0,host:'',path:''};}})()"
        val raw = evaluate(script) ?: return
        val o = try { JSONObject(raw) } catch (_: Exception) { return }
        val id = o.optLong("id", 0)
        val acl = o.optInt("acl", 0)
        if (id > 0 || acl > 0) loginSucceeded()
    }

    private fun loginSucceeded() {
        if (!loginMode) return
        loginMode = false
        loginVisible = false
        loginJob?.cancel()
        listener?.onVkLoginVisible(false)
        updateStatus { it.copy(phase = "opening", message = "Вход выполнен. Открываем музыку VK…", error = null) }
        val wv = webView ?: return
        pageReady = false
        wv.settings.userAgentString = DESKTOP_UA
        wv.loadUrl(AUDIO_URL)
    }

    // ---- adapter injection & polling ----------------------------------------

    private suspend fun ensureAssets() {
        if (assetsAdapter != null) return
        withContext(Dispatchers.IO) {
            if (assetsAdapter != null) return@withContext
            val a = context.assets
            assetsHls = a.open("vk/vk_hls.js").bufferedReader().use { it.readText() }
            assetsEqualizer = a.open("vk/audioEqualizer.js").bufferedReader().use { it.readText() }
            assetsDirect = a.open("vk/vk_direct_audio.js").bufferedReader().use { it.readText() }
            assetsSearch = a.open("vk/vk_web_search.js").bufferedReader().use { it.readText() }
            assetsLibraryActions = a.open("vk/vk_library_actions.js").bufferedReader().use { it.readText() }
            assetsAdapter = a.open("vk/vk_web_adapter.js").bufferedReader().use { it.readText() }
        }
    }

    private fun seed(): String? {
        if (!cachedSeedLoaded) {
            cachedSeedLoaded = true
            val snapshot: VkSnapshot? = store.readVk()
            if (snapshot != null && snapshot.accountId > 0) cachedSeed = snapshot.seedJson()
        }
        return cachedSeed
    }

    fun cachedCatalog(): List<Track> = Track.listFromJson(store.readVk()?.tracksRaw)
    fun cachedPlaylists(): List<Playlist> = Playlist.listFromJson(store.readVk()?.playlistsRaw)
    fun cachedAccountId(): Long = store.readVk()?.accountId ?: 0
    fun cachedSyncedAt(): Long = store.readVk()?.syncedAt ?: 0

    internal fun invalidateSeed() { cachedSeed = null; cachedSeedLoaded = false }

    fun clearCache() = invalidateSeed()

    private fun stackScript(): String {
        val wv = webView ?: return ""
        runCounter += 1
        currentRun = "native-" + System.currentTimeMillis() + "-" + runCounter
        committed = false
        val runJson = JSONObject.quote(currentRun)
        val seedJson = seed() ?: "null"
        val full = pendingForceFull
        pendingForceFull = false
        return buildString(600_000) {
            append("(()=>{if(window.top!==window.self)return;const o=location.origin;if(o!=='https://vk.com'&&o!=='https://vk.ru')return;")
            append("window.__PULSE_VK_WEB_RUN_ID=").append(runJson).append(';')
            append("window.__PULSE_VK_WEB_CACHE=").append(seedJson).append(';')
            append("window.__PULSE_VK_WEB_FULL_REFRESH=").append(if (full) "true" else "false").append(';')
            append("if(!window.__PULSE_HLS__){").append(assetsHls).append('}')
            append("if(!window.__PULSE_CREATE_EQUALIZER__){").append(assetsEqualizer).append('}')
            append("if(!window.__PULSE_CREATE_DIRECT_AUDIO__){").append(assetsDirect).append('}')
            append("if(!window.__PULSE_VK_SEARCH__){").append(assetsSearch).append('}')
            append("if(!window.__PULSE_VK_LIBRARY_ACTIONS__){").append(assetsLibraryActions).append('}')
            append(assetsAdapter)
            append("\nwindow.__PULSE_VK_WEB__&&window.__PULSE_VK_WEB__.start(").append(runJson).append(",window.__PULSE_VK_WEB_CACHE,{full:").append(if (full) "true" else "false").append("});")
            append("delete window.__PULSE_VK_WEB_CACHE;})();")
        }
    }

    private suspend fun injectAndStart() {
        ensureAssets()
        val wv = webView ?: return
        if (!pageReady || loginMode) return
        val script = stackScript()
        if (script.isEmpty()) return
        Log.d(TAG, "inject run=" + currentRun + " seed=" + (seed() != null))
        wv.evaluateJavascript(script, null)
        startPolling()
    }

    private fun startPolling() {
        pollJob?.cancel()
        pollJob = scope.launch {
            var absent = 0
            while (isActive) {
                delay(500)
                if (loginMode) break
                if (!pageReady) continue
                val run = currentRun
                val script = "(()=>{const o=location.origin;if(o!=='https://vk.com'&&o!=='https://vk.ru')return null;const a=window.__PULSE_VK_WEB__;if(!a)return null;const s=a.read(false);const full=Array.isArray(s.tracks);if(full){s.tracks=undefined;s.playlists=undefined;s.cacheIndex=undefined;}return {full:full,snapshot:s,playback:a.playback(),command:a.lastCommand,bridgeRunId:" + JSONObject.quote(run) + "};})()"
                val raw = evaluate(script)
                if (raw.isNullOrEmpty() || raw == "null") {
                    absent++
                    if (absent % 10 == 0 && pageReady) webView?.evaluateJavascript(stackScript(), null)
                    if (absent >= 60) updateStatus { it.copy(phase = "error", error = "Не удалось связаться с музыкальной страницей VK. Нажмите «Обновить».", message = "") }
                    continue
                }
                if (absent > 0) absent = 0
                try { handlePoll(raw, run) } catch (e: Exception) { Log.w(TAG, "poll failed", e) }
            }
        }
    }

    private class Poll(val full: Boolean, val snapshot: JSONObject, val playback: JSONObject?, val command: JSONObject?)

    private suspend fun handlePoll(raw: String, run: String) {
        val poll = withContext(Dispatchers.Default) {
            try {
                val outer = JSONObject(raw)
                if (outer.optString("bridgeRunId", "") != run) return@withContext null
                val snap = outer.optJSONObject("snapshot") ?: return@withContext null
                Poll(outer.optBoolean("full", false), snap, outer.optJSONObject("playback"), outer.optJSONObject("command"))
            } catch (_: Exception) { null }
        } ?: return
        val snap = poll.snapshot
        val user = snap.optJSONObject("user")
        val uid = user?.optLong("id", 0) ?: 0
        if (uid > 0) accountId = uid
        val userName = if (user == null || user.isNull("name")) "" else user.optString("name", "")
        val avatar = (if (user == null || user.isNull("avatar")) "" else user.optString("avatar", "")).takeIf { it.startsWith("https://") }
        val status = if (snap.isNull("status")) "" else snap.optString("status", "")
        val message = if (snap.isNull("message")) "" else snap.optString("message", "")
        when (status) {
            "waiting-login" -> {
                updateStatus { it.copy(phase = "needs-login", message = message.ifBlank { "Войдите в VK." }, error = null) }
                if (!loginMode) showLogin()
                return
            }
            "syncing" -> {
                val progress = snap.optJSONObject("progress")
                updateStatus {
                    it.copy(
                        phase = "syncing", accountId = uid, userName = userName, avatar = avatar, message = message, error = null,
                        progressPhase = if (progress == null || progress.isNull("phase")) "" else progress.optString("phase", ""),
                        progressTracks = progress?.optInt("tracks", 0) ?: 0,
                        progressTotal = progress?.optInt("totalTracks", 0) ?: 0,
                        playlistsDone = progress?.optInt("completedPlaylists", 0) ?: 0,
                    )
                }
            }
            "error" -> {
                val errText = if (snap.isNull("error")) "" else snap.optString("error", "")
                updateStatus { it.copy(phase = "error", error = errText.ifBlank { message.ifBlank { "VK не подтвердил полную загрузку." } }, message = message) }
            }
            "complete" -> {
                if (poll.full) {
                    val fullRaw = evaluate("(()=>{const a=window.__PULSE_VK_WEB__;if(!a)return null;return a.read(true);})()")
                    if (!fullRaw.isNullOrEmpty() && fullRaw != "null") {
                        deliverCatalog(fullRaw, uid, snap.optLong("syncedAt", System.currentTimeMillis()))
                    }
                    updateStatus {
                        it.copy(phase = "ready", accountId = uid, userName = userName, avatar = avatar, message = message, error = null,
                            trackCount = poll.snapshot.optInt("trackCount", it.trackCount), syncedAt = snap.optLong("syncedAt", it.syncedAt))
                    }
                } else {
                    updateStatus { it.copy(phase = "ready", accountId = uid, userName = userName, avatar = avatar, message = message, error = null) }
                }
            }
        }
        poll.playback?.let { listener?.onVkPlayback(it) }
        poll.command?.let { listener?.onVkCommand(it) }
    }

    private suspend fun deliverCatalog(fullRaw: String, uid: Long, syncedAt: Long) {
        val parsed = withContext(Dispatchers.Default) {
            try {
                val snap = JSONObject(fullRaw)
                val tracksArr = snap.optJSONArray("tracks") ?: return@withContext null
                val plArr = snap.optJSONArray("playlists") ?: JSONArray()
                val index = snap.optJSONObject("cacheIndex") ?: JSONObject()
                val tracks = Track.listFromArray(tracksArr)
                val playlists = Playlist.parse(plArr)
                CatalogBundle(tracks, playlists, tracksArr.toString(), plArr.toString(), index.toString())
            } catch (e: Exception) { Log.w(TAG, "catalog parse failed", e); null }
        } ?: return
        committed = true
        val at = if (syncedAt > 0) syncedAt else System.currentTimeMillis()
        invalidateSeed()
        val account = if (uid > 0) uid else accountId
        withContext(Dispatchers.IO) { store.writeVk(account, at, parsed.tracksRaw, parsed.playlistsRaw, parsed.indexRaw) }
        invalidateSeed()
        updateStatus { it.copy(phase = "ready", accountId = account, trackCount = parsed.tracks.size, playlistCount = parsed.playlists.size, syncedAt = at) }
        listener?.onVkCatalog(account, at, parsed.tracks, parsed.playlists, parsed.tracksRaw, parsed.playlistsRaw, parsed.indexRaw)
    }

    private class CatalogBundle(
        val tracks: List<Track>, val playlists: List<Playlist>,
        val tracksRaw: String, val playlistsRaw: String, val indexRaw: String,
    )

    private fun updateStatus(transform: (VkStatus) -> VkStatus) {
        val next = transform(_status.value)
        _status.value = next
        listener?.onVkStatus(next)
    }

    // ---- low level ---------------------------------------------------------

    private suspend fun evaluate(script: String): String? = suspendCancellableCoroutine { cont ->
        val wv = webView
        if (wv == null) { cont.resume(null); return@suspendCancellableCoroutine }
        try {
            wv.evaluateJavascript(script) { value -> if (cont.isActive) cont.resume(value) }
        } catch (e: Exception) {
            if (cont.isActive) cont.resume(null)
        }
    }
}

