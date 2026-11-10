//! Verified lyrics lookup and compact, recording-bound language evidence.
//! No complete lyrics, account credentials, or remote audio URLs are persisted.
use crate::{data_dir, now, track_language_classifier::{classify_lyrics, Analysis}, AppState, PersistedState, Track};
use lofty::{prelude::TaggedFileExt, probe::Probe, tag::ItemKey};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, sync::Mutex, time::{Duration, Instant}};
use std::io::Read;
use tauri::{AppHandle, Manager};

const MAX_RESPONSE: usize = 512 * 1024;
const RETRY_AFTER: i64 = 7 * 24 * 60 * 60 * 1000;
const CACHE_VERSION: u32 = 1;
const MAX_CACHE_BYTES: usize = 8 * 1024 * 1024;

#[derive(Default)]
pub struct LanguageState {
    cache: Mutex<Option<BTreeMap<String, LanguageResult>>>,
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
pub struct LyricsResult { pub track_id: String, pub title: String, pub artist: String, pub text: Option<String>, pub source: String, pub reason: Option<String> }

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
fn confirmed_lyrics<'a>(track: &Track, value: &'a LyricsResponse) -> Result<&'a str, &'static str> {
    // Do not drop remix/live/version qualifiers: those can change the language.
    if normalized(&track.title) != normalized(&value.track_name) || normalized(&track.artist) != normalized(&value.artist_name)
        || !value.duration.is_finite() || (track.duration - value.duration).abs() > 2.0 {
        return Err("metadata_mismatch");
    }
    if let Some(version) = track.version.as_ref().filter(|v| !v.trim().is_empty()) {
        let title = format!(" {} ", normalized(&value.track_name));
        let qualifier = format!(" {} ", normalized(version));
        if qualifier.trim().is_empty() || !title.contains(&qualifier) { return Err("version_unconfirmed"); }
    }
    if value.instrumental { return Err("instrumental"); }
    let plain = value.plain_lyrics.as_deref().filter(|v| !v.trim().is_empty());
    let synced = value.synced_lyrics.as_deref().filter(|v| !v.trim().is_empty());
    // Providers occasionally return a five-character placeholder in
    // plainLyrics while syncedLyrics contains the actual body. Prefer the
    // longer bounded representation so language detection sees real text.
    match (plain, synced) {
        (Some(a), Some(b)) => Some(if b.len() > a.len() { b } else { a }),
        (Some(a), None) | (None, Some(a)) => Some(a),
        (None, None) => None,
    }.ok_or("no_lyrics")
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

async fn lookup_text(track: &Track) -> Result<Option<String>, String> {
    if track.title.trim().is_empty() || track.artist.trim().is_empty() || track.artist == "Неизвестный исполнитель"
        || !track.duration.is_finite() || track.duration < 10.0 { return Ok(None); }
    let client = reqwest::Client::builder().timeout(Duration::from_secs(9)).connect_timeout(Duration::from_secs(4))
        .redirect(reqwest::redirect::Policy::none()).user_agent("Pulse/0.5.3 (https://github.com/XxNellonxX/Pulse---Player-for-VK)")
        .build().map_err(|_| "Не удалось подготовить поиск текста.")?;
    let mut response = client.get("https://lrclib.net/api/get")
        .query(&[("artist_name", track.artist.clone()), ("track_name", track.title.clone()), ("duration", track.duration.round().to_string())])
        .send().await.map_err(|_| "Сервис текстов временно недоступен.")?;
    if response.status() == reqwest::StatusCode::NOT_FOUND { return Ok(None); }
    if !response.status().is_success() { return Err("Сервис текстов временно недоступен.".into()); }
    if response.content_length().is_some_and(|size| size > MAX_RESPONSE as u64) { return Ok(None); }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "Не удалось получить текст песни.")? {
        if bytes.len() + chunk.len() > MAX_RESPONSE { return Ok(None); }
        bytes.extend_from_slice(&chunk);
    }
    let value: LyricsResponse = serde_json::from_slice(&bytes).map_err(|_| "Сервис текстов вернул неполный ответ.")?;
    Ok(confirmed_lyrics(track, &value).ok().map(str::to_owned))
}

async fn lookup(track: &Track) -> Result<Analysis, String> {
    let text = lookup_text(track).await?;
    Ok(text.as_deref().map(classify_lyrics).unwrap_or_else(|| unknown("no_lyrics")))
}

#[tauri::command]
pub async fn get_track_lyrics(app: AppHandle, id: String) -> Result<LyricsResult, String> {
    let track = app.state::<AppState>().state.lock().unwrap().tracks.iter().find(|v| v.id == id).cloned().ok_or("Трек больше не в библиотеке.")?;
    let local_path = app.state::<AppState>().media.lock().unwrap().get(&id).cloned();
    let embedded = if track.source == "local" { if let Some(path) = local_path { tauri::async_runtime::spawn_blocking(move || embedded_lyrics(&path)).await.ok().flatten() } else { None } } else { None };
    let source = if embedded.is_some() { "embedded" } else { "lrclib" };
    let text = if embedded.is_some() { embedded } else { lookup_text(&track).await? };
    // A slow provider response must never be displayed for a renamed or
    // replaced recording after the user changes the library meanwhile.
    let unchanged = app.state::<AppState>().state.lock().unwrap().tracks.iter().any(|current| {
        current.id == track.id && current.source == track.source && current.title == track.title
            && current.artist == track.artist && current.duration == track.duration && current.version == track.version
    });
    if !unchanged { return Err("Трек изменился во время загрузки текста.".into()); }
    Ok(LyricsResult { track_id: track.id, title: track.title, artist: track.artist, reason: if text.is_none() { Some("no_lyrics".into()) } else { None }, text, source: source.into() })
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
    #[test] fn qualifiers_require_word_boundaries_and_cache_rejects_contradictions() {
        let mut t=track(); let mut l=lyrics(); t.title="Alive".into(); l.track_name="Alive".into(); t.version=Some("Live".into());
        assert_eq!(confirmed_lyrics(&t,&l),Err("version_unconfirmed"));
        let mut r=LanguageResult::from_analysis(&t,unknown("no_lyrics")); r.language="en".into(); r.language_english_share=Some(0.0);
        assert!(!r.matches(&t)); r.language_reason="lyrics_threshold".into(); r.language_confidence=0.9; r.language_english_share=Some(0.8); assert!(r.matches(&t));
    }
}
