//! Yandex Music search and playback through the first-party web player's
//! own public resources in an isolated persistent WebView. No credentials
//! are extracted or copied into Pulse.
use serde_json::{json, Value};
use std::{sync::atomic::{AtomicU64, Ordering}, time::Duration};
use tauri::{AppHandle, Manager};
use url::Url;

const SCRIPT: &str = include_str!("yandex_player.js");
const MAX_ITEMS: usize = 50;
static GENERATION: AtomicU64 = AtomicU64::new(0);

fn numeric(value: &str) -> bool {
    !value.is_empty() && value.len() <= 19 && value.bytes().all(|b| b.is_ascii_digit())
}

fn allowed_artwork(value: &str) -> bool {
    Url::parse(value).is_ok_and(|url| {
        url.scheme() == "https" && url.username().is_empty() && url.password().is_none()
            && url.port_or_known_default() == Some(443)
            && url.host_str().is_some_and(|host| host.ends_with(".yandex.net") || host == "yandex.net" || host.ends_with(".yandex.ru") || host == "yandex.ru")
    })
}

fn allowed_stream(value: &str) -> bool {
    Url::parse(value).is_ok_and(|url| {
        url.scheme() == "https" && url.username().is_empty() && url.password().is_none()
            && url.port_or_known_default() == Some(443)
            && url.host_str().is_some_and(|host| host.ends_with(".yandex.net") || host == "yandex.net")
            && url.path().starts_with("/music-v2/")
    })
}

fn clean_text(value: &Value, max: usize) -> Option<String> {
    let text = value.as_str()?.trim();
    if text.is_empty() || text.chars().count() > max || text.chars().any(char::is_control) { return None; }
    Some(text.to_string())
}

fn track_from_search(item: &Value) -> Option<Value> {
    let source_id = item["sourceId"].as_str().filter(|value| numeric(value) && *value != "0")?;
    let title = clean_text(&item["title"], 1000)?;
    let artists = item["artists"].as_array()?
        .iter().filter_map(|value| clean_text(value, 200)).collect::<Vec<_>>();
    if artists.is_empty() || artists.len() > 30 || artists.len() != item["artists"].as_array()?.len() { return None; }
    if item.get("artists").is_none() { return None; }
    let duration = item["duration"].as_f64().filter(|value| value.is_finite() && (0.0..=864_000.0).contains(value))?;
    let album = item["album"].as_str().filter(|value| value.chars().count() <= 500 && !value.chars().any(char::is_control)).unwrap_or("").to_string();
    let album_id = item["albumId"].as_str().filter(|value| numeric(value) && *value != "0");
    let artwork = item["artwork"].as_str().filter(|value| allowed_artwork(value));
    let available = item["available"].as_bool().unwrap_or(false);
    let explicit = item["explicit"].as_bool();
    let preview_duration = item["previewDuration"].as_f64().unwrap_or(0.0);
    let web_url = match album_id {
        Some(album) => format!("https://music.yandex.ru/album/{album}/track/{source_id}"),
        None => format!("https://music.yandex.ru/track/{source_id}"),
    };
    Some(json!({
        "id": format!("ya-{source_id}"),
        "title": title,
        "artist": artists.join(", "),
        "album": album,
        "duration": duration,
        "artwork": artwork,
        "url": web_url.clone(),
        "source": "yandex",
        "addedAt": crate::now(),
        "available": available,
        "remote": {"ownerId": 0, "audioId": 0, "inLibrary": false, "searchResult": true},
        "yandex": {
            "id": source_id,
            "albumId": album_id,
            "webUrl": web_url,
            "inLibrary": false,
            "previewOnly": preview_duration > 0.0 && preview_duration < duration * 0.99,
            "previewDuration": if preview_duration.is_finite() { preview_duration.clamp(0.0, 864_000.0) } else { 0.0 },
        },
        "explicit": explicit,
    }))
}

async fn run(app: &AppHandle, input: Value, seconds: u64) -> Result<Value, String> {
    let window = crate::yandex_account_import::ensure_window(app).await?;
    let epoch = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let key = format!("yp-{epoch}-{}", rand::random::<u64>());
    let encoded = serde_json::to_string(&key).unwrap();
    let scope = "if(window.top!==window.self||!['https://music.yandex.ru','https://music.yandex.com','https://music.yandex.by','https://music.yandex.kz','https://music.yandex.uz'].includes(location.origin))return {complete:true,error:'Страница Яндекса изменилась.'};";
    let start = crate::yandex_account_import::evaluate(&window, format!("(()=>{{{scope}{SCRIPT};return {{accepted:window.__PULSE_YANDEX_PLAYER__?.start({encoded},{input})===true}};}})()")).await?;
    if start["accepted"] != true {
        return Err("Официальная страница Яндекс Музыки ещё не готова. Повторите попытку через пару секунд.".into());
    }
    let deadline = tokio::time::Instant::now() + Duration::from_secs(seconds);
    let result = loop {
        if app.get_webview_window(crate::yandex_account_import::LABEL).is_none() {
            break Err("Окно Яндекс Музыки закрыто. Повторите попытку.".into());
        }
        let receipt = match crate::yandex_account_import::evaluate(&window, format!("(()=>{{{scope}return window.__PULSE_YANDEX_PLAYER__?.read({encoded})||{{complete:true,error:'Страница Яндекса изменилась.'}};}})()")).await {
            Ok(value) => value,
            Err(error) => break Err(error),
        };
        if receipt["complete"] == true {
            if let Some(error) = receipt["error"].as_str() { break Err(error.chars().take(500).collect()); }
            break receipt.get("result").cloned().ok_or_else(|| "Яндекс Музыка не вернула результат.".to_string());
        }
        if tokio::time::Instant::now() >= deadline {
            break Err("Яндекс Музыка не ответила вовремя. Проверьте подключение и повторите попытку.".into());
        }
        tokio::time::sleep(Duration::from_millis(180)).await;
    };
    let _ = window.eval(format!("window.__PULSE_YANDEX_PLAYER__?.cancel({encoded})"));
    result
}

