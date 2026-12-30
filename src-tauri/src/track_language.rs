//! Verified lyrics lookup and compact, recording-bound language evidence.
//! No account credentials or remote audio URLs are persisted. Lyrics are kept
//! in a small, bounded, recording-bound cache so reopening a song is immediate.
use crate::{data_dir, now, track_language_classifier::{classify_lyrics, Analysis}, AppState, PersistedState, Track};
use lofty::{prelude::TaggedFileExt, probe::Probe, tag::ItemKey};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, sync::Mutex, time::{Duration, Instant}};
use std::io::Read;
use tauri::{AppHandle, Manager};
use url::Url;

const MAX_RESPONSE: usize = 512 * 1024;
const RETRY_AFTER: i64 = 7 * 24 * 60 * 60 * 1000;
const CACHE_VERSION: u32 = 1;
const MAX_CACHE_BYTES: usize = 8 * 1024 * 1024;
const MAX_LOOKUP_BYTES: usize = 4 * 1024 * 1024;
const MAX_CANDIDATES: usize = 24;
const MAX_NETEASE_FETCHES: usize = 3;
const MAX_WEB_FETCHES: usize = 3;
const LYRICS_CACHE_BYTES: usize = 12 * 1024 * 1024;
const LYRICS_CACHE_ENTRY: usize = 64 * 1024;
const MAX_CACHED_LYRICS_ENTRIES: usize = 512;
const LYRICS_CACHE_LIFETIME: u64 = 7 * 24 * 60 * 60;

