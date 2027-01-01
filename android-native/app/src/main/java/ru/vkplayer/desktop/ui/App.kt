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
    var page by rememberSaveable { mutableStateOf<String?>(null) }
    var snackbar by remember { mutableStateOf<String?>(null) }
    val current by controller.player.current.collectAsState()
    val snackbarBottomPadding = if (page == null && !playerOpen && playlistId == null) 138.dp else 24.dp

    LaunchedEffect(Unit) {
        controller.messages.collect { msg -> snackbar = msg }
    }
    LaunchedEffect(Unit) {
        controller.screenRequests.collect { request ->
            when {
                request.startsWith("settings:") -> page = request
                request.startsWith("page:") -> page = request
                request.startsWith("artist:") || request.startsWith("release:") -> page = request
                request.startsWith("search:") -> {
                    val source = request.removePrefix("search:")
                    controller.updateSettings { it.copy(searchSource = source) }
                    page = null
                    tab = 1
                }
                request.startsWith("tab:") -> {
                    request.removePrefix("tab:").toIntOrNull()?.let { if (it in 0..5) { page = null; tab = it } }
                }
            }
        }
    }
    LaunchedEffect(snackbar) {
        val shown = snackbar
        if (shown != null) {
            delay(if (shown.length > 42) 6500 else 3400)
            if (snackbar == shown) snackbar = null
        }
    }

    BackHandler(enabled = page != null) { page = null }
    BackHandler(enabled = page == null && playerOpen) { playerOpen = false }
    BackHandler(enabled = page == null && !playerOpen && playlistId != null) { playlistId = null }
    BackHandler(enabled = page == null && !playerOpen && playlistId == null && tab != 0) { tab = 0 }

    Box(Modifier.fillMaxSize().background(colors.bg)) {
        Column(
            Modifier
                .fillMaxSize()
                .then(if (playerOpen || playlistId != null || page != null) Modifier.clearAndSetSemantics {} else Modifier),
        ) {
            Box(Modifier.fillMaxWidth().weight(1f).statusBarsPadding()) {
                when (tab) {
                    0 -> HomeScreen(controller, onOpenTab = { tab = it }, onOpenPlaylist = { playlistId = it }, onOpenPage = { page = it })
                    1 -> SearchScreen(controller)
                    2 -> MixScreen(controller)
                    3 -> VibeScreen(controller)
                    4 -> LibraryScreen(controller, onOpenPlaylist = { playlistId = it })
                    else -> ProfileScreen(controller, onOpenSettings = { page = "settings:" + it })
                }
            }
            if (current != null && page == null) {
                MiniPlayer(controller, onOpen = { playerOpen = true })
            }
            if (page == null) PulseBottomBar(selected = tab, onSelect = { tab = it })
        }

        if (page != null) {
            Box(Modifier.fillMaxSize()) {
                val p = page ?: ""
                when {
                    p.startsWith("settings:") -> SettingsPage(controller, p.removePrefix("settings:"), onBack = { page = null })
                    p == "page:history" -> HistoryScreen(controller, onBack = { page = null })
                    p == "page:playlists" -> PlaylistsScreen(controller, onBack = { page = null }, onOpenPlaylist = { playlistId = it; page = null })
                    p == "page:catalog" -> CatalogScreen(controller, onBack = { page = null }, onOpenArtist = { page = "artist:" + it })
                    p == "page:updates" -> UpdatesScreen(controller, onBack = { page = null }, onOpenArtist = { page = "artist:" + it }, onOpenRelease = { page = "release:" + it })
                    p == "page:snippets" -> SnippetsScreen(controller, onBack = { page = null })
                    p == "page:recommend" -> RecommendationsScreen(controller, onBack = { page = null })
                    p == "page:local" -> LocalFilesScreen(controller, onBack = { page = null })
                    p == "page:upload" -> UploadScreen(controller, onBack = { page = null })
                    p.startsWith("artist:") -> ArtistScreen(controller, p.removePrefix("artist:"), onBack = { page = null }, onOpenRelease = { page = "release:" + it })
                    p.startsWith("release:") -> ReleaseScreen(controller, p.removePrefix("release:"), onBack = { page = null })
                    else -> SettingsPage(controller, "system", onBack = { page = null })
                }
            }
        }
        if (playlistId != null && page == null) {
            Box(Modifier.then(if (playerOpen) Modifier.clearAndSetSemantics {} else Modifier)) {
                PlaylistScreen(controller, playlistId ?: "", onBack = { playlistId = null })
            }
        }
        if (playerOpen) {
            PlayerSheet(controller, onClose = { playerOpen = false })
        }

        PulseSnackbar(
            message = snackbar,
            modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = snackbarBottomPadding),
        )
    }
}
