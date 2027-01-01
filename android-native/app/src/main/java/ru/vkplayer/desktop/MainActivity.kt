package ru.vkplayer.desktop

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.ui.platform.ComposeView
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import ru.vkplayer.desktop.app.AppController
import ru.vkplayer.desktop.ui.PulseRoot
import ru.vkplayer.desktop.ui.PulseTheme
import ru.vkplayer.desktop.ui.settingsPalette

class MainActivity : ComponentActivity() {
    private lateinit var controller: AppController
    private var webView: WebView? = null
    private var composeView: ComposeView? = null

    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Pulse always draws on a dark canvas, so the system bars must keep light
        // icons even when Android itself runs in the light theme.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        controller = (application as PulseApp).controller
        window.decorView.setBackgroundColor(Color.parseColor("#070908"))

        val root = FrameLayout(this)
        val wv = controller.engine.createWebView(this)
        wv.translationX = -12000f
        root.addView(wv, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        ViewCompat.setOnApplyWindowInsetsListener(wv) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        val cv = ComposeView(this)
        cv.setContent {
            val settings by controller.settings.collectAsState()
            val light = settingsPalette(settings, isSystemInDarkTheme()).light
            LaunchedEffect(light) {
                enableEdgeToEdge(
                    statusBarStyle = if (light) SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT) else SystemBarStyle.dark(Color.TRANSPARENT),
                    navigationBarStyle = if (light) SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT) else SystemBarStyle.dark(Color.TRANSPARENT),
                )
                window.decorView.setBackgroundColor(if (light) Color.parseColor("#F4F5F1") else Color.parseColor("#0C0E10"))
            }
            PulseTheme(settings) {
                PulseRoot(controller)
            }
        }
        root.addView(cv, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)
        webView = wv
        composeView = cv

        lifecycleScope.launch {
            controller.loginVisible.collect { login ->
                if (login) {
                    cv.visibility = View.INVISIBLE
                    wv.translationX = 0f
                    wv.alpha = 1f
                    wv.requestFocus()
                } else {
                    cv.visibility = View.VISIBLE
                    wv.translationX = -12000f
                }
            }
        }
        lifecycleScope.launch {
            controller.askNotifications.collect {
                if (Build.VERSION.SDK_INT >= 33 &&
                    ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                ) {
                    notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (controller.loginVisible.value) {
                    controller.cancelLogin()
                    return
                }
                moveTaskToBack(true)
            }
        })
        controller.start()
    }

    override fun onPause() {
        controller.persist()
        super.onPause()
    }

    override fun onDestroy() {
        controller.engine.onMainActivityDestroyed()
        super.onDestroy()
    }
}