fn supported_lyrics_provider(provider: &str) -> bool {
    matches!(provider, "lrclib" | "netease" | "lyricsovh" | "popcat")
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CachedLyrics {
    /// Same recording fingerprint as the language cache. A lookup belongs to
    /// this recording, never to a title shared by a cover or another version.
    title: String, artist: String, duration: f64, source: String, version: Option<String>,
    text: String, #[serde(default)] synced: Option<String>, provider: String, cached_at: i64,
}

impl CachedLyrics {
    fn stored_bytes(&self) -> usize {
        self.text.len() + self.synced.as_ref().map_or(0, String::len)
    }
    fn valid_for(&self, track: &Track) -> bool {
        self.stored_bytes() <= LYRICS_CACHE_ENTRY && !self.text.trim().is_empty()
            && supported_lyrics_provider(&self.provider) && self.cached_at <= now() + 60_000
            && now() - self.cached_at < LYRICS_CACHE_LIFETIME as i64
            && self.title == track.title && self.artist == track.artist && self.duration == track.duration
            && self.source == track.source && self.version == track.version
    }
}

#[derive(Default)]
pub struct LanguageState {
    cache: Mutex<Option<BTreeMap<String, LanguageResult>>>,
    lyrics: Mutex<BTreeMap<String, CachedLyrics>>,
    lyrics_io: Mutex<()>,
    request: tokio::sync::Mutex<Option<Instant>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageResult {
    pub track_id: String,
    pub title: String,
    pub artist: String,
    pub duration: f64,
    pub source: String,
    pub version: Option<String>,
    pub language: String,
    pub language_source: String,
    pub language_confidence: f64,
    pub language_english_share: Option<f64>,
    pub language_checked_at: i64,
    pub language_reason: String,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsResult { pub track_id: String, pub title: String, pub artist: String, pub text: Option<String>, pub synced: Option<String>, pub source: String, pub reason: Option<String> }

#[derive(Clone, Debug)]
struct FoundLyrics { text: String, synced: Option<String>, provider: &'static str }

impl FoundLyrics {
    fn stored_bytes(&self) -> usize { self.text.len() + self.synced.as_ref().map_or(0, String::len) }
}

#[derive(Default, Serialize, Deserialize)]
struct Cache { version: u32, entries: BTreeMap<String, LanguageResult> }

impl LanguageResult {
    fn from_analysis(track: &Track, analysis: Analysis) -> Self {
        Self { track_id: track.id.clone(), title: track.title.clone(), artist: track.artist.clone(), duration: track.duration,
            source: track.source.clone(), version: track.version.clone(), language: analysis.language, language_source: "lyrics".into(),
            language_confidence: analysis.confidence, language_english_share: analysis.english_share,
            language_checked_at: now(), language_reason: analysis.reason }
    }
    fn matches(&self, track: &Track) -> bool {
        self.track_id == track.id && self.title == track.title && self.artist == track.artist && self.duration == track.duration
            && self.source == track.source && self.version == track.version
            && self.language_source == "lyrics" && ["ru", "en", "unknown"].contains(&self.language.as_str())
            && self.language_confidence.is_finite() && (0.0..=1.0).contains(&self.language_confidence)
            && self.language_english_share.is_none_or(|v| v.is_finite() && (0.0..=1.0).contains(&v))
            && self.language_checked_at > 0 && self.language_checked_at <= now() + 60_000
            && (self.language == "unknown" || self.language_reason == "lyrics_threshold" && self.language_confidence > 0.0
                && self.language_english_share.is_some_and(|share| if self.language == "en" { share >= 0.5 } else { share < 0.5 }))
    }
}

fn ensure_cache(app: &AppHandle, cache: &mut Option<BTreeMap<String, LanguageResult>>) {
    if cache.is_some() { return; }
    let file = data_dir(app).join("track-languages.json");
    *cache = Some(std::fs::metadata(&file).ok().filter(|m| m.len() <= MAX_CACHE_BYTES as u64)
        .and_then(|_| std::fs::read(&file).ok()).and_then(|b| serde_json::from_slice::<Cache>(&b).ok())
        .filter(|value| value.version == CACHE_VERSION && value.entries.len() <= 100_000).map(|c| c.entries).unwrap_or_default());
}

fn lyrics_cache_path(app: &AppHandle) -> std::path::PathBuf { data_dir(app).join("track-lyrics-cache.json") }

fn load_lyrics_cache(app: &AppHandle, cache: &mut BTreeMap<String, CachedLyrics>) {
    if !cache.is_empty() { return; }
    let path = lyrics_cache_path(app);
    let parsed = std::fs::metadata(&path).ok().filter(|m| m.len() <= LYRICS_CACHE_BYTES as u64)
        .and_then(|_| std::fs::read(&path).ok())
        .and_then(|bytes| serde_json::from_slice::<BTreeMap<String, CachedLyrics>>(&bytes).ok()).unwrap_or_default();
    let mut entries: Vec<_> = parsed.into_iter().filter(|(id, item)| !id.is_empty() && item.valid_for_fields()).collect();
    entries.sort_by(|a, b| b.1.cached_at.cmp(&a.1.cached_at));
    *cache = entries.into_iter().take(MAX_CACHED_LYRICS_ENTRIES).collect();
}

impl CachedLyrics {
    fn valid_for_fields(&self) -> bool {
        self.stored_bytes() <= LYRICS_CACHE_ENTRY && !self.text.trim().is_empty() && supported_lyrics_provider(&self.provider)
            && self.cached_at > 0 && self.cached_at <= now() + 60_000 && now() - self.cached_at < LYRICS_CACHE_LIFETIME as i64
            && !self.title.trim().is_empty() && !self.artist.trim().is_empty() && self.duration.is_finite()
            && ["local", "vk", "soundcloud", "yandex"].contains(&self.source.as_str())
    }
}

fn save_lyrics_cache(app: &AppHandle, cache: &BTreeMap<String, CachedLyrics>) {
    let mut bounded = cache.clone();
    while bounded.len() > MAX_CACHED_LYRICS_ENTRIES {
        let oldest = bounded.iter().min_by_key(|(_, entry)| entry.cached_at).map(|(id, _)| id.clone());
        if let Some(id) = oldest { bounded.remove(&id); } else { break; }
    }
    let mut oldest: Vec<_> = bounded.iter().map(|(id, value)| (value.cached_at, id.clone())).collect();
    oldest.sort();
    let mut size: usize = bounded.values().map(|value| value.stored_bytes() + value.title.len() + value.artist.len() + 320).sum();
    for (_, id) in oldest {
        if size <= LYRICS_CACHE_BYTES - 1024 { break; }
        if let Some(removed) = bounded.remove(&id) { size = size.saturating_sub(removed.stored_bytes() + removed.title.len() + removed.artist.len() + 320); }
    }
    if let Err(error) = crate::write_json(&lyrics_cache_path(app), &bounded, false) {
        eprintln!("Pulse: не удалось сохранить небольшой кэш текстов: {error}");
    }
}

pub fn state_with_languages(app: &AppHandle, state: &PersistedState) -> serde_json::Value {
    let managed = app.state::<LanguageState>();
    let mut guard = managed.cache.lock().unwrap();
    ensure_cache(app, &mut guard);
    let cache = guard.as_ref().unwrap();
    let mut value = serde_json::to_value(state).unwrap_or_default();
    if let Some(tracks) = value.get_mut("tracks").and_then(|v| v.as_array_mut()) {
        for (value, track) in tracks.iter_mut().zip(&state.tracks) {
            if let Some(result) = cache.get(&track.id).filter(|v| v.matches(track)) {
                if let (Some(target), Some(fields)) = (value.as_object_mut(), serde_json::to_value(result).ok().and_then(|v| v.as_object().cloned())) {
                    target.extend(fields.into_iter().filter(|(key, _)| key.starts_with("language")));
                }
            }
        }
    }
    value
}

fn unknown(reason: &str) -> Analysis { Analysis { language: "unknown".into(), confidence: 0.0, english_share: None, words: 0, reason: reason.into() } }
fn normalized(value: &str) -> String {
    value.to_lowercase().replace('ё', "е").chars().map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LyricsResponse {
    track_name: String, artist_name: String, duration: f64,
    #[serde(default)] instrumental: bool,
    plain_lyrics: Option<String>, synced_lyrics: Option<String>,
}
const VERSION_MARKERS: &[&str] = &["remix", "live", "acoustic", "instrumental", "cover", "slowed", "sped up", "nightcore", "reverb", "radio edit"];

fn is_variation_marker(value: &str) -> bool {
    VERSION_MARKERS.iter().any(|marker| value == *marker || value.starts_with(&format!("{marker} ")) || value.ends_with(&format!(" {marker}")))
}

fn variation_markers(value: &str) -> Vec<String> {
    let mut markers: Vec<String> = parenthesized(value).into_iter().filter(|tag| is_variation_marker(tag)).collect();
    for separator in [" - ", " – ", " — "] {
        if let Some((_, tail)) = value.rsplit_once(separator) {
            let tail = normalized(tail);
            if is_variation_marker(&tail) { markers.push(tail); }
        }
    }
    markers.sort(); markers.dedup(); markers
}

/// Version qualifiers can change the lyrics language, so they must match even
/// when a SoundCloud upload stores the artist and title in one field.
fn version_compatible(track: &Track, provider_title: &str, instrumental: bool) -> Result<(), &'static str> {
    if let Some(version) = track.version.as_ref().filter(|v| !v.trim().is_empty()) {
        let title = format!(" {} ", normalized(provider_title));
        let qualifier = format!(" {} ", normalized(version));
        if qualifier.trim().is_empty() || !title.contains(&qualifier) { return Err("version_unconfirmed"); }
    }
    if variation_markers(&track.title) != variation_markers(provider_title) { return Err("version_unconfirmed"); }
    if instrumental { return Err("instrumental"); }
    Ok(())
}

fn provider_title_variants(value: &str) -> Vec<&str> {
    let mut variants = vec![value];
    for separator in [" - ", " – ", " — "] {
        if let Some((_, tail)) = value.rsplit_once(separator) {
            let tail = tail.trim();
            if !tail.is_empty() { variants.push(tail); }
        }
    }
    variants
}

/// SoundCloud often stores `Artist - Song` in the title while the uploader is
/// a repost account. Search and confirm against both interpretations.
fn canonical_track_parts(track: &Track) -> Vec<(String, String)> {
    let mut parts = vec![(track.artist.clone(), track.title.clone())];
    if track.source == "soundcloud" {
        for separator in [" - ", " – ", " — "] {
            if let Some((artist, title)) = track.title.split_once(separator) {
                let artist = artist.trim(); let title = title.trim();
                if !artist.is_empty() && !title.is_empty() && !is_variation_marker(&normalized(title)) {
                    parts.push((artist.to_owned(), title.to_owned()));
                    break;
                }
            }
        }
    }
    parts
}

fn distinctive_title(title: &str) -> bool {
    let base = normalized(title.split(['(', '[']).next().unwrap_or(""));
    let words = base.split_whitespace().count();
    base.chars().count() >= 8 && (words >= 3 || base.chars().count() >= 12)
}

fn artist_compatible_relaxed(left: &str, right: &str) -> bool {
    if strict_artist_equivalent(left, right) { return true; }
    let left = normalized(left); let right = normalized(right);
    left.chars().count() >= 4 && right.chars().count() >= 4 && (left.contains(&right) || right.contains(&left))
}

fn soundcloud_title_matches(track: &Track, provider_title: &str) -> bool {
    let provider = provider_title_variants(provider_title);
    canonical_track_parts(track).iter().any(|(_, title)| provider.iter().any(|variant| title_stem_equivalent(title, variant)))
}
fn title_stem_equivalent(track_title: &str, provider_title: &str) -> bool {
    let rest = normalized(track_title.split(['(', '[']).next().unwrap_or(""));
    let provider_rest = normalized(provider_title.split(['(', '[']).next().unwrap_or(""));
    if rest.is_empty() || rest != provider_rest { return false; }
    let identity_tags = |title: &str| parenthesized(title).into_iter()
        .filter(|tag| !tag.starts_with("feat ") && !tag.starts_with("ft ") && !tag.starts_with("with ") && !tag.starts_with("prod ") && !is_variation_marker(tag))
        .collect::<Vec<_>>();
    identity_tags(track_title) == identity_tags(provider_title)
}

fn confirmed_metadata_score(track: &Track, provider_title: &str, provider_artist: &str, provider_duration: Option<f64>, instrumental: bool) -> Result<u8, &'static str> {
    let duration = provider_duration.filter(|value| value.is_finite() && *value > 0.0);
    // Do not drop remix/live/version qualifiers: those can change the language.
    if duration.is_some() && lyrics_metadata_matches(track, provider_title, provider_artist, duration.unwrap_or(-1.0)) {
        version_compatible(track, provider_title, instrumental)?;
        return Ok(100);
    }
    if track.source == "soundcloud" {
        if !soundcloud_title_matches(track, provider_title) { return Err("metadata_mismatch"); }
        version_compatible(track, provider_title, instrumental)?;
        if let Some(value) = duration {
            if !track.duration.is_finite() || (track.duration - value).abs() > 8.0 { return Err("metadata_mismatch"); }
        }
        let parts = canonical_track_parts(track);
        let artist_match = parts.iter().any(|(artist, _)| artist_compatible_relaxed(artist, provider_artist));
        let distinctive = parts.iter().any(|(_, title)| provider_title_variants(provider_title).iter().any(|variant| strict_title_equivalent(title, variant) && distinctive_title(title)));
        if artist_match { return Ok(if duration.is_some() { 85 } else { 80 }); }
        if distinctive { return Ok(if duration.is_some() { 60 } else { 45 }); }
        return Err("metadata_mismatch");
    }
    // Text-only internet providers do not expose a duration. Require exact
    // normalized title and artist metadata for non-SoundCloud sources.
    if duration.is_none() {
        let title_matches = provider_title_variants(provider_title).iter().any(|variant| strict_title_equivalent(&track.title, variant));
        if title_matches && strict_artist_equivalent(&track.artist, provider_artist) {
            version_compatible(track, provider_title, instrumental)?;
            return Ok(75);
        }
    }
    Err("metadata_mismatch")
}

#[cfg(test)]
fn confirmed_metadata(track: &Track, provider_title: &str, provider_artist: &str, provider_duration: f64, instrumental: bool) -> Result<(), &'static str> {
    confirmed_metadata_score(track, provider_title, provider_artist, Some(provider_duration), instrumental).map(|_| ())
}

#[cfg(test)]
fn confirmed_lyrics<'a>(track: &Track, value: &'a LyricsResponse) -> Result<&'a str, &'static str> {
    confirmed_metadata(track, &value.track_name, &value.artist_name, value.duration, value.instrumental)?;
    let plain = value.plain_lyrics.as_deref().filter(|v| !v.trim().is_empty());
    let synced = value.synced_lyrics.as_deref().filter(|v| !v.trim().is_empty());
    // Providers occasionally return a five-character placeholder in
    // plainLyrics while syncedLyrics contains the actual body. Prefer the
    // longer bounded representation so language detection sees real text.
    match (plain, synced) {
        (Some(a), Some(b)) => Some(if b.len() > a.len() { b } else { a }),
        (Some(a), None) | (None, Some(a)) => Some(a),
        (None, None) => None,
    }.ok_or("no_lyrics").and_then(|text| if text.len() <= MAX_RESPONSE { Ok(text) } else { Err("lyrics_too_large") })
}

fn is_lrc_tag(tag: &str) -> bool {
    let Some((left, right)) = tag.split_once(':') else { return false };
    !left.is_empty() && left.bytes().all(|byte| byte.is_ascii_digit())
        && right.chars().next().is_some_and(|ch| ch.is_ascii_digit())
}

fn has_lrc_tags(text: &str) -> bool {
    text.lines().any(|line| {
        let Some(rest) = line.trim_start().strip_prefix('[') else { return false };
        let Some(end) = rest.find(']') else { return false };
        is_lrc_tag(&rest[..end])
    })
}

/// Remove only leading LRC timestamps and empty tag lines. Metadata tags such
/// as [ar:] are handled by the renderer, so real verse brackets remain intact.
fn strip_lrc_tags(text: &str) -> String {
    text.lines().filter_map(|line| {
        let mut value = line.trim();
        loop {
            let Some(rest) = value.strip_prefix('[') else { break };
            let Some(end) = rest.find(']') else { break };
            if !is_lrc_tag(&rest[..end]) { break; }
            value = rest[end + 1..].trim_start();
        }
        // Metadata-only lines such as [ar:Artist] are not lyric verses.
        if let Some(rest) = value.strip_prefix('[') {
            if let Some(end) = rest.find(']') {
                if rest[..end].split_once(':').is_some_and(|(key, _)| !key.is_empty() && key.bytes().all(|byte| byte.is_ascii_alphabetic())) {
                    value = rest[end + 1..].trim_start();
                }
            }
        }
        (!value.trim().is_empty()).then_some(value.trim())
    }).collect::<Vec<_>>().join("\n")
}

fn confirmed_found_with_score(track: &Track, value: &LyricsResponse, provider: &'static str) -> Result<(FoundLyrics, u8), &'static str> {
    let score = confirmed_metadata_score(track, &value.track_name, &value.artist_name, Some(value.duration), value.instrumental)?;
    let plain = value.plain_lyrics.as_deref().filter(|text| !text.trim().is_empty());
    let synced = value.synced_lyrics.as_deref().filter(|text| !text.trim().is_empty()).map(str::to_owned);
    if synced.as_ref().is_some_and(|text| text.len() > MAX_RESPONSE) { return Err("lyrics_too_large"); }
    let text = match (plain, synced.as_deref()) {
        // LRCLIB sometimes stores a short placeholder in plainLyrics while the
        // synced body is complete. In that case derive the readable text from
        // the timed body instead of preferring the placeholder.
        (Some(plain), Some(synced)) if plain.len() < 40 && synced.len() > plain.len() => strip_lrc_tags(synced),
        (Some(plain), _) => plain.to_owned(),
        (None, Some(synced)) => strip_lrc_tags(synced),
        (None, None) => return Err("no_lyrics"),
    };
    if text.trim().is_empty() { return Err("no_lyrics"); }
    if text.len() > MAX_RESPONSE { return Err("lyrics_too_large"); }
    Ok((FoundLyrics { text, synced, provider }, score))
}

#[cfg(test)]
fn confirmed_found(track: &Track, value: &LyricsResponse, provider: &'static str) -> Result<FoundLyrics, &'static str> {
    confirmed_found_with_score(track, value, provider).map(|(found, _)| found)
}

fn parenthesized(value: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut depth = 0u8;
    for ch in value.chars() {
        match ch {
            '(' | '[' if depth == 0 => { depth = 1; current.clear(); }
            '(' | '[' => depth = depth.saturating_add(1),
            ')' | ']' if depth > 0 => { depth -= 1; if depth == 0 && !current.trim().is_empty() {
                let mut label = normalized(&current);
                for short in ["feat ", "ft ", "with ", "prod "] {
                    if label.starts_with(short) { label = format!("{} {}", short.trim(), &label[short.len()..]); }
                }
                parts.push(label); current.clear();
            } }
            _ if depth > 0 => current.push(ch),
            _ => {},
        }
    }
    parts
}

fn strict_title_equivalent(track_title: &str, provider_title: &str) -> bool {
    let title = normalized(track_title); let provider = normalized(provider_title);
    if title == provider { return true; }
    // Only well-formed, equivalent credit/title aliases are accepted. We do
    // not match substrings, another artist or another language/version.
    let tags = parenthesized(track_title);
    let rest = normalized(track_title.split(['(', '[']).next().unwrap_or(""));
    let provider_tags = parenthesized(provider_title);
    let provider_rest = normalized(provider_title.split(['(', '[']).next().unwrap_or(""));
    let version_tags = |tags: &[String]| tags.iter().filter(|tag| is_variation_marker(tag)).cloned().collect::<Vec<_>>();
    let identity_tags = |tags: &[String]| tags.iter().filter(|tag| !tag.starts_with("feat ") && !tag.starts_with("ft ") && !tag.starts_with("with ") && !tag.starts_with("prod ") && !is_variation_marker(tag)).cloned().collect::<Vec<_>>();
    if !rest.is_empty() && rest == provider && identity_tags(&tags).is_empty() && version_tags(&tags).is_empty() { true }
    else if !provider_rest.is_empty() && provider_rest == title && identity_tags(&provider_tags).is_empty() && version_tags(&provider_tags).is_empty() { true }
    else { !rest.is_empty() && rest == provider_rest && identity_tags(&tags) == identity_tags(&provider_tags) && version_tags(&tags) == version_tags(&provider_tags) }
}

fn strict_artist_equivalent(track_artist: &str, provider_artist: &str) -> bool {
    let artist = normalized(track_artist); let provider = normalized(provider_artist);
    if artist == provider { return true; }
    let without_feat = |value: &str| normalized(value.split(['(', '[']).next().unwrap_or(""));
    without_feat(track_artist) == provider && parenthesized(track_artist).iter().all(|tag| tag.starts_with("feat ") || tag.starts_with("ft "))
        || without_feat(provider_artist) == artist && parenthesized(provider_artist).iter().all(|tag| tag.starts_with("feat ") || tag.starts_with("ft "))
        || (!without_feat(track_artist).is_empty() && without_feat(track_artist) == without_feat(provider_artist)
            && parenthesized(track_artist) == parenthesized(provider_artist)
            && parenthesized(track_artist).iter().all(|tag| tag.starts_with("feat ") || tag.starts_with("ft ")))
}

fn lyrics_metadata_matches(track: &Track, provider_title: &str, provider_artist: &str, provider_duration: f64) -> bool {
    if !provider_duration.is_finite() || (track.duration - provider_duration).abs() > 2.0 { return false; }
    strict_title_equivalent(&track.title, provider_title) && strict_artist_equivalent(&track.artist, provider_artist)
}

fn embedded_lyrics(path: &std::path::Path) -> Option<String> {
    let file = Probe::open(path).ok()?.read().ok()?;
    for tag in file.tags() {
        if let Some(lyrics) = tag.get_string(&ItemKey::Lyrics).filter(|v| !v.trim().is_empty() && v.len() <= MAX_RESPONSE) { return Some(lyrics.into()); }
        // Some importers write `lyrics` as a custom TXXX field instead of
        // ID3 USLT. Lofty keeps that field as Unknown; accept only an exact
        // lyrics-like key/description and text values, never arbitrary tags.
        for item in tag.items() {
            let key = format!("{:?}", item.key()).to_ascii_lowercase();
            let description = item.description().to_ascii_lowercase();
            let is_lyrics = key.contains("lyrics") || key.contains("unsyncedtext") || description == "lyrics" || description == "unsyncedlyrics";
            if is_lyrics {
                if let Some(value) = item.value().text().or_else(|| item.value().locator()).filter(|v| !v.trim().is_empty() && v.len() <= MAX_RESPONSE) { return Some(value.to_owned()); }
            }
        }
    }
    // FFmpeg and a few taggers encode a lyrics value as TXXX(description=
    // "USLT") rather than a real USLT frame; Lofty intentionally omits that
    // nonstandard field during generic conversion. Parse only the bounded
    // ID3v2 prefix and this exact description as a compatibility fallback.
    let mut bytes = Vec::new();
    std::fs::File::open(path).ok()?.take((MAX_RESPONSE + 64 * 1024) as u64).read_to_end(&mut bytes).ok()?;
    if bytes.get(0..3) != Some(b"ID3") { return None; }
    let mut offset = 10usize;
    while offset + 10 <= bytes.len() {
        let id = &bytes[offset..offset + 4];
        if id.iter().all(|v| *v == 0) { break; }
        let size = if bytes.get(3).copied() == Some(4) {
            let b = &bytes[offset + 4..offset + 8];
            ((b[0] as usize & 0x7f) << 21) | ((b[1] as usize & 0x7f) << 14) | ((b[2] as usize & 0x7f) << 7) | (b[3] as usize & 0x7f)
        } else { u32::from_be_bytes(bytes[offset + 4..offset + 8].try_into().ok()?) as usize };
        if size > MAX_RESPONSE || offset + 10 + size > bytes.len() { break; }
        let body = &bytes[offset + 10..offset + 10 + size];
        let encoding = *body.first().unwrap_or(&255);
        if id == b"USLT" {
            if body.len() > 4 { if let Some(end) = body[4..].iter().position(|v| *v == 0) { let text = &body[4 + end + 1..]; if let Ok(value) = String::from_utf8(text.to_vec()) { if !value.trim().is_empty() { return Some(value); } } } }
        } else if id == b"TXXX" && body.len() > 2 {
            let rest = &body[1..];
            let decoded = if encoding == 1 || encoding == 2 {
                let little = rest.starts_with(&[0xff, 0xfe]);
                let start = if rest.starts_with(&[0xff, 0xfe]) || rest.starts_with(&[0xfe, 0xff]) { 2 } else { 0 };
                String::from_utf16_lossy(&rest[start..].chunks_exact(2).map(|pair| if little { u16::from_le_bytes([pair[0],pair[1]]) } else { u16::from_be_bytes([pair[0],pair[1]]) }).collect::<Vec<_>>())
            } else { String::from_utf8_lossy(rest).into_owned() };
            if let Some((description, text)) = decoded.split_once('\0') {
                if description.trim().eq_ignore_ascii_case("uslt") && !text.trim().is_empty() { return Some(text.trim_matches(['\0','\u{feff}']).to_owned()); }
            }
        }
        offset += 10 + size;
    }
    None
}

fn searchable(track: &Track) -> bool {
    !track.title.trim().is_empty() && !track.artist.trim().is_empty()
        && track.artist != "Неизвестный исполнитель" && !track.title.eq_ignore_ascii_case("Без названия")
        && track.duration.is_finite() && track.duration >= 10.0
}

/// Search is only a candidate lookup. `confirmed_lyrics` still requires an
/// exact normalized artist, title, version and a two-second recording match.
fn lookup_query(track: &Track) -> String {
    let parts = canonical_track_parts(track);
    let (artist, title) = if track.source == "soundcloud" && parts.len() > 1 { &parts[1] } else { &parts[0] };
    format!("{} {}", artist.trim(), title.trim())
}

fn searchable_title(track: &Track) -> String {
    let parts = canonical_track_parts(track);
    let title = if track.source == "soundcloud" && parts.len() > 1 { &parts[1].1 } else { &parts[0].1 };
    title.split(['(', '[']).next().unwrap_or(title).trim().to_owned()
}

fn duration_from_search(value: Option<f64>) -> f64 { value.filter(|v| v.is_finite()).unwrap_or(-1.0) }

async fn bounded_body(response: &mut reqwest::Response, limit: usize) -> Result<Vec<u8>, &'static str> {
    if response.content_length().is_some_and(|size| size > limit as u64) { return Err("response_too_large"); }
    let mut bytes = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                if bytes.len().saturating_add(chunk.len()) > limit { return Err("response_too_large"); }
                bytes.extend_from_slice(&chunk);
            }
            Ok(None) => return Ok(bytes),
            Err(_) => return Err("incomplete_response"),
        }
    }
}

