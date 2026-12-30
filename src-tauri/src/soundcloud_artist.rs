//! SoundCloud artist, release and paginated artist-track commands.
//!
//! The renderer sends only bounded catalog identifiers and receives the same
//! public metadata shape as VK artist pages. Provider credentials, upstream
//! URLs and media capabilities remain inside the native catalog provider.
use crate::{
    merge_web_search_results,
    soundcloud_catalog::{Candidate, SoundCloudArtist, SoundCloudRelease},
    soundcloud_owner::{self, FollowedArtist},
    soundcloud_player::{catalog, track_from_candidate},
    AppState, ArtistRef, Track,
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use tauri::{AppHandle, Manager};

const ARTIST_PAGE_LIMIT: u32 = 50;
const ARTIST_SEARCH_LIMIT: u32 = 20;
const UPDATE_ARTIST_LIMIT: usize = 12;
const UPDATE_FOLLOWING_LIMIT: usize = 120;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct ArtistMusicInput {
    action: String,
    #[serde(default)]
    query: Option<String>,
    #[serde(default)]
    artist_id: Option<String>,
    #[serde(default)]
    release_id: Option<String>,
    #[serde(default)]
    cursor: Option<String>,
    #[serde(default)]
    follow: Option<bool>,
    #[serde(default)]
    force: Option<bool>,
    #[serde(default)]
    provider: Option<String>,
    #[serde(default)]
    track_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ArtistSummary {
    id: String,
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    photo: Option<String>,
    provider: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    followed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    can_follow: Option<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtistProfile {
    id: String,
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    photo: Option<String>,
    provider: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    bio: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    followers: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    followed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    can_follow: Option<bool>,
    tracks: Vec<Track>,
    releases: Vec<ArtistRelease>,
    checked_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtistRelease {
    id: String,
    owner_id: u64,
    playlist_id: u64,
    title: String,
    artist: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    artist_refs: Option<Vec<ArtistSummary>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    artwork: Option<String>,
    kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    year: Option<u32>,
    track_count: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    released_at: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtistMusicResult {
    #[serde(skip_serializing_if = "Option::is_none")]
    artists: Option<Vec<ArtistSummary>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    artist: Option<ArtistProfile>,
    #[serde(skip_serializing_if = "Option::is_none")]
    releases: Option<Vec<ArtistRelease>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    release: Option<ArtistRelease>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tracks: Option<Vec<Track>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    artist_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    next_cursor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    total_tracks: Option<u64>,
    checked_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    has_more: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    requires_auth: Option<bool>,
}

impl ArtistMusicResult {
    fn empty() -> Self {
        Self {
            artists: None,
            artist: None,
            releases: None,
            release: None,
            tracks: None,
            artist_id: None,
            next_cursor: None,
            total_tracks: None,
            checked_at: crate::now(),
            has_more: None,
            message: None,
            requires_auth: None,
        }
    }
}

fn canonical_artist_id(value: &str) -> Result<(String, String), String> {
    let trimmed = value.trim();
    let numeric = trimmed.strip_prefix("sc-").unwrap_or(trimmed);
    let numeric = numeric.strip_prefix("soundcloud:users:").unwrap_or(numeric);
    if numeric.is_empty()
        || numeric.len() > 20
        || numeric.starts_with('0')
        || !numeric.bytes().all(|byte| byte.is_ascii_digit())
        || numeric.parse::<u64>().ok().filter(|id| *id > 0).is_none()
    {
        return Err("Некорректный идентификатор исполнителя SoundCloud.".into());
    }
    Ok((numeric.into(), format!("sc-{numeric}")))
}

fn canonical_release_id(value: &str) -> Result<(u64, String), String> {
    let trimmed = value.trim();
    let numeric = trimmed
        .strip_prefix("sc-release-")
        .or_else(|| trimmed.strip_prefix("release-"))
        .or_else(|| trimmed.strip_prefix("sc-"))
        .or_else(|| trimmed.strip_prefix("soundcloud:playlists:"))
        .unwrap_or(trimmed);
    let id = numeric
        .parse::<u64>()
        .ok()
        .filter(|id| *id > 0)
        .filter(|_| {
            numeric.len() <= 20
                && !numeric.starts_with('0')
                && numeric.bytes().all(|byte| byte.is_ascii_digit())
        })
        .ok_or_else(|| "Некорректный идентификатор релиза SoundCloud.".to_string())?;
    Ok((id, format!("sc-release-{id}")))
}

fn artist_summary(artist: SoundCloudArtist) -> ArtistSummary {
    ArtistSummary {
        id: format!("sc-{}", artist.id),
        name: artist.name.unwrap_or(artist.username),
        photo: artist.avatar_url,
        provider: "soundcloud",
        followed: None,
        can_follow: None,
    }
}

fn followed_summary(artist: FollowedArtist) -> ArtistSummary {
    ArtistSummary {
        id: format!("sc-{}", artist.id),
        name: artist.name,
        photo: artist.photo,
        provider: "soundcloud",
        followed: Some(true),
        can_follow: Some(true),
    }
}

fn release_kind(value: Option<&str>) -> String {
    match value
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "album" => "album".into(),
        "ep" => "ep".into(),
        "single" => "single".into(),
        "compilation" | "compilation_album" | "collection" => "compilation".into(),
        _ => "release".into(),
    }
}

fn release_year(value: Option<&str>) -> Option<u32> {
    value?
        .get(..4)?
        .parse::<u32>()
        .ok()
        .filter(|year| (1800..=2200).contains(year))
}

fn release_timestamp(value: Option<&str>) -> Option<i64> {
    let value = value?.trim();
    let date = value.get(..10)?;
    let mut parts = date.split('-');
    let year = parts.next()?.parse::<i64>().ok()?;
    let month = parts.next()?.parse::<i64>().ok()?;
    let day = parts.next()?.parse::<i64>().ok()?;
    if !(1800..=2200).contains(&year) || !(1..=12).contains(&month) || !(1..=31).contains(&day) { return None; }
    let y = year - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = month + if month > 2 { -3 } else { 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some(days * 86_400_000)
}

fn artist_release(release: SoundCloudRelease) -> Result<ArtistRelease, String> {
    let (id, canonical) = canonical_release_id(&release.id)?;
    let track_count = release.track_count.unwrap_or(release.tracks.len() as u64);
    let owner_id = release
        .uploader
        .as_ref()
        .and_then(|uploader| uploader.id.parse().ok())
        .unwrap_or(0);
    let artist_refs = release.uploader.as_ref().map(|uploader| {
        vec![ArtistSummary {
            id: format!("sc-{}", uploader.id),
            name: uploader.username.clone(),
            photo: uploader.avatar_url.clone(),
            provider: "soundcloud",
            followed: None,
            can_follow: None,
        }]
    });
    let released_at = release_timestamp(release.created_at.as_deref());
    Ok(ArtistRelease {
        id: canonical,
        owner_id,
        playlist_id: id,
        title: release.title,
        artist: release.artist,
        artist_refs,
        artwork: release.artwork_url,
        kind: release_kind(release.release_type.as_deref()),
        year: release_year(release.created_at.as_deref()),
        track_count,
        released_at,
    })
}

fn tracks_from_candidates(candidates: Vec<Candidate>, artist: Option<(&str, &str)>) -> Vec<Track> {
    candidates
        .into_iter()
        .filter_map(|candidate| {
            let mut track = track_from_candidate(candidate, true, false)?;
            if let Some((artist_id, artist_name)) = artist {
                let belongs_to_artist = track
                    .soundcloud
                    .as_ref()
                    .and_then(|source| source.uploader.as_ref())
                    .is_some_and(|uploader| uploader.id == artist_id);
                if belongs_to_artist {
                    track.artist_refs = vec![ArtistRef {
                        id: format!("sc-{artist_id}"),
                        name: artist_name
                            .chars()
                            .filter(|character| !character.is_control())
                            .take(200)
                            .collect(),
                    }];
                    track.artist_card = Some("present".into());
                }
            }
            Some(track)
        })
        .collect()
}

fn register_tracks(
    app: &AppHandle,
    candidates: Vec<Candidate>,
    artist: Option<(&str, &str)>,
) -> Result<Vec<Track>, String> {
    let mut tracks = tracks_from_candidates(candidates, artist);
    let shared = app.state::<AppState>();
    let _storage = shared.storage_lock.lock().unwrap();
    let mut state = shared.state.lock().unwrap();
    merge_web_search_results(&mut state, &mut tracks)?;
    Ok(tracks)
}

async fn resolve_artists(
    app: &AppHandle,
    query: Option<String>,
) -> Result<ArtistMusicResult, String> {
    let query = query
        .unwrap_or_default()
        .trim()
        .chars()
        .take(200)
        .collect::<String>();
    if query.is_empty() {
        return Ok(ArtistMusicResult {
            artists: Some(Vec::new()),
            ..ArtistMusicResult::empty()
        });
    }
    let page = catalog(app)?
        .search_artists(&query, None, ARTIST_SEARCH_LIMIT)
        .await
        .map_err(|error| error.to_string())?;
    Ok(ArtistMusicResult {
        artists: Some(page.items.into_iter().map(artist_summary).collect()),
        ..ArtistMusicResult::empty()
    })
}

async fn follow_state(app: &AppHandle, numeric: &str) -> (Option<bool>, Option<bool>, Option<String>) {
    if !soundcloud_owner::owner_connected(app) {
        return (Some(false), Some(false), None);
    }
    match soundcloud_owner::soundcloud_owner_is_following(app.clone(), numeric).await {
        Ok(followed) => (Some(followed), Some(true), None),
        Err(error) => (Some(false), Some(true), Some(error)),
    }
}

async fn load_artist(
    app: &AppHandle,
    artist_id: Option<String>,
) -> Result<ArtistMusicResult, String> {
    let (numeric, canonical) = canonical_artist_id(artist_id.as_deref().unwrap_or_default())?;
    let client = catalog(app)?;
    let artist = client
        .artist(&numeric)
        .await
        .map_err(|error| error.to_string())?;
    let tracks = client
        .artist_tracks(&numeric, None, ARTIST_PAGE_LIMIT)
        .await
        .map_err(|error| error.to_string())?;
    let releases = client
        .artist_releases(&numeric, None, ARTIST_PAGE_LIMIT)
        .await
        .map_err(|error| error.to_string())?;
    let display_name = artist
        .name
        .clone()
        .unwrap_or_else(|| artist.username.clone());
    let tracks = register_tracks(app, tracks.items, Some((&numeric, &display_name)))?;
    let releases = releases
        .items
        .into_iter()
        .map(artist_release)
        .collect::<Result<Vec<_>, _>>()?;
    let (followed, can_follow, follow_message) = follow_state(app, &numeric).await;
    Ok(ArtistMusicResult {
        artist: Some(ArtistProfile {
            id: canonical,
            name: display_name,
            photo: artist.avatar_url,
            provider: "soundcloud",
            bio: artist.description,
            followers: artist.followers,
            followed,
            can_follow,
            tracks,
            releases,
            checked_at: crate::now(),
        }),
        message: follow_message,
        ..ArtistMusicResult::empty()
    })
}

async fn load_artist_tracks(
    app: &AppHandle,
    artist_id: Option<String>,
    cursor: Option<String>,
) -> Result<ArtistMusicResult, String> {
    let (numeric, canonical) = canonical_artist_id(artist_id.as_deref().unwrap_or_default())?;
    let client = catalog(app)?;
    let artist = client
        .artist(&numeric)
        .await
        .map_err(|error| error.to_string())?;
    let page = client
        .artist_tracks(&numeric, cursor.as_deref(), ARTIST_PAGE_LIMIT)
        .await
        .map_err(|error| error.to_string())?;
    let display_name = artist
        .name
        .clone()
        .unwrap_or_else(|| artist.username.clone());
    let next_cursor = page
        .next_href
        .filter(|next| cursor.as_deref() != Some(next.as_str()));
    let has_more = next_cursor.is_some();
    let tracks = register_tracks(app, page.items, Some((&numeric, &display_name)))?;
    Ok(ArtistMusicResult {
        tracks: Some(tracks),
        artist_id: Some(canonical),
        next_cursor,
        total_tracks: artist.track_count,
        has_more: Some(has_more),
        ..ArtistMusicResult::empty()
    })
}

async fn load_release(
    app: &AppHandle,
    release_id: Option<String>,
) -> Result<ArtistMusicResult, String> {
    let raw=release_id.as_deref().unwrap_or_default();
    let numeric=raw.strip_prefix("soundcloud:").map(str::to_string).unwrap_or_else(|| raw.to_string());
    let numeric=if numeric.is_empty()||numeric.len()>24||!numeric.bytes().all(|b|b.is_ascii_digit()) { return Err("Некорректный идентификатор релиза SoundCloud.".into()); } else { numeric };
    let release = catalog(app)?
        .release(&numeric)
        .await
        .map_err(|error| error.to_string())?;
    let artist_id = release
        .uploader
        .as_ref()
        .map(|uploader| uploader.id.clone());
    let artist_name = release.artist.clone();
    let candidates = release.tracks.clone();
    let card = artist_release(release)?;
    let tracks = register_tracks(
        app,
        candidates,
        artist_id.as_deref().map(|id| (id, artist_name.as_str())),
    )?;
    Ok(ArtistMusicResult {
        release: Some(card),
        tracks: Some(tracks),
        ..ArtistMusicResult::empty()
    })
}

async fn load_updates(app: &AppHandle) -> Result<ArtistMusicResult, String> {
    if !soundcloud_owner::owner_connected(app) {
        return Ok(ArtistMusicResult {
            artists: Some(Vec::new()),
            releases: Some(Vec::new()),
            requires_auth: Some(true),
            message: Some("Войдите через SoundCloud, чтобы видеть новинки отслеживаемых артистов.".into()),
            ..ArtistMusicResult::empty()
        });
    }
    let following = soundcloud_owner::soundcloud_owner_followings(app.clone(), UPDATE_FOLLOWING_LIMIT).await?;
    let following_count = following.len();
    if following.is_empty() {
        return Ok(ArtistMusicResult {
            artists: Some(Vec::new()),
            releases: Some(Vec::new()),
            requires_auth: Some(false),
            message: Some("Вы пока не подписаны на артистов SoundCloud. Откройте исполнителя и нажмите «Подписаться на новинки».".into()),
            ..ArtistMusicResult::empty()
        });
    }
    let client = catalog(app)?;
    let mut releases = Vec::new();
    let mut seen = HashSet::new();
    let mut failed = 0usize;
    for artist in following.iter().take(UPDATE_ARTIST_LIMIT) {
        match client.artist_releases(&artist.id.to_string(), None, 12).await {
            Ok(page) => {
                for item in page.items {
                    if let Ok(card) = artist_release(item) {
                        if seen.insert(card.id.clone()) { releases.push(card); }
                    }
                }
            }
            Err(_) => failed += 1,
        }
    }
    releases.sort_by(|a,b| b.released_at.unwrap_or(0).cmp(&a.released_at.unwrap_or(0)).then_with(|| b.playlist_id.cmp(&a.playlist_id)));
    let mut notes = Vec::new();
    if following_count > UPDATE_ARTIST_LIMIT {
        notes.push(format!("Лента собрана по {UPDATE_ARTIST_LIMIT} последним подпискам из {following_count}."));
    }
    if failed > 0 {
        notes.push(format!("Не удалось проверить релизы {failed} артистов. Повторите обновление позже."));
    }
    if releases.is_empty() {
        notes.push("У отслеживаемых артистов пока нет опубликованных релизов.".into());
    }
    Ok(ArtistMusicResult {
        artists: Some(following.into_iter().map(followed_summary).collect()),
        releases: Some(releases),
        has_more: Some(following_count > UPDATE_ARTIST_LIMIT),
        requires_auth: Some(false),
        message: (!notes.is_empty()).then(|| notes.join(" ")),
        ..ArtistMusicResult::empty()
    })
}

async fn follow_artist(app: &AppHandle, artist_id: Option<String>, follow: Option<bool>) -> Result<ArtistMusicResult, String> {
    let follow = follow.ok_or("Не выбрано действие подписки SoundCloud.")?;
    let (numeric, canonical) = canonical_artist_id(artist_id.as_deref().unwrap_or_default())?;
    if !soundcloud_owner::owner_connected(app) {
        return Err("Сначала войдите в SoundCloud, чтобы подписываться на артистов и видеть их новинки.".into());
    }
    let updated = soundcloud_owner::soundcloud_owner_set_follow(app.clone(), &numeric, follow).await?;
    let mut result = load_artist(app, Some(canonical)).await?;
    if let Some(profile) = result.artist.as_mut() {
        profile.followed = Some(updated);
        profile.can_follow = Some(true);
    }
    result.message = None;
    Ok(result)
}

#[tauri::command]
pub async fn soundcloud_artist_music(
    app: AppHandle,
    input: ArtistMusicInput,
) -> Result<ArtistMusicResult, String> {
    if input.action.len() > 32 {
        return Err("Неизвестный раздел каталога SoundCloud.".into());
    }
    match input.action.as_str() {
        "resolve" => resolve_artists(&app, input.query).await,
        "artist" => load_artist(&app, input.artist_id).await,
        "artist-tracks" => load_artist_tracks(&app, input.artist_id, input.cursor).await,
        "release" => load_release(&app, input.release_id).await,
        "updates" => load_updates(&app).await,
        "follow" => follow_artist(&app, input.artist_id, input.follow).await,
        "snippets" | "snippet" => Err("Сниппеты доступны только для каталога VK.".into()),
        "import-search" if input.action == "import-search" => {
            let query=input.query.unwrap_or_default(); let terms=query.split_whitespace().collect::<Vec<_>>();
            if query.chars().count()<3 || query.chars().count()>300 || terms.len()<2 || terms.len()>24 || query.chars().any(char::is_control) { return Err("Укажите название и исполнителя для поиска в SoundCloud.".into()); }
            let page=catalog(&app)?.search(&query,None,12).await.map_err(|_| "Поиск SoundCloud временно недоступен.".to_string())?;
            let mut tracks=register_tracks(&app,page.items,None)?;
            for track in &mut tracks { if let Some(source)=track.soundcloud.as_mut() { source.search_result=true; source.in_library=false; } }
            Ok(ArtistMusicResult { tracks:Some(tracks), ..ArtistMusicResult::empty() })
        },
        "recommendations" => Err("Персональные рекомендации SoundCloud пока недоступны. Используйте музыкальные предпочтения и жанры своей библиотеки.".into()),
        _ => Err("Неизвестный раздел каталога SoundCloud.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn artist(id: &str) -> SoundCloudArtist {
        SoundCloudArtist {
            id: id.into(),
            username: "artist".into(),
            name: Some("Artist Name".into()),
            avatar_url: Some("https://i1.sndcdn.com/avatar.jpg".into()),
            permalink_url: Some("https://soundcloud.com/artist".into()),
            description: Some("Bio".into()),
            followers: Some(42),
            following: Some(3),
            track_count: Some(9),
            playlist_count: Some(2),
            verified: true,
        }
    }

    fn release(id: &str, kind: Option<&str>, created: Option<&str>) -> SoundCloudRelease {
        SoundCloudRelease {
            id: id.into(),
            title: "Release".into(),
            artist: "Artist".into(),
            artwork_url: Some("https://i1.sndcdn.com/art.jpg".into()),
            permalink_url: Some("https://soundcloud.com/artist/sets/release".into()),
            track_count: Some(4),
            created_at: created.map(str::to_owned),
            release_type: kind.map(str::to_owned),
            tracks: Vec::new(),
            uploader: Some(crate::soundcloud_catalog::SoundCloudUploader {
                id: "7".into(),
                username: "artist".into(),
                permalink_url: Some("https://soundcloud.com/artist".into()),
                avatar_url: Some("https://i1.sndcdn.com/avatar.jpg".into()),
                full_name: None,
                followers: Some(42),
                track_count: Some(9),
                description: None,
                verified: true,
            }),
        }
    }

    #[test]
    fn artist_identifiers_accept_reference_forms_and_reject_unsafe_values() {
        assert_eq!(
            canonical_artist_id("sc-42").unwrap(),
            ("42".into(), "sc-42".into())
        );
        assert_eq!(
            canonical_artist_id("42").unwrap(),
            ("42".into(), "sc-42".into())
        );
        assert_eq!(
            canonical_artist_id("soundcloud:users:42").unwrap(),
            ("42".into(), "sc-42".into())
        );
        for invalid in [
            "",
            "0",
            "042",
            "42/../admin",
            "sc-",
            "123456789012345678901",
        ] {
            assert!(canonical_artist_id(invalid).is_err(), "{invalid}");
        }
        assert_eq!(
            canonical_release_id("sc-release-8").unwrap(),
            (8, "sc-release-8".into())
        );
        assert_eq!(
            canonical_release_id("sc-8").unwrap(),
            (8, "sc-release-8".into())
        );
        assert_eq!(
            canonical_release_id("release-8").unwrap(),
            (8, "sc-release-8".into())
        );
        for invalid in ["", "0", "08", "../8", "album-8", "+8"] {
            assert!(canonical_release_id(invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn artist_and_release_metadata_map_to_the_artist_view_contract() {
        let summary = artist_summary(artist("42"));
        assert_eq!(summary.id, "sc-42");
        assert_eq!(summary.name, "Artist Name");
        assert_eq!(summary.provider, "soundcloud");
        assert_eq!(
            summary.photo.as_deref(),
            Some("https://i1.sndcdn.com/avatar.jpg")
        );

        let mapped = artist_release(release(
            "8",
            Some("compilation"),
            Some("2026-12-25T00:00:00Z"),
        ))
        .unwrap();
        assert_eq!(mapped.id, "sc-release-8");
        assert_eq!(mapped.owner_id, 7);
        assert_eq!(mapped.playlist_id, 8);
        assert_eq!(mapped.kind, "compilation");
        assert_eq!(mapped.year, Some(2026));
        assert_eq!(mapped.track_count, 4);
        assert_eq!(mapped.artist_refs.unwrap()[0].id, "sc-7");
    }

    #[test]
    fn unknown_release_types_and_invalid_years_degrade_safely() {
        assert_eq!(release_kind(Some("playlist")), "release");
        assert_eq!(release_kind(Some("EP")), "ep");
        assert_eq!(release_kind(None), "release");
        assert_eq!(release_year(Some("2026-12-25T00:00:00Z")), Some(2026));
        assert_eq!(release_year(Some("9999-12-25")), None);
        assert_eq!(release_year(Some("202")), None);
        assert_eq!(release_year(None), None);
    }

    #[test]
    fn empty_results_serialize_expected_optional_fields() {
        let empty = ArtistMusicResult {
            artists: Some(Vec::new()),
            ..ArtistMusicResult::empty()
        };
        let value = serde_json::to_value(empty).unwrap();
        assert_eq!(value["artists"], serde_json::json!([]));
        assert!(value.get("artist").is_none());
        assert!(value["checkedAt"].as_i64().is_some());
    }

    #[test]
    fn release_output_never_exposes_provider_urls() {
        let mapped = artist_release(release("8", Some("album"), None)).unwrap();
        let value = serde_json::to_value(mapped).unwrap();
        assert!(value.get("permalinkUrl").is_none());
        assert_eq!(value["kind"], "album");
    }

    #[test]
    fn artist_track_mapping_links_the_exact_uploader_and_keeps_previews_unavailable() {
        let candidate = Candidate {
            provider: "soundcloud".into(),
            urn: "soundcloud:tracks:55".into(),
            id: "55".into(),
            title: "Preview".into(),
            artist: "Performer".into(),
            duration: 30.,
            isrc: None,
            explicit: Some(false),
            access: "preview".into(),
            streamable: false,
            permalink_url: Some("https://soundcloud.com/artist/preview".into()),
            artwork_url: Some("https://i1.sndcdn.com/art.jpg".into()),
            uploader: Some(crate::soundcloud_catalog::SoundCloudUploader {
                id: "7".into(),
                username: "artist".into(),
                permalink_url: Some("https://soundcloud.com/artist".into()),
                avatar_url: Some("https://i1.sndcdn.com/avatar.jpg".into()),
                full_name: Some("Artist".into()),
                followers: None,
                track_count: None,
                description: None,
                verified: false,
            }),
        };
        let tracks = tracks_from_candidates(vec![candidate], Some(("7", "Artist")));
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].id, "sc-55");
        assert!(!tracks[0].available);
        assert!(!tracks[0].soundcloud.as_ref().unwrap().streamable);
        assert_eq!(tracks[0].artist_refs[0].id, "sc-7");
        assert_eq!(tracks[0].artist_refs[0].name, "Artist");
    }

    #[test]
    fn release_dates_are_ordered_by_timestamp() {
        assert_eq!(release_timestamp(Some("1970-01-01T00:00:00Z")), Some(0));
        let newer = release_timestamp(Some("2026-12-25T12:00:00Z")).unwrap();
        let older = release_timestamp(Some("2025-01-03T12:00:00Z")).unwrap();
        assert!(newer > older);
        assert!(release_timestamp(Some("2026-13-40")).is_none());
        assert!(release_timestamp(None).is_none());
        let mapped = artist_release(release("8", Some("album"), Some("2026-12-25T00:00:00Z"))).unwrap();
        assert!(mapped.released_at.unwrap() > older);
    }

    #[test]
    fn followed_artists_expose_follow_state_in_the_shared_contract() {
        let summary = followed_summary(FollowedArtist {
            id: 42,
            name: "Moon Artist".into(),
            photo: Some("https://i1.sndcdn.com/avatar.jpg".into()),
            permalink_url: None,
            followers: Some(10),
            track_count: Some(4),
            description: None,
        });
        assert_eq!(summary.id, "sc-42");
        assert_eq!(summary.provider, "soundcloud");
        assert_eq!(summary.followed, Some(true));
        assert_eq!(summary.can_follow, Some(true));
        let value = serde_json::to_value(summary).unwrap();
        assert_eq!(value["followed"], true);
        assert_eq!(value["canFollow"], true);
        let plain = serde_json::to_value(artist_summary(artist("42"))).unwrap();
        assert!(plain.get("followed").is_none());
        assert!(plain.get("canFollow").is_none());
    }

    #[test]
    fn login_prompt_serializes_explicitly_for_updates() {
        let result = ArtistMusicResult {
            artists: Some(Vec::new()),
            releases: Some(Vec::new()),
            requires_auth: Some(true),
            message: Some("Войдите через SoundCloud.".into()),
            ..ArtistMusicResult::empty()
        };
        let value = serde_json::to_value(result).unwrap();
        assert_eq!(value["requiresAuth"], true);
        assert_eq!(value["artists"], serde_json::json!([]));
        assert_eq!(value["releases"], serde_json::json!([]));
    }
}
