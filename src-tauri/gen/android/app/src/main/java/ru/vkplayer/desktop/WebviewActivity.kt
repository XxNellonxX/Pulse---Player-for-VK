package ru.vkplayer.desktop

import android.content.Intent
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Secondary Tauri window: the embedded VK Music and Yandex Music pages.
 *
 * Tao has no window visibility on Android, so the player (MainActivity) and
 * these pages live in one task and are reordered inside it. Rust calls the
 * methods below through JNI (see src-tauri/src/window_present.rs):
 * bringToFront shows a page, returnToPlayer hands the screen back to the
 * player while the page keeps running in the background, closeWindow
 * destroys the page.
 */
abstract class PulseWebActivity : TauriActivity() {
  companion object {
    // Must match DESKTOP_WEB_USER_AGENT in src-tauri/src/lib.rs.
    private const val DESKTOP_USER_AGENT =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
  }

  protected abstract val selfClass: Class<*>
  private var pageWebView: WebView? = null

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    pageWebView = webView
    // Lets Rust ask the shared WebView cookie jar whether VK's session
    // cookie is already present. VK's pages do not expose the signed-in
    // account everywhere in the sign-in flow, while the cookie survives
    // redirects, single-page navigation and app relaunches.
    webView.addJavascriptInterface(PulseAuthBridge(), "PulseAuth")
    // VK and Yandex Music are requested as desktop pages. Lay them out at the
    // page's own width and zoom the whole page into the phone screen.
    webView.settings.useWideViewPort = true
    webView.settings.loadWithOverviewMode = true
    webView.settings.setSupportZoom(true)
    webView.settings.builtInZoomControls = true
    webView.settings.displayZoomControls = false
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() = handlePageBack()
    })
  }

  private fun handlePageBack() {
    val web = pageWebView
    if (web != null && web.canGoBack()) {
      web.goBack()
    } else {
      returnToPlayer()
    }
  }

  override fun onDestroy() {
    val web = pageWebView
    pageWebView = null
    super.onDestroy()
    if (web != null) {
      // Wry never destroys the native WebView on Android; without this the
      // page of a closed window stays alive as a throttled background renderer.
      (web.parent as? ViewGroup)?.removeView(web)
      web.destroy()
    }
  }

  fun bringToFront() {
    runOnUiThread {
      if (isFinishing || isDestroyed) return@runOnUiThread
      startActivity(Intent(this, selfClass).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
    }
  }

  fun returnToPlayer() {
    runOnUiThread {
      if (isFinishing || isDestroyed) return@runOnUiThread
      startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
    }
  }

  fun closeWindow() {
    runOnUiThread { finish() }
  }

  /** Expires the first-party cookies of the page's sign-in service. */
  fun clearLoginCookies() {
    runOnUiThread {
      val manager = CookieManager.getInstance()
      val hosts = listOf("vk.com", "vk.ru", "login.vk.com", "login.vk.ru", "id.vk.com", "id.vk.ru", "m.vk.com", "m.vk.ru")
      for (host in hosts) {
        val header = manager.getCookie("https://$host") ?: continue
        for (part in header.split(";")) {
          val name = part.substringBefore("=").trim()
          if (name.isEmpty()) continue
          manager.setCookie("https://$host", "$name=; Max-Age=0; Path=/; Domain=.$host")
          manager.setCookie("https://$host", "$name=; Max-Age=0; Path=/")
        }
      }
      manager.flush()
    }
  }

  /**
   * VK sign-in runs on the mobile site, where the login form fits a phone.
   * Once the session exists Rust calls this method through JNI: the window
   * keeps its cookies and switches to the desktop user agent, then loads the
   * desktop music page that the Pulse collector runs in.
   */
  fun openDesktopAudio() {
    runOnUiThread {
      val web = pageWebView ?: return@runOnUiThread
      // Persist the freshly issued VK cookies right away: the app may be
      // swiped away from recents before Chromium flushes them on its own,
      // and the next launch must reconnect without asking to sign in again.
      try { CookieManager.getInstance().flush() } catch (_: Exception) { }
      web.settings.userAgentString = DESKTOP_USER_AGENT
      web.settings.useWideViewPort = true
      web.settings.loadWithOverviewMode = true
      web.loadUrl("https://vk.com/audio")
    }
  }

  /**
   * A page requested with the desktop user agent (restore of a saved session
   * or the manual VK Music window) asked for credentials. The desktop sign-in
   * document does not fit a phone, so the same window returns to the mobile
   * user agent and opens VK's mobile login form with the existing cookies.
   */
  fun openMobileLogin() {
    runOnUiThread {
      val web = pageWebView ?: return@runOnUiThread
      val current = web.url ?: ""
      if (current.startsWith("https://m.vk.com") || current.startsWith("https://m.vk.ru")) return@runOnUiThread
      // null restores the WebView's default (mobile) user agent.
      web.settings.userAgentString = null
      web.settings.useWideViewPort = true
      web.settings.loadWithOverviewMode = true
      web.loadUrl("https://m.vk.com/login")
    }
  }

  /** True when the shared cookie jar holds a live VK session cookie. */
  private fun vkSessionCookie(): Boolean {
    val manager = CookieManager.getInstance()
    for (host in listOf("https://vk.com", "https://m.vk.com", "https://vk.ru")) {
      val header = try { manager.getCookie(host) } catch (_: Exception) { null } ?: continue
      for (part in header.split(";")) {
        val pair = part.trim()
        if (!pair.startsWith("remixsid=")) continue
        val value = pair.substringAfter("=", "").trim()
        if (value.isNotEmpty() && !value.equals("deleted", ignoreCase = true)) return true
      }
    }
    return false
  }

  /**
   * Called from the page's JavaScript thread by the injected probe. The cookie
   * jar is read on the UI thread with a short bounded wait so the WebView
   * never blocks on a busy main looper.
   */
  private inner class PulseAuthBridge {
    @JavascriptInterface
    fun hasSession(): Boolean {
      val latch = CountDownLatch(1)
      val found = AtomicBoolean(false)
      runOnUiThread {
        try { found.set(vkSessionCookie()) } catch (_: Exception) { }
        latch.countDown()
      }
      return try {
        latch.await(600, TimeUnit.MILLISECONDS)
        found.get()
      } catch (_: InterruptedException) {
        found.get()
      }
    }
  }
}

/** VK Music sign-in and background playback page. */
class WebviewActivity : PulseWebActivity() {
  override val selfClass: Class<*> = WebviewActivity::class.java
}

/** Yandex Music sign-in and collection page. */
class YandexWebviewActivity : PulseWebActivity() {
  override val selfClass: Class<*> = YandexWebviewActivity::class.java
}