fn lyrics_client() -> Result<reqwest::Client, &'static str> {
    reqwest::Client::builder().timeout(Duration::from_secs(9)).connect_timeout(Duration::from_secs(4))
        .redirect(reqwest::redirect::Policy::none()).user_agent(concat!("Pulse/", env!("CARGO_PKG_VERSION"), " (https://github.com/XxNellonxX/Pulse---Player-for-VK)"))
        .build().map_err(|_| "client")
}

async fn lrclib_search(client: &reqwest::Client, track: &Track, params: &[(String, String)]) -> Result<Option<FoundLyrics>, &'static str> {
    let mut response = client.get("https://lrclib.net/api/search").query(params).send().await.map_err(|_| "service")?;
    if !response.status().is_success() {
        return if response.status().is_client_error() && response.status().as_u16() != 429 { Ok(None) } else { Err("service") };
    }
    let bytes = bounded_body(&mut response, MAX_LOOKUP_BYTES).await?;
    let candidates: Vec<serde_json::Value> = serde_json::from_slice(&bytes).map_err(|_| "invalid_response")?;
    let mut best: Option<(FoundLyrics, u8)> = None;
    for candidate in candidates.into_iter().take(MAX_CANDIDATES) {
        let text = |key: &str| candidate.get(key).and_then(|v| v.as_str()).unwrap_or("");
        let value = LyricsResponse {
            track_name: text("trackName").to_owned(), artist_name: text("artistName").to_owned(),
            duration: duration_from_search(candidate.get("duration").and_then(|v| v.as_f64())),
            instrumental: candidate.get("instrumental").and_then(|v| v.as_bool()).unwrap_or(false),
            plain_lyrics: candidate.get("plainLyrics").and_then(|v| v.as_str()).map(str::to_owned),
            synced_lyrics: candidate.get("syncedLyrics").and_then(|v| v.as_str()).map(str::to_owned),
        };
        if let Ok((found, score)) = confirmed_found_with_score(track, &value, "lrclib") {
            if best.as_ref().is_none_or(|(_, previous)| score > *previous) { best = Some((found, score)); }
        }
    }
    Ok(best.map(|(found, _)| found))
}

