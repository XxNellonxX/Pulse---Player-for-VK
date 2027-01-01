package ru.vkplayer.desktop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.json.JSONObject
import ru.vkplayer.desktop.app.AppController
import ru.vkplayer.desktop.data.PulseArtist
import ru.vkplayer.desktop.data.PulseRelease
import ru.vkplayer.desktop.data.SnippetClip
import ru.vkplayer.desktop.data.Track

@Composable
fun PageScaffold(title: String, subtitle: String = "", onBack: () -> Unit, trailing: (@Composable () -> Unit)? = null, content: @Composable () -> Unit) {
    val colors = Pulse.colors
    Column(Modifier.fillMaxSize().background(colors.bg).statusBarsPadding().navigationBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            CircleAction(PulseIcons.ArrowBack, onClick = onBack, size = 42.dp, iconSize = 20.dp, contentDescription = "Назад")
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(title, style = PulseType.h2, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (subtitle.isNotBlank()) Text(subtitle, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (trailing != null) trailing()
        }
        Box(Modifier.fillMaxSize()) { content() }
    }
}

@Composable
private fun LoadState(loading: Boolean, error: String?, onRetry: (() -> Unit)? = null, empty: String? = null, emptyAction: String? = null, onEmptyAction: (() -> Unit)? = null) {
    val colors = Pulse.colors
    when {
        loading -> Box(Modifier.fillMaxWidth().padding(top = 50.dp), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = colors.accent, strokeWidth = 2.5.dp, modifier = Modifier.size(28.dp))
        }
        error != null -> Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text("Не удалось загрузить", style = PulseType.h2, color = colors.text)
            Spacer(Modifier.height(6.dp))
            Text(error, style = PulseType.body, color = colors.textDim)
            if (onRetry != null) {
                Spacer(Modifier.height(14.dp))
                PrimaryButton("Повторить", icon = PulseIcons.Refresh, onClick = onRetry)
            }
        }
        empty != null -> Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(empty, style = PulseType.body, color = colors.textDim)
            if (emptyAction != null && onEmptyAction != null) {
                Spacer(Modifier.height(14.dp))
                PrimaryButton(emptyAction, icon = PulseIcons.Refresh, onClick = onEmptyAction)
            }
        }
    }
}

