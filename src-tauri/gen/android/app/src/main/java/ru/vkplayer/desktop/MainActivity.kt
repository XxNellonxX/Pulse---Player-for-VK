package ru.vkplayer.desktop

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject

class MainActivity : TauriActivity() {
  companion object {
    @Volatile private var current: MainActivity? = null

    fun dispatchMediaCommand(command: String, positionMs: Double = 0.0) {
      current?.dispatchToWeb(command, positionMs)
    }
  }

  private var pulseWebView: WebView? = null
  private var askedForNotifications = false
  @Volatile private var lastInsets = "{\"top\":0,\"bottom\":0,\"left\":0,\"right\":0}"

  override fun onCreate(savedInstanceState: Bundle?) {
    val existing = current
    if (existing != null && existing !== this && !existing.isFinishing && !existing.isDestroyed) {
      // The launcher was tapped while a VK or Yandex page was on top. A second
      // player would mean a second library and a second media session, so the
      // live player comes forward and this instance closes immediately.
      super.onCreate(savedInstanceState)
      existing.reorderToFront()
      finish()
      return
    }
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    current = this
    // The player is always dark. Keep light icons on both bars and paint the
    // area behind them so EMUI's light theme cannot turn the status bar white.
    window.decorView.setBackgroundColor(Color.rgb(8, 10, 14))
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    pulseWebView = webView
    webView.addJavascriptInterface(PulseBridge(), "PulseAndroid")
    // Android WebView does not expose navigation-bar insets through CSS env().
    // Send real insets in dp to the page so headers and the bottom dock never
    // collide with the status or navigation bar (including 3-button mode).
    ViewCompat.setOnApplyWindowInsetsListener(webView) { _, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      val density = resources.displayMetrics.density.coerceAtLeast(1f)
      lastInsets = JSONObject()
        .put("top", (bars.top / density).toDouble())
        .put("bottom", (maxOf(bars.bottom, ime.bottom) / density).toDouble())
        .put("left", (bars.left / density).toDouble())
        .put("right", (bars.right / density).toDouble())
        .toString()
      pushInsets()
      insets
    }
    webView.requestApplyInsets()
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() = handlePulseBack()
    })
  }

  override fun onDestroy() {
    if (current === this) current = null
    pulseWebView = null
    super.onDestroy()
  }

  private fun reorderToFront() {
    startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
  }

  private fun handlePulseBack() {
    val web = pulseWebView
    if (web == null) {
      leaveToBackground()
      return
    }
    web.evaluateJavascript(
      "(typeof window.__pulseAndroidBack === 'function') ? !!window.__pulseAndroidBack() : false"
    ) { handled ->
      if (handled == "null" || handled == "false") leaveToBackground()
    }
  }

  /**
   * Back at the start screen sends the whole task to the background, the way
   * every music player does: the library, the queue and playback stay alive
   * and the next launch resumes the live player instead of rebuilding it.
   */
  private fun leaveToBackground() {
    if (!moveTaskToBack(true)) finish()
  }

  private fun dispatchToWeb(command: String, positionMs: Double) {
    val web = pulseWebView ?: return
    val script = "window.__pulseNativeMedia && window.__pulseNativeMedia(${JSONObject.quote(command)}, $positionMs)"
    web.post { web.evaluateJavascript(script, null) }
  }

  private fun pushInsets() {
    val web = pulseWebView ?: return
    val script = "window.__pulseApplyInsets && window.__pulseApplyInsets(${JSONObject.quote(lastInsets)})"
    web.post { web.evaluateJavascript(script, null) }
  }

  private fun requestNotificationPermissionIfNeeded() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || askedForNotifications) return
    if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
    askedForNotifications = true
    requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 7042)
  }

  private inner class PulseBridge {
    @JavascriptInterface
    fun getInsets(): String = lastInsets

    @JavascriptInterface
    fun updatePlayback(payload: String) {
      runOnUiThread {
        try {
          val value = JSONObject(payload)
          val playing = value.optBoolean("playing", false)
          PulsePlaybackService.update(this@MainActivity, value)
          if (playing) requestNotificationPermissionIfNeeded()
        } catch (_: Exception) {
          // A malformed update must never interrupt playback in the WebView.
        }
      }
    }

    @JavascriptInterface
    fun setLockscreenControls(enabled: Boolean) {
      runOnUiThread {
        try {
          getSharedPreferences("pulse_settings", MODE_PRIVATE).edit().putBoolean("lockscreen_controls", enabled).apply()
          PulsePlaybackService.setLockscreenControls(enabled)
        } catch (_: Exception) {
          // A failed preference write must not interrupt the player.
        }
      }
    }

    @JavascriptInterface
    fun shareText(text: String, title: String) {
      runOnUiThread {
        val intent = Intent(Intent.ACTION_SEND).apply {
          type = "text/plain"
          putExtra(Intent.EXTRA_TEXT, text)
          putExtra(Intent.EXTRA_SUBJECT, title)
        }
        startActivity(Intent.createChooser(intent, "Поделиться треком"))
      }
    }
  }
}