async fn lrclib_lookup(track: &Track) -> Result<Option<FoundLyrics>, &'static str> {
    if !searchable(track) { return Ok(None); }
    let client = lyrics_client()?;
    let mut response = client.get("https://lrclib.net/api/get")
        .query(&[("artist_name", track.artist.clone()), ("track_name", track.title.clone()), ("duration", track.duration.round().to_string())])
        .send().await.map_err(|_| "service")?;
    if response.status().is_success() {
        let bytes = bounded_body(&mut response, MAX_RESPONSE).await?;
        let value: LyricsResponse = serde_json::from_slice(&bytes).map_err(|_| "invalid_response")?;
        if let Ok((found, _)) = confirmed_found_with_score(track, &value, "lrclib") { return Ok(Some(found)); }
    } else if !response.status().is_client_error() || response.status().as_u16() == 429 {
        return Err("service");
    }

    // LRCLIB often knows a track under a different casing, punctuation, or
    // featuring credit. Search can find those, but every candidate still has
    // to pass the exact recording/version check before it may be shown.
    let base_title = searchable_title(track);
    let mut queries: Vec<Vec<(String, String)>> = vec![
        vec![("q".into(), lookup_query(track)), ("limit".into(), "20".into())],
        vec![("track_name".into(), base_title.clone()), ("artist_name".into(), canonical_track_parts(track)[0].0.clone()), ("limit".into(), "20".into())],
    ];
    if !base_title.is_empty() && base_title != track.title.trim() {
        let artist = if track.source == "soundcloud" && canonical_track_parts(track).len() > 1 { canonical_track_parts(track)[1].0.clone() } else { track.artist.clone() };
        queries.push(vec![("q".into(), format!("{} {}", artist.trim(), base_title)), ("limit".into(), "20".into())]);
    }
    if track.source == "soundcloud" {
        queries.push(vec![("q".into(), base_title.clone()), ("limit".into(), "20".into())]);
        queries.push(vec![("track_name".into(), base_title.clone()), ("limit".into(), "20".into())]);
    }
    queries.dedup();
    for params in queries {
        if let Some(found) = lrclib_search(&client, track, &params).await? { return Ok(Some(found)); }
    }
    Ok(None)
}

fn is_credit_line(lower: &str) -> bool {
    const MARKERS: &[&str] = &[
        "作词", "作曲", "编曲", "制作人", "监制", "混音", "母带", "录音", "吉他", "贝斯", "鼓", "键盘", "和声", "出品", "发行", "策划", "统筹", "填词", "演唱", "原唱",
        "lyrics by", "composed by", "written by", "produced by", "arranged by", "mixed by", "mastered by", "music by", "word by", "recorded by", "publisher", "op :", "op:", "sp :", "sp:",
    ];
    MARKERS.iter().any(|marker| lower.starts_with(marker))
}