@Composable
fun PulseArtistCard(artist: PulseArtist, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val colors = Pulse.colors
    Row(
        modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(colors.surface).border(1.dp, colors.stroke, RoundedCornerShape(18.dp)).clickable(onClick = onClick).padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Cover(artist.photo, 58.dp, radius = 16.dp, icon = PulseIcons.Person)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(artist.name, style = PulseType.title.copy(fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val sub = buildList {
                if (artist.listeners > 0) add(formatListeners(artist.listeners) + " слушателей")
                if (artist.followed) add("вы подписаны")
                if (artist.tracks.isNotEmpty()) add(trackCountLabel(artist.tracks.size))
            }.joinToString(" · ")
            if (sub.isNotEmpty()) Text(sub, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Icon(PulseIcons.ChevronRight, contentDescription = "Открыть артиста", tint = colors.muted, modifier = Modifier.size(20.dp))
    }
}

@Composable
fun PulseReleaseCard(release: PulseRelease, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val colors = Pulse.colors
    Column(modifier.width(138.dp).clickable(onClick = onClick)) {
        Cover(release.artwork, 138.dp, radius = 18.dp, icon = PulseIcons.Album)
        Spacer(Modifier.height(7.dp))
        Text(release.title, style = PulseType.title.copy(fontSize = 14.sp), color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
        // Подпись года и числа треков — без обрезки углом и с многоточием: длинный текст не «съедает»
        // первую цифру года и не выходит за ширину плитки.
        val caption = listOfNotNull(
            if (release.year > 0) release.year.toString() else null,
            if (release.trackCount > 0) trackCountLabel(release.trackCount) else null,
        ).joinToString(" · ")
        if (caption.isNotEmpty()) {
            Text(caption, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

fun formatListeners(n: Long): String = when {
    n >= 1_000_000 -> String.format(java.util.Locale.US, "%.1f млн", n / 1_000_000.0)
    n >= 1_000 -> String.format(java.util.Locale.US, "%.1f тыс.", n / 1_000.0)
    else -> n.toString()
}

@Composable
fun CatalogScreen(controller: AppController, onBack: () -> Unit, onOpenArtist: (String) -> Unit) {
    val colors = Pulse.colors
    val scope = rememberCoroutineScope()
    val history by controller.player.history.collectAsState()
    val trackMap by controller.trackMap.collectAsState()
    var query by rememberSaveable { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var results by remember { mutableStateOf<List<PulseArtist>>(emptyList()) }
    var searched by remember { mutableStateOf(false) }
    val scope2 = rememberCoroutineScope()
    val historyArtists = remember(history, trackMap) {
        val seen = LinkedHashSet<String>()
        for (id in history) {
            val track = trackMap[id] ?: continue
            val a = track.artist.substringBefore(",").trim()
            if (a.isNotEmpty()) seen.add(a)
            if (seen.size >= 12) break
        }
        seen.toList()
    }
    fun search(text: String = query) {
        val q = text.trim()
        if (q.isEmpty() || loading) return
        query = q
        loading = true; error = null; searched = true
        scope.launch {
            val out = controller.artistAction(JSONObject().put("action", "resolve").put("query", q))
            loading = false
            if (out.data == null) error = out.error ?: "VK не ответил"
            else {
                val arr = out.data.optJSONArray("artists")
                results = PulseArtist.listFromArray(arr)
            }
        }
    }
    PageScaffold("Каталог артистов", "Карточки, подписки, релизы и треки VK", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp)) {
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(colors.surface).border(1.dp, colors.strokeStrong, RoundedCornerShape(18.dp)).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(PulseIcons.Search, contentDescription = null, tint = colors.muted, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(10.dp))
                BasicTextField(
                    value = query,
                    onValueChange = { query = it },
                    singleLine = true,
                    textStyle = PulseType.body.copy(color = colors.text, fontSize = 15.sp),
                    cursorBrush = SolidColor(colors.accent),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { search() }),
                    modifier = Modifier.weight(1f).padding(vertical = 13.dp),
                    decorationBox = { inner -> Box { if (query.isEmpty()) Text("Имя артиста или группы", style = PulseType.body.copy(fontSize = 15.sp), color = colors.muted); inner() } },
                )
                if (query.isNotEmpty()) Icon(PulseIcons.Close, contentDescription = "Очистить", tint = colors.muted, modifier = Modifier.size(20.dp).clip(CircleShape).clickable { query = ""; results = emptyList(); searched = false })
            }
            Spacer(Modifier.height(10.dp))
            PrimaryButton("Найти артистов в VK", icon = PulseIcons.Search, onClick = { search() }, modifier = Modifier.fillMaxWidth())
            Spacer(Modifier.height(14.dp))
            LoadState(loading, error, onRetry = { search() })
            if (!loading && error == null && searched && results.isEmpty()) LoadState(false, null, empty = "В VK не нашлось артистов по этому запросу.")
            if (results.isNotEmpty()) {
                SectionHeader("АРТИСТЫ")
                results.forEach { artist -> PulseArtistCard(artist, onClick = { onOpenArtist(artist.id) }); Spacer(Modifier.height(8.dp)) }
            }
            if (!searched && historyArtists.isNotEmpty()) {
                SectionHeader("АРТИСТЫ ИЗ ИСТОРИИ")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    historyArtists.forEach { name -> PulseChip(name, onClick = { search(name) }, icon = PulseIcons.Person) }
                }
            }
            Spacer(Modifier.height(26.dp))
        }
    }
}

@Composable
fun ArtistScreen(controller: AppController, artistId: String, onBack: () -> Unit, onOpenRelease: (String) -> Unit) {
    val colors = Pulse.colors
    val scope = rememberCoroutineScope()
    val current by controller.player.current.collectAsState()
    val playing by controller.player.playing.collectAsState()
    var artist by remember(artistId) { mutableStateOf<PulseArtist?>(null) }
    var loading by remember(artistId) { mutableStateOf(true) }
    var error by remember(artistId) { mutableStateOf<String?>(null) }
    var followBusy by remember { mutableStateOf(false) }
    fun load() {
        loading = true; error = null
        scope.launch {
            val out = controller.artistAction(JSONObject().put("action", "artist").put("artistId", artistId))
            loading = false
            if (out.data == null) error = out.error ?: "VK не отдал карточку артиста"
            else artist = PulseArtist.fromJson(out.data.optJSONObject("artist") ?: JSONObject())
        }
    }
    LaunchedEffect(artistId) { load() }
    PageScaffold("Артист", "", onBack) {
        when {
            loading -> LoadState(true, null)
            error != null -> LoadState(false, error, onRetry = { load() })
            artist == null -> LoadState(false, null, empty = "Артист не найден")
            else -> {
                val a = artist ?: return@PageScaffold
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Cover(a.photo, 96.dp, radius = 28.dp, icon = PulseIcons.Person)
                        Spacer(Modifier.width(16.dp))
                        Column(Modifier.weight(1f)) {
                            Text(a.name, style = PulseType.h1, color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            val meta = listOfNotNull(if (a.listeners > 0) formatListeners(a.listeners) + " слушателей" else null, if (a.followers > 0) formatListeners(a.followers) + " подписчиков" else null).joinToString(" · ")
                            if (meta.isNotEmpty()) Text(meta, style = PulseType.caption.copy(fontWeight = FontWeight.Normal), color = colors.textDim)
                        }
                    }
                    Spacer(Modifier.height(14.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (a.canFollow) PrimaryButton(
                            text = if (a.followed) "Вы подписаны" else "Подписаться",
                            icon = if (a.followed) PulseIcons.Check else PulseIcons.Plus,
                            filled = !a.followed,
                            onClick = {
                                if (!followBusy) {
                                    followBusy = true
                                    scope.launch {
                                        val out = controller.artistAction(JSONObject().put("action", "follow").put("artistId", a.id).put("follow", !a.followed))
                                        followBusy = false
                                        if (out.data?.optJSONObject("artist") != null) artist = PulseArtist.fromJson(out.data.optJSONObject("artist")!!)
                                        else controller.toast(out.error ?: "VK не подтвердил подписку")
                                    }
                                }
                            },
                            modifier = Modifier.weight(1f),
                        )
                        if (a.tracks.isNotEmpty()) PrimaryButton("Слушать", icon = PulseIcons.Play, filled = false, onClick = { controller.play(a.tracks, 0, a.name) }, modifier = Modifier.weight(1f))
                    }
                    if (a.bio.isNotBlank()) {
                        Spacer(Modifier.height(14.dp))
                        CardBox(Modifier.fillMaxWidth()) { Text(a.bio, style = PulseType.body, color = colors.textDim, maxLines = 8, overflow = TextOverflow.Ellipsis) }
                    }
                    if (a.releases.isNotEmpty()) {
                        Spacer(Modifier.height(16.dp))
                        SectionHeader("РЕЛИЗЫ")
                        Row(
                            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            a.releases.take(8).forEach { release -> PulseReleaseCard(release, onClick = { onOpenRelease(release.id) }) }
                            Spacer(Modifier.width(6.dp))
                        }
                    }
                    if (a.tracks.isNotEmpty()) {
                        Spacer(Modifier.height(16.dp))
                        SectionHeader("ТРЕКИ", action = "Слушать все") { controller.play(a.tracks, 0, a.name) }
                        a.tracks.forEachIndexed { index, t ->
                            TrackRow(t, active = current?.id == t.id, playing = playing && current?.id == t.id, onClick = { controller.play(a.tracks, index, a.name) }, modifier = Modifier.padding(vertical = 1.dp))
                        }
                    }
                    Spacer(Modifier.height(28.dp))
                }
            }
        }
    }
}

@Composable
fun ReleaseScreen(controller: AppController, releaseId: String, onBack: () -> Unit) {
    val colors = Pulse.colors
    val scope = rememberCoroutineScope()
    val current by controller.player.current.collectAsState()
    val playing by controller.player.playing.collectAsState()
    var release by remember(releaseId) { mutableStateOf<PulseRelease?>(null) }
    var tracks by remember(releaseId) { mutableStateOf<List<Track>>(emptyList()) }
    var loading by remember(releaseId) { mutableStateOf(true) }
    var error by remember(releaseId) { mutableStateOf<String?>(null) }
    fun load() {
        loading = true; error = null
        scope.launch {
            val out = controller.artistAction(JSONObject().put("action", "release").put("releaseId", releaseId))
            loading = false
            if (out.data == null) error = out.error ?: "VK не отдал релиз"
            else {
                release = PulseRelease.fromJson(out.data.optJSONObject("release") ?: JSONObject())
                tracks = Track.listFromArray(out.data.optJSONArray("tracks"))
            }
        }
    }
    LaunchedEffect(releaseId) { load() }
    PageScaffold("Релиз", release?.artist ?: "", onBack) {
        when {
            loading -> LoadState(true, null)
            error != null -> LoadState(false, error, onRetry = { load() })
            else -> {
                val r = release
                LazyColumn(contentPadding = PaddingValues(horizontal = 18.dp, vertical = 4.dp)) {
                    item {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Cover(r?.artwork, 122.dp, radius = 24.dp, icon = PulseIcons.Album)
                            Spacer(Modifier.width(16.dp))
                            Column(Modifier.weight(1f)) {
                                Text(r?.title ?: "Релиз", style = PulseType.h2, color = colors.text, maxLines = 3, overflow = TextOverflow.Ellipsis)
                                Spacer(Modifier.height(4.dp))
                                Text(r?.artist.orEmpty(), style = PulseType.body, color = colors.textDim, maxLines = 2)
                                Spacer(Modifier.height(3.dp))
                                Text(listOfNotNull(if (r != null && r.year > 0) r.year.toString() else null, trackCountLabel(tracks.size)).joinToString(" · "), style = PulseType.caption, color = colors.muted)
                                Spacer(Modifier.height(10.dp))
                                PrimaryButton("Слушать релиз", icon = PulseIcons.Play, onClick = { if (tracks.isNotEmpty()) controller.play(tracks, 0, r?.title ?: "Релиз") })
                            }
                        }
                        Spacer(Modifier.height(16.dp))
                    }
                    if (tracks.isEmpty()) item { LoadState(false, null, empty = "В релизе пока нет доступных треков") }
                    itemsIndexed(tracks, key = { _, t -> t.id }) { index, t ->
                        TrackRow(t, active = current?.id == t.id, playing = playing && current?.id == t.id, onClick = { controller.play(tracks, index, r?.title ?: "Релиз") })
                    }
                    item { Spacer(Modifier.height(24.dp)) }
                }
            }
        }
    }
}

@Composable
fun UpdatesScreen(controller: AppController, onBack: () -> Unit, onOpenArtist: (String) -> Unit, onOpenRelease: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var artists by remember { mutableStateOf<List<PulseArtist>>(emptyList()) }
    var releases by remember { mutableStateOf<List<PulseRelease>>(emptyList()) }
    fun load() {
        loading = true; error = null
        scope.launch {
            val out = controller.artistAction(JSONObject().put("action", "updates"))
            loading = false
            if (out.data == null) error = out.error ?: "VK не ответил"
            else {
                artists = PulseArtist.listFromArray(out.data.optJSONArray("artists"))
                releases = PulseRelease.listFromArray(out.data.optJSONArray("releases"))
            }
        }
    }
    LaunchedEffect(Unit) { load() }
    PageScaffold("Новинки артистов", "Релизы тех, на кого вы подписаны в VK", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp)) {
            LoadState(loading, error, onRetry = { load() }, empty = if (!loading && releases.isEmpty() && artists.isEmpty()) "Пока нет новинок. Подпишитесь на артистов в каталоге." else null)
            if (!loading && error == null && releases.isEmpty() && artists.isNotEmpty()) {
                Text("Подписки есть, но новых релизов VK пока не вернул. Откройте карточку артиста, чтобы посмотреть его музыку.", style = PulseType.body, color = Pulse.colors.textDim)
                Spacer(Modifier.height(12.dp))
            }
            if (releases.isNotEmpty()) {
                SectionHeader("НОВЫЕ РЕЛИЗЫ")
                releases.forEach { r ->
                    PulseReleaseCard(r, onClick = { onOpenRelease(r.id) }, modifier = Modifier.fillMaxWidth())
                    Spacer(Modifier.height(10.dp))
                }
            }
            if (artists.isNotEmpty()) {
                Spacer(Modifier.height(8.dp))
                SectionHeader("ВЫ ПОДПИСАНЫ")
                artists.forEach { a -> PulseArtistCard(a, onClick = { onOpenArtist(a.id) }); Spacer(Modifier.height(8.dp)) }
            }
            Spacer(Modifier.height(26.dp))
        }
    }
}

@Composable
private fun TracksPage(title: String, subtitle: String, action: String, input: JSONObject, controller: AppController, onBack: () -> Unit, snippetMode: Boolean = false) {
    val scope = rememberCoroutineScope()
    val current by controller.player.current.collectAsState()
    val playing by controller.player.playing.collectAsState()
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var tracks by remember { mutableStateOf<List<Track>>(emptyList()) }
    var clips by remember { mutableStateOf<Map<String, SnippetClip>>(emptyMap()) }
    var busyClip by remember { mutableStateOf<String?>(null) }
    fun load() {
        loading = true; error = null
        scope.launch {
            val out = controller.artistAction(input)
            loading = false
            if (out.data == null) error = out.error ?: "VK не ответил"
            else tracks = Track.listFromArray(out.data.optJSONArray("tracks"))
        }
    }
    LaunchedEffect(action) { load() }
    PageScaffold(title, subtitle, onBack) {
        when {
            loading -> LoadState(true, null)
            error != null -> LoadState(false, error, onRetry = { load() })
            tracks.isEmpty() -> LoadState(false, null, empty = "VK пока не вернул треки для этого раздела.", emptyAction = "Обновить", onEmptyAction = { load() })
            else -> LazyColumn(contentPadding = PaddingValues(horizontal = 18.dp, vertical = 4.dp)) {
                if (snippetMode) item {
                    Text("Короткие реальные фрагменты из каталога VK. Нажмите на трек, чтобы прослушать отрывок.", style = PulseType.body, color = Pulse.colors.textDim, modifier = Modifier.padding(bottom = 10.dp))
                }
                itemsIndexed(tracks, key = { _, t -> t.id }) { index, t ->
                    if (snippetMode) {
                        Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.weight(1f)) {
                                TrackRow(t, active = current?.id == t.id, playing = playing && current?.id == t.id, onClick = {
                                    if (busyClip != null) return@TrackRow
                                    busyClip = t.id
                                    scope.launch {
                                        val out = controller.artistAction(JSONObject().put("action", "snippet").put("trackId", t.id))
                                        busyClip = null
                                        val clip = SnippetClip.fromJson(out.data?.optJSONObject("clip"))
                                        if (clip == null) controller.toast(out.error ?: "Для трека нет сниппета")
                                        else { clips = clips + (t.id to clip); controller.playSnippet(t, clip.from, clip.to) }
                                    }
                                })
                            }
                            if (busyClip == t.id) CircularProgressIndicator(color = Pulse.colors.accent, strokeWidth = 2.dp, modifier = Modifier.size(20.dp))
                            else {
                                val clip = clips[t.id]
                                if (clip != null) Text(FormatTime(clip.to - clip.from), style = PulseType.clock, color = Pulse.colors.accent)
                            }
                        }
                    } else {
                        TrackRow(t, active = current?.id == t.id, playing = playing && current?.id == t.id, onClick = { controller.play(tracks, index, title) })
                    }
                }
                item { Spacer(Modifier.height(24.dp)) }
            }
        }
    }
}

@Composable
fun SnippetsScreen(controller: AppController, onBack: () -> Unit) {
    TracksPage("Сниппеты", "Превью треков из VK", "snippets", JSONObject().put("action", "snippets"), controller, onBack, snippetMode = true)
}

@Composable
fun RecommendationsScreen(controller: AppController, onBack: () -> Unit) {
    TracksPage("Рекомендации", "Треки, которые подобрал VK", "recommendations", JSONObject().put("action", "recommendations"), controller, onBack)
}

