package ru.vkplayer.desktop

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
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
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    pulseWebView = webView
    webView.addJavascriptInterface(PulseBridge(), "PulseAndroid")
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

  private fun requestNotificationPermissionIfNeeded() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || askedForNotifications) return
    if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
    askedForNotifications = true
    requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 7042)
  }

  private inner class PulseBridge {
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