/// NetEase returns Chinese/English credit lines inside the timed body. Keep
/// the synced timestamps for real verses and drop production credits so the
/// lyric view does not start with metadata instead of lyrics.
fn clean_netease_lyrics(raw: &str) -> Option<(String, Option<String>)> {
    let mut plain = Vec::new();
    let mut synced = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() { continue; }
        let mut rest = trimmed;
        let mut timed = false;
        loop {
            let Some(tail) = rest.strip_prefix('[') else { break };
            let Some(end) = tail.find(']') else { break };
            if !is_lrc_tag(&tail[..end]) {
                // A leading [ar:] / [ti:] metadata tag is not part of a verse.
                if !timed && tail[..end].contains(':') { rest = ""; }
                break;
            }
            timed = true;
            rest = tail[end + 1..].trim_start();
        }
        let body = rest.trim();
        if body.is_empty() { continue; }
        let lower = body.to_lowercase();
        if lower.contains("纯音乐") && lower.contains("欣赏") { continue; }
        if is_credit_line(&lower) { continue; }
        plain.push(body.to_owned());
        if timed { synced.push(trimmed.to_owned()); }
    }
    if plain.is_empty() { return None; }
    let plain_text = plain.join("\n");
    let synced_text = if synced.is_empty() { None } else { Some(synced.join("\n")) };
    Some((plain_text, synced_text))
}

async fn netease_query_lookup(client: &reqwest::Client, track: &Track, query: &str) -> Result<Option<FoundLyrics>, &'static str> {
    let mut response = client.get("https://music.163.com/api/cloudsearch/pc")
        .query(&[("s", query), ("type", "1"), ("limit", "15")])
        .header(reqwest::header::REFERER, "https://music.163.com/")
        .send().await.map_err(|_| "service")?;
    if !response.status().is_success() {
        return if response.status().is_client_error() && response.status().as_u16() != 429 { Ok(None) } else { Err("service") };
    }
    let bytes = bounded_body(&mut response, MAX_LOOKUP_BYTES).await?;
    let value: serde_json::Value = serde_json::from_slice(&bytes).map_err(|_| "invalid_response")?;
    let songs = value.pointer("/result/songs").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let mut ranked: Vec<(u8, u64, &serde_json::Value)> = Vec::new();
    for song in songs.iter().take(MAX_CANDIDATES) {
        let Some(id) = song.get("id").and_then(|v| v.as_i64()) else { continue };
        let Ok(id) = u64::try_from(id) else { continue };
        let Some(title) = song.get("name").and_then(|v| v.as_str()) else { continue };
        let duration = song.get("dt").and_then(|v| v.as_f64()).map(|ms| ms / 1000.0).filter(|value| value.is_finite() && *value > 0.0);
        let artists: Vec<String> = song.get("ar").and_then(|v| v.as_array()).map(|items| items.iter().filter_map(|item| item.get("name").and_then(|v| v.as_str()).map(str::to_owned)).collect()).unwrap_or_default();
        if artists.is_empty() { continue; }
        let joined = artists.join(", ");
        let mut variants = vec![joined.as_str(), artists[0].as_str()];
        if !track.artist.trim().is_empty() { variants.push(track.artist.as_str()); }
        variants.sort_unstable(); variants.dedup();
        let score = variants.iter().filter_map(|artist| confirmed_metadata_score(track, title, artist, duration, false).ok()).max();
        if let Some(score) = score { ranked.push((score, id, song)); }
    }
    ranked.sort_by(|left, right| right.0.cmp(&left.0));
    for (_, id, _) in ranked.into_iter().take(MAX_NETEASE_FETCHES) {
        let url = format!("https://music.163.com/api/song/lyric?id={id}&lv=-1&kv=-1&tv=-1");
        let mut lyric_response = client.get(&url).header(reqwest::header::REFERER, "https://music.163.com/").send().await.map_err(|_| "service")?;
        if !lyric_response.status().is_success() { continue; }
        let lyric_bytes = bounded_body(&mut lyric_response, MAX_RESPONSE).await?;
        let Ok(lyric_value) = serde_json::from_slice::<serde_json::Value>(&lyric_bytes) else { continue };
        let Some(raw) = lyric_value.pointer("/lrc/lyric").and_then(|v| v.as_str()) else { continue };
        let Some((plain, synced)) = clean_netease_lyrics(raw) else { continue };
        let synced = synced.filter(|text| has_lrc_tags(text));
        if plain.len() > MAX_RESPONSE || synced.as_ref().is_some_and(|text| text.len() > MAX_RESPONSE) { continue; }
        return Ok(Some(FoundLyrics { text: plain, synced, provider: "netease" }));
    }
    Ok(None)
}

async fn netease_lookup(track: &Track) -> Result<Option<FoundLyrics>, &'static str> {
    if !searchable(track) { return Ok(None); }
    let client = lyrics_client()?;
    let mut queries = vec![lookup_query(track), searchable_title(track)];
    queries.retain(|query| !query.trim().is_empty());
    queries.dedup();
    for query in queries {
        if let Some(found) = netease_query_lookup(&client, track, &query).await? { return Ok(Some(found)); }
    }
    Ok(None)
}

fn lyrics_search_pairs(track: &Track) -> Vec<(String, String)> {
    let parts = canonical_track_parts(track);
    let mut ordered = Vec::new();
    if track.source == "soundcloud" && parts.len() > 1 {
        ordered.push(parts[1].clone());
    }
    ordered.extend(parts);
    let mut unique: Vec<(String, String)> = Vec::new();
    for (artist, title) in ordered {
        if artist.trim().is_empty() || title.trim().is_empty() { continue; }
        if !unique.iter().any(|(known_artist, known_title)| normalized(known_artist) == normalized(&artist) && normalized(known_title) == normalized(&title)) {
            unique.push((artist, title));
        }
    }
    unique
}

fn clean_web_lyrics(raw: &str) -> Option<String> {
    let decoded = raw
        .replace("\r\n", "\n").replace('\r', "\n")
        .replace("&amp;", "&").replace("&#39;", "'").replace("&quot;", "\"")
        .replace("&lt;", "<").replace("&gt;", ">");
    let mut lines: Vec<&str> = Vec::new();
    for line in decoded.lines() {
        let line = line.trim_end();
        if line.trim().is_empty() && lines.last().is_some_and(|previous| previous.trim().is_empty()) { continue; }
        lines.push(line);
    }
    let text = lines.join("\n").trim().trim_start_matches('\u{feff}').trim().to_owned();
    if text.len() < 40 || text.len() > MAX_RESPONSE { return None; }
    if text.split_whitespace().count() < 8 { return None; }
    if text.to_ascii_lowercase().starts_with("<!doctype") || text.to_ascii_lowercase().starts_with("<html") { return None; }
    Some(text)
}

async fn lyrics_json(client: &reqwest::Client, url: Url, limit: usize) -> Result<Option<serde_json::Value>, &'static str> {
    let mut response = client.get(url).send().await.map_err(|_| "service")?;
    let status = response.status();
    if status.as_u16() == 404 || (status.is_client_error() && status.as_u16() != 429) { return Ok(None); }
    if !status.is_success() { return Err("service"); }
    let bytes = bounded_body(&mut response, limit).await?;
    serde_json::from_slice(&bytes).map(Some).map_err(|_| "invalid_response")
}

async fn lyricsovh_text(client: &reqwest::Client, artist: &str, title: &str) -> Result<Option<String>, &'static str> {
    let mut url = Url::parse("https://api.lyrics.ovh/").map_err(|_| "invalid_url")?;
    {
        let mut segments = url.path_segments_mut().map_err(|_| "invalid_url")?;
        segments.push("v1").push(artist).push(title);
    }
    let Some(value) = lyrics_json(client, url, MAX_RESPONSE.saturating_add(8 * 1024)).await? else { return Ok(None); };
    Ok(value.get("lyrics").and_then(|value| value.as_str()).and_then(clean_web_lyrics))
}

async fn lyricsovh_lookup(track: &Track) -> Result<Option<FoundLyrics>, &'static str> {
    let client = lyrics_client()?;
    let mut fetches = 0usize;
    for (artist, title) in lyrics_search_pairs(track).into_iter().take(MAX_WEB_FETCHES) {
        if confirmed_metadata_score(track, &title, &artist, None, false).is_err() { continue; }
        fetches += 1;
        if let Some(text) = lyricsovh_text(&client, &artist, &title).await? {
            return Ok(Some(FoundLyrics { text, synced: None, provider: "lyricsovh" }));
        }
    }
    // SoundCloud uploads often hide the performer in the title or use an
    // uploader account. Ask Lyrics.ovh for title matches and confirm each
    // returned candidate before requesting its text.
    if track.source == "soundcloud" && fetches < MAX_WEB_FETCHES {
        let query = searchable_title(track);
        let mut url = Url::parse("https://api.lyrics.ovh/").map_err(|_| "invalid_url")?;
        {
            let mut segments = url.path_segments_mut().map_err(|_| "invalid_url")?;
            segments.push("suggest").push(&query);
        }
        if let Some(value) = lyrics_json(&client, url, MAX_LOOKUP_BYTES).await? {
            let mut candidates: Vec<(u8, String, String)> = Vec::new();
            if let Some(items) = value.get("data").and_then(|value| value.as_array()) {
                for item in items.iter().take(MAX_CANDIDATES) {
                    let title = item.get("title").and_then(|value| value.as_str()).unwrap_or("");
                    let artist = item.pointer("/artist/name").and_then(|value| value.as_str()).unwrap_or("");
                    let duration = item.get("duration").and_then(|value| value.as_f64()).filter(|value| value.is_finite() && *value > 0.0);
                    if let Ok(score) = confirmed_metadata_score(track, title, artist, duration, false) {
                        candidates.push((score, artist.to_owned(), title.to_owned()));
                    }
                }
            }
            candidates.sort_by(|left, right| right.0.cmp(&left.0));
            for (_, artist, title) in candidates.into_iter().take(MAX_WEB_FETCHES - fetches) {
                if let Some(text) = lyricsovh_text(&client, &artist, &title).await? {
                    return Ok(Some(FoundLyrics { text, synced: None, provider: "lyricsovh" }));
                }
            }
        }
    }
    Ok(None)
}