/// The hidden first-party page needs a moment after its window is created before
/// the React resource containers appear. `resources()` reports that state with
/// the "ещё не готова" message, so wait for it the same way the import flow does.
fn pending_ready(error: &str) -> bool {
    error.contains("ещё не готова") || error.contains("не ответило вовремя")
        || error.contains("Страница Яндекса изменилась") || error.contains("Окно Яндекс Музыки изменилось")
}

async fn run_ready(app: &AppHandle, input: Value, seconds: u64) -> Result<Value, String> {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(45);
    loop {
        match run(app, input.clone(), seconds).await {
            Ok(value) => return Ok(value),
            Err(error) => {
                if !pending_ready(&error) || tokio::time::Instant::now() >= deadline { return Err(error); }
            }
        }
        tokio::time::sleep(Duration::from_millis(700)).await;
    }
}

#[tauri::command]
pub async fn search_yandex_tracks(app: AppHandle, query: String, page: Option<u32>) -> Result<Value, String> {
    let query = query.trim().chars().take(200).collect::<String>();
    if query.is_empty() { return Ok(json!({"items": [], "hasMore": false, "page": 0})); }
    let page = page.unwrap_or(0).min(200);
    let result = run_ready(&app, json!({"action": "search", "text": query, "page": page}), 28).await?;
    let rows = result["items"].as_array().ok_or("Яндекс Музыка вернула некорректный список треков.")?;
    if rows.len() > MAX_ITEMS { return Err("Яндекс Музыка вернула слишком много треков за один запрос.".into()); }
    let items = rows.iter().filter_map(track_from_search).collect::<Vec<_>>();
    Ok(json!({"items": items, "hasMore": result["hasMore"] == true && !items.is_empty(), "page": page}))
}

#[tauri::command]
pub async fn resolve_yandex_track(app: AppHandle, track_id: String) -> Result<Value, String> {
    let raw = track_id.strip_prefix("ya-").unwrap_or(&track_id);
    if !numeric(raw) || raw == "0" { return Err("Некорректный идентификатор трека Яндекс Музыки.".into()); }
    let result = run_ready(&app, json!({"action": "resolve", "trackId": raw}), 30).await?;
    let url = result["url"].as_str().filter(|value| allowed_stream(value))
        .ok_or("Яндекс Музыка не выдала безопасную ссылку на поток.")?;
    let quality = result["quality"].as_str().filter(|value| value.chars().count() <= 40 && !value.chars().any(char::is_control)).unwrap_or("preview");
    let codec = result["codec"].as_str().filter(|value| value.chars().count() <= 30 && !value.chars().any(char::is_control)).unwrap_or("");
    Ok(json!({
        "trackId": format!("ya-{raw}"),
        "url": url,
        "quality": quality,
        "codec": codec,
        "preview": result["preview"].as_bool().unwrap_or(false),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_yandex_stream_hosts() {
        assert!(allowed_stream("https://strm-m9-74.strm.yandex.net/music-v2/raw/ysign1=abc/preview.mp3"));
        assert!(!allowed_stream("https://strm.yandex.net.evil.example/music-v2/raw/x"));
        assert!(!allowed_stream("http://strm.yandex.net/music-v2/raw/x"));
        assert!(!allowed_stream("https://user@strm.yandex.net/music-v2/raw/x"));
        assert!(!allowed_stream("https://strm.yandex.net/other/path"));
    }

    #[test]
    fn maps_search_track_without_exposing_page_urls() {
        let item = json!({
            "sourceId": "23129123", "title": "Колибри", "artists": ["kavabanga Depo kolibri"],
            "album": "KDKin", "albumId": "2656833", "duration": 272.32,
            "artwork": "https://avatars.mds.yandex.net/get-music-content/x/400x400",
            "available": true, "explicit": true, "previewDuration": 30.0,
        });
        let track = track_from_search(&item).expect("track");
        assert_eq!(track["id"], "ya-23129123");
        assert_eq!(track["source"], "yandex");
        assert_eq!(track["artist"], "kavabanga Depo kolibri");
        assert_eq!(track["url"], "https://music.yandex.ru/album/2656833/track/23129123");
        assert_eq!(track["remote"]["inLibrary"], false);
        assert_eq!(track["yandex"]["inLibrary"], false);
    }

    #[test]
    fn rejects_invalid_search_metadata() {
        assert!(track_from_search(&json!({"sourceId": "0", "title": "x", "artists": ["a"], "duration": 1.0})).is_none());
        assert!(track_from_search(&json!({"sourceId": "1", "title": "", "artists": ["a"], "duration": 1.0})).is_none());
        assert!(track_from_search(&json!({"sourceId": "1", "title": "x", "artists": [], "duration": 1.0})).is_none());
    }

    #[test]
    fn retries_only_while_the_page_is_still_loading() {
        assert!(pending_ready("Официальная страница Яндекс Музыки ещё не готова. Повторите попытку через пару секунд."));
        assert!(pending_ready("Окно Яндекса не ответило вовремя."));
        assert!(pending_ready("Страница Яндекса изменилась."));
        assert!(pending_ready("Окно Яндекс Музыки изменилось. Повторите попытку."));
        assert!(!pending_ready("Завершите обычный вход в Яндекс Музыку в открытом окне."));
        assert!(!pending_ready("Окно Яндекс Музыки закрыто. Повторите попытку."));
    }
}
