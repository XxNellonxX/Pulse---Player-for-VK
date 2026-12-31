package ru.vkplayer.desktop.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import ru.vkplayer.desktop.app.AppController

@Composable
fun PulseRoot(controller: AppController) {
    val colors = Pulse.colors
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var playerOpen by rememberSaveable { mutableStateOf(false) }
    var playlistId by rememberSaveable { mutableStateOf<String?>(null) }
    var snackbar by remember { mutableStateOf<String?>(null) }
    val current by controller.player.current.collectAsState()

    LaunchedEffect(Unit) {
        controller.messages.collect { msg -> snackbar = msg }
    }
    LaunchedEffect(snackbar) {
        val shown = snackbar
        if (shown != null) {
            delay(if (shown.length > 42) 6500 else 3400)
            if (snackbar == shown) snackbar = null
        }
    }

    BackHandler(enabled = playerOpen) { playerOpen = false }
    BackHandler(enabled = !playerOpen && playlistId != null) { playlistId = null }
    BackHandler(enabled = !playerOpen && playlistId == null && tab != 0) { tab = 0 }

    Box(Modifier.fillMaxSize().background(colors.bg)) {
        Column(
            Modifier
                .fillMaxSize()
                .then(if (playerOpen || playlistId != null) Modifier.clearAndSetSemantics {} else Modifier),
        ) {
            Box(Modifier.fillMaxWidth().weight(1f).statusBarsPadding()) {
                when (tab) {
                    0 -> HomeScreen(controller, onOpenTab = { tab = it }, onOpenPlaylist = { playlistId = it })
                    1 -> SearchScreen(controller)
                    2 -> MixScreen(controller)
                    3 -> VibeScreen(controller)
                    4 -> LibraryScreen(controller, onOpenPlaylist = { playlistId = it })
                    else -> ProfileScreen(controller)
                }
            }
            if (current != null) {
                MiniPlayer(controller, onOpen = { playerOpen = true })
            }
            PulseBottomBar(selected = tab, onSelect = { tab = it })
        }

        if (playlistId != null) {
            Box(Modifier.then(if (playerOpen) Modifier.clearAndSetSemantics {} else Modifier)) {
                PlaylistScreen(controller, playlistId ?: "", onBack = { playlistId = null })
            }
        }
        if (playerOpen) {
            PlayerSheet(controller, onClose = { playerOpen = false })
        }

        PulseSnackbar(
            message = snackbar,
            modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 138.dp),
        )
    }
}