async fn popcat_lookup(track: &Track) -> Result<Option<FoundLyrics>, &'static str> {
    let client = lyrics_client()?;
    let mut queries: Vec<String> = lyrics_search_pairs(track).into_iter().map(|(artist, title)| format!("{} {}", artist.trim(), title.trim())).collect();
    if track.source == "soundcloud" {
        let title = searchable_title(track);
        if !title.is_empty() && !queries.iter().any(|query| normalized(query) == normalized(&title)) { queries.push(title); }
    }
    queries.dedup();
    for query in queries.into_iter().take(MAX_WEB_FETCHES) {
        let mut url = Url::parse("https://api.popcat.xyz/lyrics").map_err(|_| "invalid_url")?;
        url.query_pairs_mut().append_pair("song", &query);
        let Some(value) = lyrics_json(&client, url, MAX_RESPONSE.saturating_add(8 * 1024)).await? else { continue; };
        if let Some(found) = popcat_found(track, &value) { return Ok(Some(found)); }
    }
    Ok(None)
}

fn popcat_found(track: &Track, value: &serde_json::Value) -> Option<FoundLyrics> {
    let title = value.get("title").and_then(|value| value.as_str()).unwrap_or("");
    let artist = value.get("artist").and_then(|value| value.as_str()).unwrap_or("");
    let raw = value.get("lyrics").and_then(|value| value.as_str())?;
    confirmed_metadata_score(track, title, artist, None, false).ok()?;
    clean_web_lyrics(raw).map(|text| FoundLyrics { text, synced: None, provider: "popcat" })
}

async fn lookup_found(track: &Track) -> Result<Option<FoundLyrics>, &'static str> {
    if !searchable(track) { return Ok(None); }
    // All four providers now race in parallel. LRCLIB gets a short head start
    // so a fast synced match still wins, while slow or unreachable providers
    // no longer add their timeouts one after another. The first confirmed
    // lyrics response is returned immediately and the rest are cancelled.
    type Outcome = Result<Result<Option<FoundLyrics>, &'static str>, tokio::time::error::Elapsed>;
    let (sender, mut receiver) = tokio::sync::mpsc::unbounded_channel::<Outcome>();
    let first_track = track.clone(); let first_sender = sender.clone();
    tokio::spawn(async move {
        let outcome = tokio::time::timeout(Duration::from_secs(6), lrclib_lookup(&first_track)).await;
        let _ = first_sender.send(outcome);
    });
    let second_track = track.clone(); let second_sender = sender.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(350)).await;
        let outcome = tokio::time::timeout(Duration::from_secs(5), netease_lookup(&second_track)).await;
        let _ = second_sender.send(outcome);
    });
    let third_track = track.clone(); let third_sender = sender.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(350)).await;
        let outcome = tokio::time::timeout(Duration::from_secs(4), popcat_lookup(&third_track)).await;
        let _ = third_sender.send(outcome);
    });
    let fourth_track = track.clone(); let fourth_sender = sender.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(500)).await;
        let outcome = tokio::time::timeout(Duration::from_secs(3), lyricsovh_lookup(&fourth_track)).await;
        let _ = fourth_sender.send(outcome);
    });
    drop(sender);
    let mut responsive = false;
    while let Some(outcome) = receiver.recv().await {
        match outcome {
            Ok(Ok(Some(found))) => return Ok(Some(found)),
            Ok(Ok(None)) => responsive = true,
            _ => {}
        }
    }
    if responsive { Ok(None) } else { Err("service") }
}

async fn lookup_text(track: &Track) -> Result<Option<String>, String> {
    lookup_found(track).await.map(|found| found.map(|item| item.text)).map_err(|_| "Сервис текстов временно недоступен.".into())
}

async fn lookup(track: &Track) -> Result<Analysis, String> {
    Ok(lookup_text(track).await?.as_deref().map(classify_lyrics).unwrap_or_else(|| unknown("no_lyrics")))
}

#[tauri::command]
pub async fn get_track_lyrics(app: AppHandle, id: String) -> Result<LyricsResult, String> {
    let track = app.state::<AppState>().state.lock().unwrap().tracks.iter().find(|v| v.id == id).cloned().ok_or("Трек больше не в библиотеке.")?;
    let local_path = app.state::<AppState>().media.lock().unwrap().get(&id).cloned();
    let embedded = if track.source == "local" { if let Some(path) = local_path { tauri::async_runtime::spawn_blocking(move || embedded_lyrics(&path)).await.ok().flatten() } else { None } } else { None };
    let (text, synced, source) = if let Some(embedded) = embedded {
        let timed = has_lrc_tags(&embedded);
        let plain = if timed { strip_lrc_tags(&embedded) } else { embedded.clone() };
        (Some(plain), timed.then_some(embedded), "embedded".to_owned())
    } else {
        let cached = {
            let managed = app.state::<LanguageState>();
            let mut entries = managed.lyrics.lock().unwrap();
            load_lyrics_cache(&app, &mut entries);
            entries.get(&track.id).filter(|entry| entry.valid_for(&track)).map(|entry| (entry.text.clone(), entry.synced.clone(), entry.provider.clone()))
        };
        if let Some((text, synced, source)) = cached { (Some(text), synced, source) }
        else {
            match lookup_found(&track).await {
                Ok(Some(found)) => {
                    if found.stored_bytes() <= LYRICS_CACHE_ENTRY {
                        let managed = app.state::<LanguageState>();
                        let _writing = managed.lyrics_io.lock().unwrap();
                        let mut entries = managed.lyrics.lock().unwrap();
                        load_lyrics_cache(&app, &mut entries);
                        let cached = CachedLyrics { title: track.title.clone(), artist: track.artist.clone(), duration: track.duration, source: track.source.clone(), version: track.version.clone(), text: found.text.clone(), synced: found.synced.clone(), provider: found.provider.into(), cached_at: now() };
                        entries.retain(|key, entry| *key != track.id && now() - entry.cached_at < LYRICS_CACHE_LIFETIME as i64);
                        entries.insert(track.id.clone(), cached);
                        save_lyrics_cache(&app, &entries);
                    }
                    (Some(found.text), found.synced, found.provider.to_owned())
                }
                Ok(None) => (None, None, "lrclib".to_owned()),
                Err(_) => return Err("Сервис текстов временно недоступен.".into()),
            }
        }
    };
    // A slow provider response must never be displayed for a renamed or
    // replaced recording after the user changes the library meanwhile.
    let unchanged = app.state::<AppState>().state.lock().unwrap().tracks.iter().any(|current| {
        current.id == track.id && current.source == track.source && current.title == track.title
            && current.artist == track.artist && current.duration == track.duration && current.version == track.version
    });
    if !unchanged { return Err("Трек изменился во время загрузки текста.".into()); }
    Ok(LyricsResult { track_id: track.id, title: track.title, artist: track.artist, reason: if text.is_none() { Some("no_lyrics".into()) } else { None }, text, synced, source })
}

#[tauri::command]
pub async fn analyze_track_language(app: AppHandle, id: String, force: Option<bool>) -> Result<LanguageResult, String> {
    let managed = app.state::<LanguageState>();
    // One tiny lookup at a time, independently from all playback networking.
    let mut request = managed.request.lock().await;
    let track = app.state::<AppState>().state.lock().unwrap().tracks.iter().find(|v| v.id == id).cloned().ok_or("Трек больше не в библиотеке.")?;
    {
        let mut cache = managed.cache.lock().unwrap(); ensure_cache(&app, &mut cache);
        if let Some(value) = cache.as_ref().unwrap().get(&id).filter(|v| v.matches(&track)) {
            if force != Some(true) && (value.language != "unknown" || now() - value.language_checked_at < RETRY_AFTER) { return Ok(value.clone()); }
        }
    }
    if let Some(last) = *request { let delay = Duration::from_secs(1).saturating_sub(last.elapsed()); if !delay.is_zero() { tokio::time::sleep(delay).await; } }
    *request = Some(Instant::now());
    let local_path = app.state::<AppState>().media.lock().unwrap().get(&id).cloned();
    let embedded = if track.source == "local" {
        if let Some(path) = local_path { tauri::async_runtime::spawn_blocking(move || embedded_lyrics(&path)).await.ok().flatten() } else { None }
    } else { None };
    let analysis = if let Some(text) = embedded { classify_lyrics(&text) } else { lookup(&track).await? };
    let result = LanguageResult::from_analysis(&track, analysis);
    // Never attach a slow response to a renamed, removed or replaced track.
    let shared = app.state::<AppState>();
    let state = shared.state.lock().unwrap();
    if !state.tracks.iter().any(|v| result.matches(v)) { return Err("Трек изменился во время анализа.".into()); }
    let ids: std::collections::HashSet<_> = state.tracks.iter().map(|v| v.id.clone()).collect();
    drop(state);
    let mut cache = managed.cache.lock().unwrap(); ensure_cache(&app, &mut cache);
    let entries = cache.as_mut().unwrap(); entries.retain(|key, _| ids.contains(key)); entries.insert(id, result.clone());
    // Keep the sidecar bounded even for a huge catalogue with long metadata.
    // Eviction is oldest-first and never stores the complete lyric.
    let mut oldest: Vec<_> = entries.iter().map(|(key, value)| (value.language_checked_at, key.clone())).collect(); oldest.sort();
    let mut bytes: usize = entries.iter().map(|(key, value)| serde_json::to_vec(&(key, value)).map(|v| v.len() + 4).unwrap_or(MAX_CACHE_BYTES)).sum();
    for (_, key) in oldest {
        if bytes < MAX_CACHE_BYTES - 1024 { break; }
        if let Some(value) = entries.remove(&key) { bytes = bytes.saturating_sub(serde_json::to_vec(&(&key, value)).map(|v| v.len() + 4).unwrap_or(0)); }
    }
    crate::write_json(&data_dir(&app).join("track-languages.json"), &Cache { version: CACHE_VERSION, entries: entries.clone() }, false)?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn track() -> Track { Track { id: "test".into(), title: "Song (Live)".into(), artist: "An Artist".into(), duration: 200., source: "vk".into(), ..Track::default() } }
    fn lyrics() -> LyricsResponse { LyricsResponse { track_name: "Song (Live)".into(), artist_name: "An Artist".into(), duration: 201., instrumental: false, plain_lyrics: Some("text".into()), synced_lyrics: None } }
    #[test] fn provider_requires_recording_and_duration_match() {
        let t=track(); let mut l=lyrics(); assert_eq!(confirmed_lyrics(&t,&l),Ok("text"));
        l.track_name="Song".into(); assert_eq!(confirmed_lyrics(&t,&l),Err("metadata_mismatch")); l=lyrics();
        l.artist_name="Cover Artist".into(); assert!(confirmed_lyrics(&t,&l).is_err()); l=lyrics();
        l.duration=205.; assert!(confirmed_lyrics(&t,&l).is_err()); l=lyrics(); l.instrumental=true;
        assert_eq!(confirmed_lyrics(&t,&l),Err("instrumental"));
    }
    #[test] fn cache_is_invalidated_by_identity_changes() {
        let t=track(); let r=LanguageResult::from_analysis(&t,unknown("no_lyrics")); assert!(r.matches(&t));
        let mut changed=t.clone(); changed.title="Song".into(); assert!(!r.matches(&changed));
        changed=t.clone(); changed.duration=300.; assert!(!r.matches(&changed));
        changed=t; changed.version=Some("Remix".into()); assert!(!r.matches(&changed));
    }
    #[test] fn punctuation_featuring_and_exact_credit_aliases_are_supported() {
        let mut t=track(); let mut l=lyrics();
        t.title="Song (feat. Guest)".into(); l.track_name="Song [ft Guest]".into(); assert_eq!(confirmed_lyrics(&t,&l),Ok("text"));
        l.track_name="Song".into(); assert_eq!(confirmed_lyrics(&t,&l),Ok("text"));
        t.title="Song".into(); t.artist="Artist & Other".into(); l.artist_name="Artist and Other".into(); assert_eq!(confirmed_lyrics(&t,&l),Err("metadata_mismatch"));
        l.artist_name="Other & Artist".into(); assert_eq!(confirmed_lyrics(&t,&l),Err("metadata_mismatch"));
        l.artist_name="Artist & Other".into(); assert_eq!(confirmed_lyrics(&t,&l),Ok("text"));
        l.artist_name="Artist".into(); assert_eq!(confirmed_lyrics(&t,&l),Err("metadata_mismatch"));
    }
    #[test] fn remixes_never_borrow_the_original_lyrics() {
        let mut t=track(); let mut l=lyrics();
        t.title="Song".into(); t.version=None; l.track_name="Song (Remix)".into(); assert!(confirmed_lyrics(&t,&l).is_err());
        t.title="Song (Remix)".into(); l.track_name="Song (Remix)".into(); assert_eq!(confirmed_lyrics(&t,&l),Ok("text"));
        t.title="Song (feat. Guest)".into(); t.version=None; l.track_name="Song".into(); assert_eq!(confirmed_lyrics(&t,&l),Ok("text"));
    }
    #[test] fn small_cache_is_bound_to_this_recording_and_expires() {
        let t=track(); let mut entry=CachedLyrics { title:t.title.clone(), artist:t.artist.clone(), duration:t.duration, source:t.source.clone(), version:t.version.clone(), text:"text".into(), synced:None, provider:"lrclib".into(), cached_at:now() };
        assert!(entry.valid_for(&t)); let mut changed=t.clone(); changed.duration=300.; assert!(!entry.valid_for(&changed));
        entry.text="x".repeat(LYRICS_CACHE_ENTRY+1); assert!(!entry.valid_for(&t)); entry.text="text".into(); entry.cached_at=0; assert!(!entry.valid_for(&t));
    }
    #[test] fn qualifiers_require_word_boundaries_and_cache_rejects_contradictions() {
        let mut t=track(); let mut l=lyrics(); t.title="Alive".into(); l.track_name="Alive".into(); t.version=Some("Live".into());
        assert_eq!(confirmed_lyrics(&t,&l),Err("version_unconfirmed"));
        let mut r=LanguageResult::from_analysis(&t,unknown("no_lyrics")); r.language="en".into(); r.language_english_share=Some(0.0);
        assert!(!r.matches(&t)); r.language_reason="lyrics_threshold".into(); r.language_confidence=0.9; r.language_english_share=Some(0.8); assert!(r.matches(&t));
    }
    #[test] fn found_lyrics_keep_synced_body_and_replace_a_short_plain_placeholder() {
        let t=track(); let mut l=lyrics();
        l.plain_lyrics=Some("text".into());
        l.synced_lyrics=Some("[00:01.00] First real line\n[00:05.50] Second real line with words".into());
        let found=confirmed_found(&t,&l,"lrclib").unwrap();
        assert_eq!(found.provider,"lrclib");
        assert_eq!(found.synced.as_deref(),Some("[00:01.00] First real line\n[00:05.50] Second real line with words"));
        assert_eq!(found.text,"First real line\nSecond real line with words");
        l.plain_lyrics=None; let found=confirmed_found(&t,&l,"lrclib").unwrap();
        assert_eq!(found.text,"First real line\nSecond real line with words");
        l.synced_lyrics=Some(format!("[00:01.00] {}","x".repeat(MAX_RESPONSE)));
        assert_eq!(confirmed_found(&t,&l,"lrclib").unwrap_err(),"lyrics_too_large");
    }
    #[test] fn lrc_helpers_accept_common_fractions_and_keep_real_brackets() {
        let text="[ar:Artist]\n[00:01] One\n[00:02.5] Two [live]\n[00:03.250][00:10.00] Repeat";
        assert!(has_lrc_tags(text));
        assert_eq!(strip_lrc_tags(text),"One\nTwo [live]\nRepeat");
        assert!(!has_lrc_tags("Plain [verse] text"));
        assert_eq!(strip_lrc_tags("Plain [verse] text"),"Plain [verse] text");
    }
    #[test] fn netease_cache_accepts_synced_yandex_entries_and_old_entries_without_synced() {
        let t=track(); let mut entry=CachedLyrics { title:t.title.clone(), artist:t.artist.clone(), duration:t.duration, source:"yandex".into(), version:None, text:"line one".into(), synced:Some("[00:01.00] line one".into()), provider:"netease".into(), cached_at:now() };
        let mut yandex=t.clone(); yandex.source="yandex".into(); assert!(entry.valid_for(&yandex));
        let old: CachedLyrics = serde_json::from_str(&format!(r#"{{"title":"{}","artist":"{}","duration":200.0,"source":"vk","version":null,"text":"text","provider":"lrclib","cachedAt":{}}}"#, t.title, t.artist, now())).unwrap();
        assert!(old.synced.is_none()); assert!(old.valid_for(&t));
        entry.synced=Some("x".repeat(LYRICS_CACHE_ENTRY)); assert!(!entry.valid_for(&yandex));
    }
    #[test] fn netease_cleaner_drops_credits_metadata_and_instrumental_markers() {
        let raw="[ar:Singer]\n[00:01.00] 作词 : Someone\n[00:02.00] 作曲 : Someone\n[00:03.50] Первая строка\n[00:07.25] Вторая строка\n[00:10.00] Lyrics by Someone";
        let (plain,synced)=clean_netease_lyrics(raw).unwrap();
        assert_eq!(plain,"Первая строка\nВторая строка");
        assert_eq!(synced.as_deref(),Some("[00:03.50] Первая строка\n[00:07.25] Вторая строка"));
        assert!(clean_netease_lyrics("[00:01.00] 纯音乐，请欣赏").is_none());
        assert!(clean_netease_lyrics("[00:01.00] 作词 : Someone").is_none());
    }
    #[test] fn soundcloud_same_title_can_use_canonical_artist_and_relaxed_uploader() {
        let mut t=track(); t.source="soundcloud".into(); t.title="Blinding Lights".into(); t.artist="Popular Uploads".into(); t.duration=200.; t.version=None;
        let mut l=lyrics(); l.track_name="Blinding Lights".into(); l.artist_name="The Weeknd".into(); l.duration=200.4;
        assert_eq!(confirmed_lyrics(&t,&l),Ok("text"));
        l.duration=210.; assert_eq!(confirmed_lyrics(&t,&l),Err("metadata_mismatch")); l.duration=200.4;
        l.track_name="Blinding Lights (Remix)".into(); assert_eq!(confirmed_lyrics(&t,&l),Err("version_unconfirmed"));
        l.track_name="Blinding Lights".into(); t.title="Home".into(); t.artist="Uploads".into(); l.track_name="Home".into(); l.duration=200.;
        assert_eq!(confirmed_lyrics(&t,&l),Err("metadata_mismatch"),"a short ambiguous title still requires the artist or duration evidence");

        let mut titled=track(); titled.source="soundcloud".into(); titled.title="The Weeknd - Blinding Lights".into(); titled.artist="Repost Account".into(); titled.duration=200.; titled.version=None;
        let mut canonical=lyrics(); canonical.track_name="Blinding Lights".into(); canonical.artist_name="The Weeknd".into(); canonical.duration=199.8;
        assert_eq!(confirmed_lyrics(&titled,&canonical),Ok("text"));
        assert_eq!(canonical_track_parts(&titled)[1],("The Weeknd".into(),"Blinding Lights".into()));
        assert_eq!(lookup_query(&titled),"The Weeknd Blinding Lights");
        assert_eq!(searchable_title(&titled),"Blinding Lights");
        assert_eq!(lyrics_search_pairs(&titled)[0],("The Weeknd".into(),"Blinding Lights".into()));

        let mut vk=track(); vk.title="Blinding Lights".into(); vk.artist="Popular Uploads".into(); vk.duration=200.;
        let mut strict=lyrics(); strict.track_name="Blinding Lights".into(); strict.artist_name="The Weeknd".into(); strict.duration=200.;
        assert_eq!(confirmed_lyrics(&vk,&strict),Err("metadata_mismatch"),"relaxed SoundCloud matching must not weaken VK matching");
    }
    #[test] fn text_only_provider_matches_confirmed_recording_and_rejects_wrong_versions() {
        let mut t=track(); t.title="Blinding Lights".into(); t.artist="The Weeknd".into(); t.duration=200.; t.version=None;
        assert_eq!(confirmed_metadata_score(&t,"Blinding Lights","The Weeknd",None,false),Ok(75));
        assert!(confirmed_metadata_score(&t,"Blinding Lights","Another Artist",None,false).is_err());
        assert!(confirmed_metadata_score(&t,"Blinding Lights (Remix)","The Weeknd",None,false).is_err());
        let mut sc=t.clone(); sc.source="soundcloud".into(); sc.artist="Uploads".into();
        assert_eq!(confirmed_metadata_score(&sc,"Blinding Lights","The Weeknd",None,false),Ok(45));

        let body="I have been on my own for long enough\nMaybe you can show me how to love again";
        let popcat=serde_json::json!({"title":"The Weeknd - Blinding Lights","artist":"The Weeknd","lyrics":body});
        let found=popcat_found(&t,&popcat).expect("matching web candidate");
        assert_eq!(found.provider,"popcat"); assert_eq!(found.synced,None); assert_eq!(found.text,body);
        let remix=serde_json::json!({"title":"Blinding Lights (Remix)","artist":"The Weeknd","lyrics":body});
        assert!(popcat_found(&t,&remix).is_none());
        let text=clean_web_lyrics("  First line &amp; more\r\n\r\nSecond line with enough words for a real lyric body\r\n  ").unwrap();
        assert_eq!(text,"First line & more\n\nSecond line with enough words for a real lyric body");
        assert!(clean_web_lyrics("short").is_none());
        assert!(clean_web_lyrics("<!doctype html><html>this is not lyrics at all</html>").is_none());
    }
    #[test] fn lyrics_cache_accepts_web_providers_and_rejects_unknown_ones() {
        let t=track();
        for provider in ["lrclib","netease","lyricsovh","popcat"] {
            let entry=CachedLyrics { title:t.title.clone(), artist:t.artist.clone(), duration:t.duration, source:t.source.clone(), version:t.version.clone(), text:"a full lyric body".into(), synced:None, provider:provider.into(), cached_at:now() };
            assert!(entry.valid_for(&t),"provider {provider} must be restorable");
        }
        let unknown=CachedLyrics { title:t.title.clone(), artist:t.artist.clone(), duration:t.duration, source:t.source.clone(), version:t.version.clone(), text:"a full lyric body".into(), synced:None, provider:"untrusted".into(), cached_at:now() };
        assert!(!unknown.valid_for(&t));
    }
    #[test]
    #[ignore = "live read-only lyrics provider smoke; requires network"]
    fn live_lyrics_smoke_lrclib_and_netease() {
        tauri::async_runtime::block_on(async {
            let track = Track { id: "live".into(), title: "Blinding Lights".into(), artist: "The Weeknd".into(), duration: 200., source: "vk".into(), ..Track::default() };
            let lrclib = lrclib_lookup(&track).await.expect("lrclib request").expect("confirmed lrclib lyrics");
            assert_eq!(lrclib.provider, "lrclib"); assert!(lrclib.synced.is_some()); assert!(lrclib.text.len() > 200);
            let netease = netease_lookup(&track).await.expect("netease request").expect("confirmed netease lyrics");
            assert_eq!(netease.provider, "netease"); assert!(netease.text.len() > 100);
        });
    }
    #[test]
    #[ignore = "live read-only SoundCloud same-title lyrics smoke; requires network"]
    fn live_lyrics_smoke_soundcloud_same_title() {
        tauri::async_runtime::block_on(async {
            let track = Track { id: "live-sc".into(), title: "Blinding Lights".into(), artist: "Popular Uploads".into(), duration: 200., source: "soundcloud".into(), ..Track::default() };
            let found = lookup_found(&track).await.expect("lyrics lookup").expect("same-title SoundCloud lyrics");
            assert_eq!(found.provider, "lrclib"); assert!(found.synced.is_some()); assert!(found.text.len() > 200);
        });
    }
    #[test]
    #[ignore = "live read-only web lyrics fallback smoke; requires network"]
    fn live_lyrics_smoke_popcat_web_fallback() {
        tauri::async_runtime::block_on(async {
            let track = Track { id: "live-web".into(), title: "Blinding Lights".into(), artist: "The Weeknd".into(), duration: 200., source: "vk".into(), ..Track::default() };
            let found = popcat_lookup(&track).await.expect("popcat request").expect("confirmed popcat lyrics");
            assert_eq!(found.provider, "popcat"); assert!(found.text.len() > 200);
        });
    }
}
