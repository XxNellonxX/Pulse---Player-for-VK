//! Keyless, memory-only SoundCloud web fallback.
//!
//! This provider is deliberately separate from the documented OAuth catalog.
//! It discovers SoundCloud's public web client id, uses only approved HTTPS
//! endpoints, validates every redirect, and never persists credentials,
//! signed media URLs or audio bytes. It is intended as a bounded fallback for
//! playback, not as an offline downloader or a public proxy.

use crate::soundcloud_catalog::{
    parse_uploader, Candidate, CatalogError, CatalogPage, MediaResource, SoundCloudArtist,
    SoundCloudArtistPage, SoundCloudRelease, SoundCloudReleasePage, StreamSource,
};
use reqwest::{header, redirect::Policy, Client, Response, StatusCode};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    net::{IpAddr, Ipv4Addr, SocketAddr},
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{sync::Mutex, time::timeout};
use url::Url;

const PUBLIC_HOST: &str = "soundcloud.com";
const MOBILE_HOST: &str = "m.soundcloud.com";
const API_V2_HOST: &str = "api-v2.soundcloud.com";
const ASSET_HOST: &str = "a-v2.sndcdn.com";
const MEDIA_STREAMING_HOST: &str = "playback.media-streaming.soundcloud.cloud";
const MAX_URL: usize = 16 * 1024;
const MAX_QUERY: usize = 300;
const MAX_CURSOR: usize = 8192;
const MAX_LIMIT: u32 = 50;
const MAX_RELEASE_TRACKS: usize = 500;
const TRACK_BATCH_LIMIT: usize = 50;
const MAX_HTML: usize = 8 * 1024 * 1024;
const MAX_SCRIPT: usize = 4 * 1024 * 1024;
const MAX_JSON: usize = 2 * 1024 * 1024;
const MAX_MEDIA: usize = 8 * 1024 * 1024;
const MAX_DURATION: f64 = 24. * 60. * 60.;
const CLIENT_ID_TTL: Duration = Duration::from_secs(20 * 60);
const CLIENT_TTL: Duration = Duration::from_secs(5 * 60);
const GRANT_TTL: Duration = Duration::from_secs(4 * 60);
const BROWSER_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

#[derive(Clone)]
pub struct PublicStreamGrant {
    pub track: Candidate,
    pub sources: Vec<StreamSource>,
    pub expires_at: Instant,
}

#[derive(Clone)]
pub struct PublicSoundCloud {
    client_id: Arc<Mutex<Option<CachedClientId>>>,
    clients: Arc<Mutex<Vec<CachedClient>>>,
}

struct CachedClientId {
    value: String,
    created: Instant,
}

struct CachedClient {
    host: String,
    client: Client,
    created: Instant,
}

impl Default for PublicSoundCloud {
    fn default() -> Self {
        Self::new()
    }
}

impl PublicSoundCloud {
    pub fn new() -> Self {
        Self {
            client_id: Arc::new(Mutex::new(None)),
            clients: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Checks that the public web fallback can discover a client id and reach
    /// the public search endpoint. It does not promise a particular track can
    /// be streamed.
    pub async fn check_connection(&self) -> Result<(), CatalogError> {
        timeout(Duration::from_secs(12), self.search("soundcloud", None, 1))
            .await
            .map_err(|_| CatalogError::Network)?
            .map(|_| ())
    }

    pub async fn search(
        &self,
        query: &str,
        next_href: Option<&str>,
        limit: u32,
    ) -> Result<CatalogPage, CatalogError> {
        let query = clean_query(query)?;
        let limit = limit.clamp(1, MAX_LIMIT);
        let url = match next_href {
            Some(cursor) => {
                let url = sanitize_cursor(cursor)?;
                if url.path() != "/search/tracks" {
                    return Err(CatalogError::InvalidRequest);
                }
                url
            }
            None => {
                let mut url = api_url("/search/tracks")?;
                url.query_pairs_mut()
                    .append_pair("q", &query)
                    .append_pair("limit", &limit.to_string())
                    .append_pair("offset", "0")
                    .append_pair("linked_partitioning", "1");
                url
            }
        };
        let value = self.api_json(url, true).await?;
        parse_page(&value)
    }

    pub async fn search_artists(
        &self,
        query: &str,
        next_href: Option<&str>,
        limit: u32,
    ) -> Result<SoundCloudArtistPage, CatalogError> {
        let query = clean_query(query)?;
        let limit = limit.clamp(1, MAX_LIMIT);
        let url = match next_href {
            Some(cursor) => {
                let url = sanitize_cursor(cursor)?;
                if url.path() != "/search/users" {
                    return Err(CatalogError::InvalidRequest);
                }
                url
            }
            None => {
                let mut url = api_url("/search/users")?;
                url.query_pairs_mut()
                    .append_pair("q", &query)
                    .append_pair("limit", &limit.to_string())
                    .append_pair("offset", "0")
                    .append_pair("linked_partitioning", "1");
                url
            }
        };
        let value = self.api_json(url, true).await?;
        parse_artist_page(&value)
    }

    pub async fn artist(&self, artist_id: &str) -> Result<SoundCloudArtist, CatalogError> {
        let id = normalize_resource_id(artist_id)?;
        let value = self
            .api_json(api_url_segments(&["users", &id])?, true)
            .await?;
        parse_artist(&value)
    }

    pub async fn artist_tracks(
        &self,
        artist_id: &str,
        next_href: Option<&str>,
        limit: u32,
    ) -> Result<CatalogPage, CatalogError> {
        let id = normalize_resource_id(artist_id)?;
        let url = match next_href {
            Some(cursor) => {
                let url = sanitize_cursor(cursor)?;
                if url.path() != format!("/users/{id}/tracks") {
                    return Err(CatalogError::InvalidRequest);
                }
                url
            }
            None => {
                let mut url = api_url_segments(&["users", &id, "tracks"])?;
                url.query_pairs_mut()
                    .append_pair("limit", &limit.clamp(1, MAX_LIMIT).to_string())
                    .append_pair("linked_partitioning", "1");
                url
            }
        };
        let value = self.api_json(url, true).await?;
        parse_page(&value)
    }

    pub async fn artist_releases(
        &self,
        artist_id: &str,
        next_href: Option<&str>,
        limit: u32,
    ) -> Result<SoundCloudReleasePage, CatalogError> {
        let id = normalize_resource_id(artist_id)?;
        let url = match next_href {
            Some(cursor) => {
                let url = sanitize_cursor(cursor)?;
                if !matches!(
                    url.path(),
                    path if path == format!("/users/{id}/albums")
                        || path == format!("/users/{id}/playlists")
                ) {
                    return Err(CatalogError::InvalidRequest);
                }
                url
            }
            None => {
                let mut url = api_url_segments(&["users", &id, "albums"])?;
                url.query_pairs_mut()
                    .append_pair("limit", &limit.clamp(1, MAX_LIMIT).to_string())
                    .append_pair("linked_partitioning", "1");
                url
            }
        };
        let page = match self.api_json(url, true).await {
            Ok(value) => value,
            Err(CatalogError::NotFound | CatalogError::InvalidRequest) if next_href.is_none() => {
                let mut url = api_url_segments(&["users", &id, "playlists"])?;
                url.query_pairs_mut()
                    .append_pair("limit", &limit.clamp(1, MAX_LIMIT).to_string())
                    .append_pair("linked_partitioning", "1");
                self.api_json(url, true).await?
            }
            Err(error) => return Err(error),
        };
        let mut parsed = parse_release_page(&page)?;
        if parsed.items.is_empty() && parsed.next_href.is_none() && next_href.is_none() {
            let mut fallback = api_url_segments(&["users", &id, "playlists"])?;
            fallback
                .query_pairs_mut()
                .append_pair("limit", &limit.clamp(1, MAX_LIMIT).to_string())
                .append_pair("linked_partitioning", "1");
            if let Ok(value) = self.api_json(fallback, true).await {
                parsed = parse_release_page(&value)?;
            }
        }
        Ok(parsed)
    }

    pub async fn release(&self, release_id: &str) -> Result<SoundCloudRelease, CatalogError> {
        let id = normalize_resource_id(release_id)?;
        let value = self
            .api_json(api_url_segments(&["playlists", &id])?, true)
            .await?;
        let mut release = parse_release_metadata(&value)?;
        let ids = release_track_ids(&value)?;
        release.tracks = self.release_tracks(&ids).await?;
        Ok(release)
    }

    /// Resolves a public SoundCloud playlist permalink (or short link) through
    /// the public web API and hydrates its tracks. Used by the playlist importer
    /// when the user has not connected a personal SoundCloud account.
    pub async fn resolve_release(&self, permalink: &str) -> Result<SoundCloudRelease, CatalogError> {
        let permalink = validate_permalink(permalink)?;
        let mut url = api_url("/resolve")?;
        url.query_pairs_mut().append_pair("url", &permalink);
        let value = self.api_json(url, true).await?;
        if value
            .get("kind")
            .and_then(Value::as_str)
            .is_some_and(|kind| kind != "playlist")
        {
            return Err(CatalogError::InvalidRequest);
        }
        let mut release = parse_release_metadata(&value)?;
        let ids = release_track_ids(&value)?;
        release.tracks = self.release_tracks(&ids).await?;
        Ok(release)
    }

    async fn release_tracks(&self, ids: &[String]) -> Result<Vec<Candidate>, CatalogError> {
        let mut unique = Vec::new();
        let mut seen = HashSet::new();
        for id in ids {
            let id = normalize_track_id(id)?;
            if seen.insert(id.clone()) {
                unique.push(id);
            }
        }
        let mut candidates = HashMap::new();
        for chunk in unique.chunks(TRACK_BATCH_LIMIT) {
            let mut url = api_url("/tracks")?;
            url.query_pairs_mut().append_pair("ids", &chunk.join(","));
            let value = self.api_json(url, true).await?;
            let rows = value.as_array().ok_or(CatalogError::InvalidResponse)?;
            if rows.len() > chunk.len() {
                return Err(CatalogError::InvalidResponse);
            }
            for row in rows {
                let Ok(candidate) = parse_candidate(row) else {
                    continue;
                };
                if chunk.iter().any(|id| id == &candidate.id) {
                    candidates.entry(candidate.id.clone()).or_insert(candidate);
                }
            }
        }
        Ok(ids
            .iter()
            .filter_map(|id| candidates.get(id).cloned())
            .collect())
    }

    pub async fn resolve(&self, permalink: &str) -> Result<Candidate, CatalogError> {
        let permalink = validate_permalink(permalink)?;
        let mut url = api_url("/resolve")?;
        url.query_pairs_mut().append_pair("url", &permalink);
        let value = self.api_json(url, true).await?;
        parse_candidate(&value)
    }

    pub async fn track(&self, track_id: &str) -> Result<Candidate, CatalogError> {
        let id = normalize_track_id(track_id)?;
        let url = api_url_segments(&["tracks", &id])?;
        let value = self.api_json(url, true).await?;
        parse_candidate(&value)
    }

    /// Resolves one full (non-snipped) web stream. The caller must keep the
    /// grant in memory only and route its media requests back to this provider.
    pub async fn streams(&self, track_id: &str) -> Result<PublicStreamGrant, CatalogError> {
        let id = normalize_track_id(track_id)?;
        let track_url = api_url_segments(&["tracks", &id])?;
        let value = self.api_json(track_url, true).await?;
        let track = parse_candidate(&value)?;
        if !track.streamable {
            return Err(CatalogError::Unavailable);
        }

        let authorization = value
            .get("track_authorization")
            .and_then(Value::as_str)
            .filter(|value| valid_authorization(value));
        let mut sources = Vec::new();

        // Current SoundCloud web clients use media.transcodings. Prefer full
        // HLS and never select a snipped preview when a full variant exists.
        if let Some(transcodings) = value
            .pointer("/media/transcodings")
            .and_then(Value::as_array)
        {
            let mut ordered: Vec<&Value> = transcodings.iter().collect();
            ordered.sort_by_key(|entry| transcoding_rank(entry));
            for transcoding in ordered.into_iter().take(4) {
                if transcoding.get("snipped").and_then(Value::as_bool) == Some(true) {
                    continue;
                }
                let Some(raw_url) = transcoding.get("url").and_then(Value::as_str) else {
                    continue;
                };
                let Ok(mut url) = validate_api_url_str(raw_url, true) else {
                    continue;
                };
                let Ok(client_id) = self.client_id(None).await else {
                    continue;
                };
                url.query_pairs_mut().append_pair("client_id", &client_id);
                if let Some(authorization) = authorization {
                    url.query_pairs_mut()
                        .append_pair("track_authorization", authorization);
                }
                let Ok(value) = self.api_json_with_client(url, &client_id, false).await else {
                    continue;
                };
                let Some(signed) = value.get("url").and_then(Value::as_str) else {
                    continue;
                };
                let Ok(signed) = validate_media_url(signed) else {
                    continue;
                };
                let (format, mime_type) = transcoding_format(transcoding);
                if sources
                    .iter()
                    .all(|source: &StreamSource| source.url != signed)
                {
                    sources.push(StreamSource {
                        url: signed,
                        format,
                        mime_type,
                        quality: transcoding_quality(transcoding),
                    });
                }
                if sources.len() >= 2 {
                    break;
                }
            }
        }

        // Older public responses and a few app variants expose a direct
        // streams object. Accept it only when it contains a validated full URL.
        if sources.is_empty() {
            let url = api_url_segments(&["tracks", &id, "streams"])?;
            if let Ok(value) = self.api_json(url, true).await {
                sources = parse_stream_object(&value)?;
            }
        }

        if sources.is_empty() {
            return Err(CatalogError::Unavailable);
        }
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .ok()
            .and_then(|duration| u64::try_from(duration.as_millis()).ok())
            .unwrap_or(u64::MAX);
        let expires_at = value
            .get("expires_at")
            .and_then(Value::as_u64)
            .and_then(|expiry| expiry.checked_sub(now_ms))
            .and_then(|remaining| remaining.checked_sub(60_000))
            .map(|remaining| Duration::from_millis(remaining.min(GRANT_TTL.as_millis() as u64)))
            .filter(|duration| !duration.is_zero())
            .unwrap_or(GRANT_TTL);
        Ok(PublicStreamGrant {
            track,
            sources,
            expires_at: Instant::now() + expires_at,
        })
    }

    pub fn validate_source(&self, value: &str) -> Result<String, CatalogError> {
        validate_media_url(value)
    }

    pub async fn fetch_media(
        &self,
        media_url: &str,
        range: Option<&str>,
    ) -> Result<MediaResource, CatalogError> {
        let mut url = Url::parse(&validate_media_url(media_url)?)
            .map_err(|_| CatalogError::InvalidRequest)?;
        if let Some(value) = range {
            validate_range(value)?;
        }
        timeout(Duration::from_secs(25), async {
            let mut redirects = 0;
            loop {
                let client = self.client_for(&url).await?;
                let mut request = client
                    .get(url.clone())
                    .header(header::ACCEPT_ENCODING, "identity");
                if let Some(value) = range {
                    request = request.header(
                        header::RANGE,
                        header::HeaderValue::from_str(value)
                            .map_err(|_| CatalogError::InvalidRequest)?,
                    );
                }
                let response = request.send().await.map_err(|_| CatalogError::Network)?;
                let status = response.status();
                if status.is_redirection() {
                    if redirects == 5 {
                        return Err(CatalogError::InvalidResponse);
                    }
                    redirects += 1;
                    url = media_redirect_url(&response, &url)?;
                    continue;
                }
                if !status.is_success() && status != StatusCode::PARTIAL_CONTENT {
                    return Err(media_status_error(status));
                }
                let content_type: String = response
                    .headers()
                    .get(header::CONTENT_TYPE)
                    .and_then(|value| value.to_str().ok())
                    .unwrap_or("application/octet-stream")
                    .chars()
                    .filter(|character| !character.is_control())
                    .take(200)
                    .collect();
                if content_type
                    .to_ascii_lowercase()
                    .contains("application/json")
                {
                    if redirects == 5 {
                        return Err(CatalogError::InvalidResponse);
                    }
                    redirects += 1;
                    let value: Value =
                        serde_json::from_slice(&bounded_response(response, MAX_JSON).await?)
                            .map_err(|_| CatalogError::InvalidResponse)?;
                    let address = value
                        .get("url")
                        .and_then(Value::as_str)
                        .ok_or(CatalogError::InvalidResponse)?;
                    url = Url::parse(&validate_media_url(address)?)
                        .map_err(|_| CatalogError::InvalidResponse)?;
                    continue;
                }
                let content_range = response
                    .headers()
                    .get(header::CONTENT_RANGE)
                    .and_then(|value| value.to_str().ok())
                    .map(|value| {
                        value
                            .chars()
                            .filter(|character| !character.is_control())
                            .take(200)
                            .collect()
                    });
                let bytes = bounded_response(response, MAX_MEDIA).await?;
                if content_type.to_ascii_lowercase().contains("html")
                    || bytes.starts_with(b"<!DOCTYPE")
                    || bytes.starts_with(b"<html")
                {
                    return Err(CatalogError::InvalidResponse);
                }
                return Ok(MediaResource {
                    status: status.as_u16(),
                    bytes,
                    content_type,
                    content_range,
                    final_url: url.to_string(),
                });
            }
        })
        .await
        .map_err(|_| CatalogError::Network)?
    }

    async fn api_json(&self, url: Url, with_client_id: bool) -> Result<Value, CatalogError> {
        validate_api_url(&url, with_client_id)?;
        let mut rejected: Option<String> = None;
        for attempt in 0..2 {
            let client_id = if with_client_id {
                self.client_id(rejected.as_deref()).await?
            } else {
                String::new()
            };
            match self
                .api_json_with_client(url.clone(), &client_id, with_client_id)
                .await
            {
                Ok(value) => return Ok(value),
                Err(CatalogError::Unauthorized | CatalogError::Forbidden) if attempt < 1 => {
                    rejected = Some(client_id);
                }
                Err(error) => return Err(error),
            }
        }
        Err(CatalogError::Forbidden)
    }

    async fn api_json_with_client(
        &self,
        mut url: Url,
        client_id: &str,
        add_client_id: bool,
    ) -> Result<Value, CatalogError> {
        if add_client_id {
            url.query_pairs_mut().append_pair("client_id", client_id);
        }
        validate_api_url(&url, true)?;
        let mut redirects = 0;
        loop {
            let client = self.client_for(&url).await?;
            let response = client
                .get(url.clone())
                .header(header::ACCEPT, "application/json")
                .send()
                .await
                .map_err(|_| CatalogError::Network)?;
            let status = response.status();
            if status.is_redirection() {
                if redirects == 5 {
                    return Err(CatalogError::InvalidResponse);
                }
                redirects += 1;
                url = api_redirect_url(&response, &url)?;
                continue;
            }
            if matches!(
                status,
                StatusCode::INTERNAL_SERVER_ERROR
                    | StatusCode::BAD_GATEWAY
                    | StatusCode::SERVICE_UNAVAILABLE
                    | StatusCode::GATEWAY_TIMEOUT
            ) {
                return Err(CatalogError::Upstream);
            }
            if !status.is_success() {
                return Err(api_status_error(&response));
            }
            let bytes = bounded_response(response, MAX_JSON).await?;
            return serde_json::from_slice(&bytes).map_err(|_| CatalogError::InvalidResponse);
        }
    }

    async fn client_id(&self, rejected: Option<&str>) -> Result<String, CatalogError> {
        let mut slot = self.client_id.lock().await;
        if let Some(cached) = slot.as_ref().filter(|cached| {
            cached.created.elapsed() < CLIENT_ID_TTL && rejected != Some(cached.value.as_str())
        }) {
            return Ok(cached.value.clone());
        }
        *slot = None;
        let value = timeout(Duration::from_secs(15), self.discover_client_id())
            .await
            .map_err(|_| CatalogError::Network)??;
        *slot = Some(CachedClientId {
            value: value.clone(),
            created: Instant::now(),
        });
        Ok(value)
    }

    async fn discover_client_id(&self) -> Result<String, CatalogError> {
        let mut last_error = CatalogError::InvalidResponse;
        for origin in ["https://soundcloud.com/", "https://m.soundcloud.com/"] {
            let page = Url::parse(origin).map_err(|_| CatalogError::InvalidConfig)?;
            let response = match self.get_public_text(page, MAX_HTML, false).await {
                Ok(response) => response,
                Err(error) => {
                    last_error = error;
                    continue;
                }
            };
            if let Some(client_id) = public_client_id(&response) {
                return Ok(client_id);
            }
            for script in asset_scripts(&response).into_iter().take(5) {
                let Ok(source) = self.get_public_text(script, MAX_SCRIPT, true).await else {
                    continue;
                };
                if let Some(client_id) = public_client_id(&source) {
                    return Ok(client_id);
                }
            }
        }
        Err(last_error)
    }

    async fn get_public_text(
        &self,
        mut url: Url,
        limit: usize,
        asset: bool,
    ) -> Result<String, CatalogError> {
        for redirects in 0..=4 {
            if asset {
                validate_asset_url(&url)?;
            } else {
                validate_page_url(&url)?;
            }
            let client = self.client_for(&url).await?;
            let response = client
                .get(url.clone())
                .header(
                    header::ACCEPT,
                    "text/html,application/javascript;q=0.9,*/*;q=0.8",
                )
                .send()
                .await
                .map_err(|_| CatalogError::Network)?;
            if response.status().is_redirection() {
                if redirects == 4 {
                    return Err(CatalogError::InvalidResponse);
                }
                let location = response
                    .headers()
                    .get(header::LOCATION)
                    .and_then(|value| value.to_str().ok())
                    .ok_or(CatalogError::InvalidResponse)?;
                url = url
                    .join(location)
                    .map_err(|_| CatalogError::InvalidResponse)?;
                continue;
            }
            if !response.status().is_success() {
                return Err(api_status_error(&response));
            }
            let bytes = bounded_response(response, limit).await?;
            return String::from_utf8(bytes).map_err(|_| CatalogError::InvalidResponse);
        }
        Err(CatalogError::InvalidResponse)
    }

    async fn client_for(&self, url: &Url) -> Result<Client, CatalogError> {
        let host = url.host_str().ok_or(CatalogError::InvalidRequest)?;
        if !safe_https(url) || !approved_host(host) {
            return Err(CatalogError::InvalidRequest);
        }
        let mut clients = self.clients.lock().await;
        clients.retain(|cached| cached.created.elapsed() < CLIENT_TTL);
        if let Some(cached) = clients.iter().find(|cached| cached.host == host) {
            return Ok(cached.client.clone());
        }
        let addresses: Vec<SocketAddr> = timeout(
            Duration::from_secs(6),
            tokio::net::lookup_host((host.trim_matches(['[', ']']), 443)),
        )
        .await
        .map_err(|_| CatalogError::Network)?
        .map_err(|_| CatalogError::Network)?
        .collect();
        if addresses.is_empty() || addresses.iter().any(|address| !public_ip(address.ip())) {
            return Err(CatalogError::InvalidRequest);
        }
        let client = Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .resolve_to_addrs(host, &addresses)
            .connect_timeout(Duration::from_secs(6))
            .timeout(Duration::from_secs(15))
            .user_agent(BROWSER_USER_AGENT)
            .build()
            .map_err(|_| CatalogError::Network)?;
        if clients.len() >= 24 {
            clients.remove(0);
        }
        clients.push(CachedClient {
            host: host.to_owned(),
            client: client.clone(),
            created: Instant::now(),
        });
        Ok(client)
    }
}

fn approved_host(host: &str) -> bool {
    matches!(
        host,
        PUBLIC_HOST
            | "www.soundcloud.com"
            | MOBILE_HOST
            | API_V2_HOST
            | ASSET_HOST
            | MEDIA_STREAMING_HOST
    ) || host.ends_with(".sndcdn.com")
}

fn public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(a == 0
        || a == 10
        || a == 127
        || (a == 100 && (64..=127).contains(&b))
        || (a == 169 && b == 254)
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192
            && (b == 168 || (b == 0 && c == 0) || (b == 0 && c == 2) || (b == 88 && c == 99)))
        || (a == 198 && (b == 18 || b == 19 || (b == 51 && c == 100)))
        || (a == 203 && b == 0 && c == 113)
        || a >= 224)
}

fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => public_v4(ip),
        IpAddr::V6(ip) => {
            if let Some(v4) = ip.to_ipv4_mapped() {
                return public_v4(v4);
            }
            let segments = ip.segments();
            (segments[0] & 0xe000) == 0x2000
                && !(segments[0] == 0x2001 && (segments[1] <= 0x01ff || segments[1] == 0xdb8))
                && segments[0] != 0x2002
        }
    }
}

fn safe_https(url: &Url) -> bool {
    url.as_str().len() <= MAX_URL
        && url.scheme() == "https"
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
        && url.host_str().is_some()
        && !url.as_str().bytes().any(|byte| byte.is_ascii_control())
}

fn validate_page_url(url: &Url) -> Result<(), CatalogError> {
    if safe_https(url)
        && matches!(
            url.host_str(),
            Some(PUBLIC_HOST | "www.soundcloud.com" | MOBILE_HOST)
        )
    {
        Ok(())
    } else {
        Err(CatalogError::InvalidRequest)
    }
}

fn validate_asset_url(url: &Url) -> Result<(), CatalogError> {
    if safe_https(url) && url.host_str() == Some(ASSET_HOST) && url.path().ends_with(".js") {
        Ok(())
    } else {
        Err(CatalogError::InvalidRequest)
    }
}

fn validate_api_url(url: &Url, allow_client_id: bool) -> Result<(), CatalogError> {
    if !safe_https(url) || url.host_str() != Some(API_V2_HOST) {
        return Err(CatalogError::InvalidRequest);
    }
    if url.query_pairs().any(|(name, _)| {
        matches!(
            name.to_ascii_lowercase().as_str(),
            "access_token" | "client_secret" | "oauth_token" | "authorization"
        )
    }) {
        return Err(CatalogError::InvalidRequest);
    }
    if !allow_client_id
        && url
            .query_pairs()
            .any(|(name, _)| name.eq_ignore_ascii_case("client_id"))
    {
        return Err(CatalogError::InvalidRequest);
    }
    let path = url.path().replace("%3A", ":").replace("%3a", ":");
    if matches!(
        path.as_str(),
        "/search/tracks" | "/search/users" | "/resolve" | "/tracks"
    ) {
        return Ok(());
    }
    if path.starts_with("/tracks/") {
        let mut parts = path.trim_start_matches("/tracks/").split('/');
        normalize_track_id(parts.next().unwrap_or_default())?;
        return match (parts.next(), parts.next()) {
            (None, None) | (Some("streams"), None) => Ok(()),
            _ => Err(CatalogError::InvalidRequest),
        };
    }
    if let Some(rest) = path.strip_prefix("/users/") {
        let mut parts = rest.split('/');
        normalize_resource_id(parts.next().unwrap_or_default())?;
        return match (parts.next(), parts.next()) {
            (None, None) | (Some("tracks" | "albums" | "playlists"), None) => Ok(()),
            _ => Err(CatalogError::InvalidRequest),
        };
    }
    if let Some(id) = path.strip_prefix("/playlists/") {
        if !id.contains('/') {
            normalize_resource_id(id)?;
            return Ok(());
        }
    }
    if path.starts_with("/media/") {
        let mut parts = path.trim_start_matches("/media/").split('/');
        let resource = parts.next().unwrap_or_default();
        if !resource.starts_with("soundcloud:tracks:") {
            return Err(CatalogError::InvalidRequest);
        }
        normalize_track_id(resource.trim_start_matches("soundcloud:tracks:"))?;
        let hash = parts.next().ok_or(CatalogError::InvalidRequest)?;
        if hash.is_empty()
            || hash.len() > 300
            || !hash
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        {
            return Err(CatalogError::InvalidRequest);
        }
        // Current SoundCloud web clients expose transcoding endpoints as
        // /media/soundcloud:tracks:<id>/<hash>/stream/{hls,progressive}.
        // Older responses omit the trailing route, so accept both exact shapes
        // without opening arbitrary subpaths under /media/.
        return match (parts.next(), parts.next()) {
            (None, None) => Ok(()),
            (Some("stream"), Some("hls" | "progressive")) => Ok(()),
            _ => Err(CatalogError::InvalidRequest),
        };
    }
    Err(CatalogError::InvalidRequest)
}

fn validate_api_url_str(value: &str, allow_client_id: bool) -> Result<Url, CatalogError> {
    if value.len() > MAX_URL || value.bytes().any(|byte| byte.is_ascii_control()) {
        return Err(CatalogError::InvalidRequest);
    }
    let url = Url::parse(value).map_err(|_| CatalogError::InvalidRequest)?;
    validate_api_url(&url, allow_client_id)?;
    Ok(url)
}

fn validate_media_url(value: &str) -> Result<String, CatalogError> {
    if value.len() > MAX_URL || value.bytes().any(|byte| byte.is_ascii_control()) {
        return Err(CatalogError::InvalidResponse);
    }
    let url = Url::parse(value).map_err(|_| CatalogError::InvalidResponse)?;
    let host = url.host_str().unwrap_or_default();
    if !safe_https(&url)
        || !(host == API_V2_HOST || host.ends_with(".sndcdn.com") || host == MEDIA_STREAMING_HOST)
    {
        return Err(CatalogError::InvalidResponse);
    }
    if host == API_V2_HOST {
        validate_api_url(&url, true).map_err(|_| CatalogError::InvalidResponse)?;
    }
    if url.query_pairs().any(|(name, _)| {
        matches!(
            name.to_ascii_lowercase().as_str(),
            "access_token" | "client_secret" | "oauth_token" | "authorization"
        )
    }) {
        return Err(CatalogError::InvalidResponse);
    }
    Ok(url.to_string())
}

fn sanitize_cursor(value: &str) -> Result<Url, CatalogError> {
    if value.len() > MAX_CURSOR || value.bytes().any(|byte| byte.is_ascii_control()) {
        return Err(CatalogError::InvalidRequest);
    }
    let mut url = Url::parse(value).map_err(|_| CatalogError::InvalidRequest)?;
    validate_api_url(&url, true)?;
    let path = url.path().to_string();
    let allowed_path = path == "/search/tracks"
        || path == "/search"
        || path == "/search/users"
        || path
            .strip_prefix("/users/")
            .and_then(|rest| {
                let mut parts = rest.split('/');
                normalize_resource_id(parts.next()?).ok()?;
                matches!(parts.next(), Some("tracks" | "albums" | "playlists"))
                    .then_some(())
                    .filter(|_| parts.next().is_none())
            })
            .is_some();
    if !allowed_path {
        return Err(CatalogError::InvalidRequest);
    }
    let mut kept = Vec::new();
    for (name, value) in url.query_pairs() {
        if !matches!(
            name.as_ref(),
            "q" | "limit"
                | "offset"
                | "cursor"
                | "linked_partitioning"
                | "access"
                | "filter"
                | "query_urn"
        ) {
            // SoundCloud adds app/version metadata to cursors. Drop it instead
            // of rejecting a valid next page; credentials never reach here.
            continue;
        }
        if value.len() > 2048
            || kept
                .iter()
                .any(|existing: &(String, String)| existing.0 == name.as_ref())
        {
            return Err(CatalogError::InvalidRequest);
        }
        if name == "limit"
            && value
                .parse::<u32>()
                .ok()
                .filter(|limit| (1..=MAX_LIMIT).contains(limit))
                .is_none()
        {
            return Err(CatalogError::InvalidRequest);
        }
        kept.push((name.into_owned(), value.into_owned()));
    }
    url.set_query(None);
    if !kept.is_empty() {
        url.query_pairs_mut().extend_pairs(kept);
    }
    Ok(url)
}

fn api_redirect_url(response: &Response, current: &Url) -> Result<Url, CatalogError> {
    let location = response
        .headers()
        .get(header::LOCATION)
        .and_then(|value| value.to_str().ok())
        .ok_or(CatalogError::InvalidResponse)?;
    if location.len() > MAX_URL || location.bytes().any(|byte| byte.is_ascii_control()) {
        return Err(CatalogError::InvalidResponse);
    }
    let target = current
        .join(location)
        .map_err(|_| CatalogError::InvalidResponse)?;
    validate_api_url(&target, true).map_err(|_| CatalogError::InvalidResponse)?;
    Ok(target)
}

fn media_redirect_url(response: &Response, current: &Url) -> Result<Url, CatalogError> {
    let location = response
        .headers()
        .get(header::LOCATION)
        .and_then(|value| value.to_str().ok())
        .ok_or(CatalogError::InvalidResponse)?;
    if location.len() > MAX_URL || location.bytes().any(|byte| byte.is_ascii_control()) {
        return Err(CatalogError::InvalidResponse);
    }
    let target = current
        .join(location)
        .map_err(|_| CatalogError::InvalidResponse)?;
    validate_media_url(target.as_str())?;
    Ok(target)
}

async fn bounded_response(mut response: Response, limit: usize) -> Result<Vec<u8>, CatalogError> {
    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        return Err(CatalogError::InvalidResponse);
    }
    let mut output = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| CatalogError::Network)? {
        if output.len().saturating_add(chunk.len()) > limit {
            return Err(CatalogError::InvalidResponse);
        }
        output.extend_from_slice(&chunk);
    }
    Ok(output)
}

fn api_status_error(response: &Response) -> CatalogError {
    match response.status() {
        StatusCode::BAD_REQUEST => CatalogError::InvalidRequest,
        StatusCode::UNAUTHORIZED => CatalogError::Unauthorized,
        StatusCode::FORBIDDEN => CatalogError::Forbidden,
        StatusCode::NOT_FOUND => CatalogError::NotFound,
        StatusCode::GONE => CatalogError::Expired,
        StatusCode::TOO_MANY_REQUESTS => CatalogError::RateLimited {
            retry_after_seconds: response
                .headers()
                .get(header::RETRY_AFTER)
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.parse().ok()),
        },
        status if status.is_server_error() => CatalogError::Upstream,
        _ => CatalogError::Network,
    }
}

fn media_status_error(status: StatusCode) -> CatalogError {
    match status {
        StatusCode::UNAUTHORIZED => CatalogError::Unauthorized,
        StatusCode::FORBIDDEN | StatusCode::GONE => CatalogError::Expired,
        StatusCode::NOT_FOUND => CatalogError::NotFound,
        StatusCode::TOO_MANY_REQUESTS => CatalogError::RateLimited {
            retry_after_seconds: None,
        },
        status if status.is_server_error() => CatalogError::Upstream,
        _ => CatalogError::Network,
    }
}

fn parse_page(value: &Value) -> Result<CatalogPage, CatalogError> {
    let collection = value
        .get("collection")
        .and_then(Value::as_array)
        .ok_or(CatalogError::InvalidResponse)?;
    if collection.len() > MAX_LIMIT as usize {
        return Err(CatalogError::InvalidResponse);
    }
    let mut items = Vec::with_capacity(collection.len());
    for track in collection {
        if track.get("kind").and_then(Value::as_str).unwrap_or("track") == "track" {
            items.push(parse_candidate(track)?);
        }
    }
    let next_href = value
        .get("next_href")
        .and_then(Value::as_str)
        .map(sanitize_cursor)
        .transpose()?
        .map(|url| url.to_string());
    Ok(CatalogPage { items, next_href })
}

fn parse_artist_page(value: &Value) -> Result<SoundCloudArtistPage, CatalogError> {
    let collection = value
        .get("collection")
        .and_then(Value::as_array)
        .ok_or(CatalogError::InvalidResponse)?;
    if collection.len() > MAX_LIMIT as usize {
        return Err(CatalogError::InvalidResponse);
    }
    let mut items = Vec::with_capacity(collection.len());
    for artist in collection {
        if artist.get("kind").and_then(Value::as_str).unwrap_or("user") == "user" {
            items.push(parse_artist(artist)?);
        }
    }
    let next_href = value
        .get("next_href")
        .and_then(Value::as_str)
        .map(sanitize_cursor)
        .transpose()?
        .map(|url| url.to_string());
    Ok(SoundCloudArtistPage { items, next_href })
}

fn parse_artist(value: &Value) -> Result<SoundCloudArtist, CatalogError> {
    if value
        .get("kind")
        .and_then(Value::as_str)
        .is_some_and(|kind| kind != "user")
    {
        return Err(CatalogError::InvalidResponse);
    }
    let id = value
        .get("id")
        .and_then(Value::as_u64)
        .filter(|id| *id > 0)
        .ok_or(CatalogError::InvalidResponse)?
        .to_string();
    let username = clean_text(
        value.get("username").and_then(Value::as_str).unwrap_or(""),
        200,
    );
    if username.is_empty() {
        return Err(CatalogError::InvalidResponse);
    }
    let name = value
        .get("full_name")
        .and_then(Value::as_str)
        .map(|value| clean_text(value, 200))
        .filter(|value| !value.is_empty());
    let description = value
        .get("description")
        .and_then(Value::as_str)
        .map(|value| clean_text(value, 2000))
        .filter(|value| !value.is_empty());
    let avatar_url = value
        .get("avatar_url")
        .and_then(Value::as_str)
        .and_then(|value| validate_artwork(value).ok());
    let permalink_url = value
        .get("permalink_url")
        .and_then(Value::as_str)
        .and_then(|value| validate_permalink(value).ok());
    Ok(SoundCloudArtist {
        id,
        username,
        name,
        avatar_url,
        permalink_url,
        description,
        followers: value.get("followers_count").and_then(Value::as_u64),
        following: value.get("followings_count").and_then(Value::as_u64),
        track_count: value.get("track_count").and_then(Value::as_u64),
        playlist_count: value.get("playlist_count").and_then(Value::as_u64),
        verified: value
            .get("verified")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    })
}

fn parse_release_page(value: &Value) -> Result<SoundCloudReleasePage, CatalogError> {
    let collection = value
        .get("collection")
        .and_then(Value::as_array)
        .ok_or(CatalogError::InvalidResponse)?;
    if collection.len() > MAX_LIMIT as usize {
        return Err(CatalogError::InvalidResponse);
    }
    let mut items = Vec::with_capacity(collection.len());
    for release in collection {
        if release
            .get("kind")
            .and_then(Value::as_str)
            .unwrap_or("playlist")
            == "playlist"
        {
            items.push(parse_release_metadata(release)?);
        }
    }
    let next_href = value
        .get("next_href")
        .and_then(Value::as_str)
        .map(sanitize_cursor)
        .transpose()?
        .map(|url| url.to_string());
    Ok(SoundCloudReleasePage { items, next_href })
}

fn parse_release_metadata(value: &Value) -> Result<SoundCloudRelease, CatalogError> {
    if value
        .get("kind")
        .and_then(Value::as_str)
        .is_some_and(|kind| kind != "playlist")
    {
        return Err(CatalogError::InvalidResponse);
    }
    let id = value
        .get("id")
        .and_then(Value::as_u64)
        .filter(|id| *id > 0)
        .ok_or(CatalogError::InvalidResponse)?
        .to_string();
    let title = clean_text(
        value
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("SoundCloud playlist"),
        300,
    );
    if title.is_empty() {
        return Err(CatalogError::InvalidResponse);
    }
    let artist = clean_text(
        value
            .pointer("/user/username")
            .and_then(Value::as_str)
            .unwrap_or("SoundCloud"),
        200,
    );
    let artwork_url = value
        .get("artwork_url")
        .and_then(Value::as_str)
        .and_then(|value| validate_artwork(value).ok());
    let permalink_url = value
        .get("permalink_url")
        .and_then(Value::as_str)
        .and_then(|value| validate_permalink(value).ok());
    let uploader = parse_uploader(value, validate_artwork, validate_permalink);
    let track_count = value
        .get("track_count")
        .and_then(Value::as_u64)
        .or_else(|| {
            value
                .get("tracks")
                .and_then(Value::as_array)
                .map(|rows| rows.len() as u64)
        });
    Ok(SoundCloudRelease {
        id,
        title,
        artist,
        artwork_url,
        permalink_url,
        track_count,
        created_at: ["release_date", "display_date", "published_at", "created_at"]
            .into_iter()
            .find_map(|key| value.get(key).and_then(Value::as_str))
            .map(|value| clean_text(value, 40))
            .filter(|value| !value.is_empty()),
        release_type: value
            .get("playlist_type")
            .or_else(|| value.get("set_type"))
            .and_then(Value::as_str)
            .map(|value| clean_text(value, 40))
            .filter(|value| !value.is_empty()),
        uploader,
        tracks: Vec::new(),
    })
}

fn release_track_ids(value: &Value) -> Result<Vec<String>, CatalogError> {
    let Some(rows) = value.get("tracks").and_then(Value::as_array) else {
        return if value
            .get("track_count")
            .and_then(Value::as_u64)
            .unwrap_or(0)
            == 0
        {
            Ok(Vec::new())
        } else {
            Err(CatalogError::InvalidResponse)
        };
    };
    if rows.len() > MAX_RELEASE_TRACKS {
        return Err(CatalogError::InvalidResponse);
    }
    let mut ids = Vec::with_capacity(rows.len());
    for row in rows {
        if row.get("kind").and_then(Value::as_str).unwrap_or("track") != "track" {
            continue;
        }
        let id = row
            .get("id")
            .and_then(Value::as_u64)
            .filter(|id| *id > 0)
            .map(|id| id.to_string())
            .or_else(|| {
                row.get("urn")
                    .and_then(Value::as_str)
                    .and_then(|urn| urn.rsplit(':').next())
                    .and_then(|id| normalize_track_id(id).ok())
            })
            .ok_or(CatalogError::InvalidResponse)?;
        ids.push(id);
    }
    Ok(ids)
}

fn parse_candidate(value: &Value) -> Result<Candidate, CatalogError> {
    if value
        .get("kind")
        .and_then(Value::as_str)
        .is_some_and(|kind| kind != "track")
    {
        return Err(CatalogError::InvalidResponse);
    }
    let urn = value
        .get("urn")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .or_else(|| {
            value
                .get("id")
                .and_then(Value::as_u64)
                .map(|id| format!("soundcloud:tracks:{id}"))
        })
        .ok_or(CatalogError::InvalidResponse)?;
    let urn = validate_track_urn(&urn)?;
    let id = urn.rsplit(':').next().unwrap_or_default().to_owned();
    if let Some(numeric_id) = value.get("id").and_then(Value::as_u64) {
        if numeric_id.to_string() != id {
            return Err(CatalogError::InvalidResponse);
        }
    }
    let title = clean_text(
        value
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("SoundCloud track"),
        300,
    );
    let artist = clean_text(
        value
            .get("metadata_artist")
            .and_then(Value::as_str)
            .filter(|artist| !artist.trim().is_empty())
            .or_else(|| {
                value
                    .pointer("/publisher_metadata/artist")
                    .and_then(Value::as_str)
                    .filter(|artist| !artist.trim().is_empty())
            })
            .or_else(|| value.pointer("/user/username").and_then(Value::as_str))
            .unwrap_or("SoundCloud"),
        200,
    );
    let duration = value
        .get("full_duration")
        .and_then(Value::as_f64)
        .filter(|duration| *duration > 0.)
        .or_else(|| value.get("duration").and_then(Value::as_f64))
        .ok_or(CatalogError::InvalidResponse)?
        / 1000.;
    if !duration.is_finite() || !(0. ..=MAX_DURATION).contains(&duration) {
        return Err(CatalogError::InvalidResponse);
    }
    let raw_access = value.get("access").and_then(Value::as_str);
    let streamable_flag = value.get("streamable").and_then(Value::as_bool);
    let policy = value
        .get("policy")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_ascii_uppercase();
    let transcodings = value
        .pointer("/media/transcodings")
        .and_then(Value::as_array);
    let has_full_transcoding = transcodings.is_some_and(|rows| {
        rows.iter()
            .any(|row| row.get("snipped").and_then(Value::as_bool) != Some(true))
    });
    let only_snipped = transcodings.is_some_and(|rows| {
        !rows.is_empty()
            && rows
                .iter()
                .all(|row| row.get("snipped").and_then(Value::as_bool) == Some(true))
    });
    let access = match raw_access {
        Some("playable" | "preview" | "blocked") => raw_access.unwrap_or_default().to_owned(),
        _ if policy == "BLOCK" || streamable_flag == Some(false) => "blocked".into(),
        _ if only_snipped || policy == "SNIP" && !has_full_transcoding => "preview".into(),
        _ if streamable_flag == Some(true) => "playable".into(),
        _ => "blocked".into(),
    };
    let isrc = value
        .get("isrc")
        .and_then(Value::as_str)
        .or_else(|| {
            value
                .pointer("/publisher_metadata/isrc_code")
                .and_then(Value::as_str)
        })
        .or_else(|| {
            value
                .pointer("/publisher_metadata/isrc")
                .and_then(Value::as_str)
        })
        .and_then(normalize_isrc);
    let explicit = value.get("explicit").and_then(Value::as_bool).or_else(|| {
        value
            .pointer("/publisher_metadata/explicit")
            .and_then(Value::as_bool)
    });
    let permalink_url = value
        .get("permalink_url")
        .and_then(Value::as_str)
        .map(validate_permalink)
        .transpose()?;
    let artwork_url = value
        .get("artwork_url")
        .and_then(Value::as_str)
        .map(validate_artwork)
        .transpose()?;
    let uploader = parse_uploader(value, validate_artwork, validate_permalink);
    let streamable = access == "playable" && streamable_flag != Some(false);
    Ok(Candidate {
        provider: "soundcloud".into(),
        urn,
        id,
        title,
        artist,
        duration,
        isrc,
        explicit,
        access: access.clone(),
        streamable,
        permalink_url,
        artwork_url,
        uploader,
    })
}

fn parse_stream_object(value: &Value) -> Result<Vec<StreamSource>, CatalogError> {
    let mut sources = Vec::new();
    for (key, quality) in [
        ("hls_aac_160_url", "aac-160"),
        ("hls_mp3_128_url", "mp3-128"),
        ("http_mp3_128_url", "mp3-128"),
    ] {
        let Some(address) = value.get(key).filter(|value| !value.is_null()) else {
            continue;
        };
        let address = address.as_str().ok_or(CatalogError::InvalidResponse)?;
        let address = validate_media_url(address)?;
        let format = if key.starts_with("hls_") {
            "hls"
        } else {
            "progressive"
        };
        let mime_type = if format == "hls" {
            "application/vnd.apple.mpegurl"
        } else {
            "audio/mpeg"
        };
        if sources
            .iter()
            .all(|source: &StreamSource| source.url != address)
        {
            sources.push(StreamSource {
                url: address,
                format: format.into(),
                mime_type: mime_type.into(),
                quality: quality.into(),
            });
        }
    }
    Ok(sources)
}

fn transcoding_rank(value: &Value) -> u8 {
    let protocol = value
        .pointer("/format/protocol")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let snipped = value.get("snipped").and_then(Value::as_bool) == Some(true);
    let preset = value
        .get("preset")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let quality = if preset.contains("160") {
        0
    } else if preset.contains("128") {
        1
    } else {
        2
    };
    let protocol_rank = if protocol == "hls" {
        0
    } else if protocol == "progressive" {
        4
    } else {
        8
    };
    protocol_rank + if snipped { 3 } else { 0 } + quality
}

fn transcoding_format(value: &Value) -> (String, String) {
    let protocol = value
        .pointer("/format/protocol")
        .and_then(Value::as_str)
        .filter(|protocol| matches!(*protocol, "hls" | "progressive"))
        .unwrap_or("hls");
    let mime_type = value
        .pointer("/format/mime_type")
        .and_then(Value::as_str)
        .filter(|mime| {
            mime.starts_with("audio/") && mime.len() <= 100 && !mime.chars().any(char::is_control)
        })
        .unwrap_or(if protocol == "hls" {
            "application/vnd.apple.mpegurl"
        } else {
            "audio/mpeg"
        });
    (protocol.into(), mime_type.into())
}

fn transcoding_quality(value: &Value) -> String {
    value
        .get("preset")
        .and_then(Value::as_str)
        .filter(|preset| {
            !preset.is_empty()
                && preset.len() <= 40
                && preset
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        })
        .unwrap_or("web")
        .into()
}

fn public_client_id(script: &str) -> Option<String> {
    for marker in [
        "client_id:",
        "client_id=",
        "\"client_id\":",
        "clientId:",
        "\"clientId\":",
        "clientId=",
    ] {
        for fragment in script.split(marker).skip(1) {
            let candidate = fragment.trim_start().trim_start_matches(['\'', '"']);
            let candidate: String = candidate
                .chars()
                .take_while(|character| character.is_ascii_alphanumeric())
                .take(33)
                .collect();
            if candidate.len() == 32 {
                return Some(candidate);
            }
        }
    }
    None
}

fn asset_scripts(html: &str) -> Vec<Url> {
    let mut scripts = Vec::new();
    for fragment in html.split("<script").skip(1) {
        let tag = fragment.split('>').next().unwrap_or_default();
        let Some(rest) = tag.split_once("src=").map(|(_, rest)| rest) else {
            continue;
        };
        let Some(quote) = rest
            .chars()
            .next()
            .filter(|character| *character == '\'' || *character == '"')
        else {
            continue;
        };
        let raw = rest[1..].split(quote).next().unwrap_or_default();
        let Ok(url) = Url::parse(raw) else { continue };
        if validate_asset_url(&url).is_ok() {
            scripts.push(url);
        }
    }
    scripts.into_iter().rev().take(5).collect()
}

fn valid_authorization(value: &str) -> bool {
    !value.is_empty() && value.len() <= 4096 && value.bytes().all(|byte| byte.is_ascii_graphic())
}

fn clean_query(value: &str) -> Result<String, CatalogError> {
    let value = clean_text(value, MAX_QUERY);
    if value.is_empty() {
        Err(CatalogError::InvalidRequest)
    } else {
        Ok(value)
    }
}

fn clean_text(value: &str, max: usize) -> String {
    value
        .chars()
        .filter(|character| !character.is_control())
        .take(max)
        .collect::<String>()
        .trim()
        .into()
}

fn api_url(path: &str) -> Result<Url, CatalogError> {
    Url::parse(&format!("https://{API_V2_HOST}{path}")).map_err(|_| CatalogError::InvalidConfig)
}

fn api_url_segments(segments: &[&str]) -> Result<Url, CatalogError> {
    let mut url = api_url("/")?;
    {
        let mut path = url
            .path_segments_mut()
            .map_err(|_| CatalogError::InvalidConfig)?;
        path.clear();
        for segment in segments {
            path.push(segment);
        }
    }
    Ok(url)
}

fn normalize_track_id(value: &str) -> Result<String, CatalogError> {
    let id = value.strip_prefix("soundcloud:tracks:").unwrap_or(value);
    if id.is_empty()
        || id.len() > 20
        || id.starts_with('0')
        || !id.bytes().all(|byte| byte.is_ascii_digit())
    {
        return Err(CatalogError::InvalidRequest);
    }
    Ok(id.into())
}

fn normalize_resource_id(value: &str) -> Result<String, CatalogError> {
    if value.is_empty()
        || value.len() > 20
        || value.starts_with('0')
        || !value.bytes().all(|byte| byte.is_ascii_digit())
    {
        return Err(CatalogError::InvalidRequest);
    }
    Ok(value.into())
}

fn validate_track_urn(value: &str) -> Result<String, CatalogError> {
    let id = value
        .strip_prefix("soundcloud:tracks:")
        .ok_or(CatalogError::InvalidRequest)?;
    normalize_track_id(id)?;
    Ok(value.into())
}

fn validate_permalink(value: &str) -> Result<String, CatalogError> {
    if value.len() > MAX_URL || value.bytes().any(|byte| byte.is_ascii_control()) {
        return Err(CatalogError::InvalidResponse);
    }
    let url = Url::parse(value).map_err(|_| CatalogError::InvalidResponse)?;
    let host = url.host_str().unwrap_or_default();
    if !safe_https(&url)
        || !matches!(
            host,
            PUBLIC_HOST | "www.soundcloud.com" | "on.soundcloud.com"
        )
    {
        return Err(CatalogError::InvalidResponse);
    }
    Ok(url.to_string())
}

fn validate_artwork(value: &str) -> Result<String, CatalogError> {
    if value.len() > MAX_URL || value.bytes().any(|byte| byte.is_ascii_control()) {
        return Err(CatalogError::InvalidResponse);
    }
    let url = Url::parse(value).map_err(|_| CatalogError::InvalidResponse)?;
    if !safe_https(&url) || !url.host_str().unwrap_or_default().ends_with(".sndcdn.com") {
        return Err(CatalogError::InvalidResponse);
    }
    Ok(url.to_string())
}

fn normalize_isrc(value: &str) -> Option<String> {
    if value.len() > 64 {
        return None;
    }
    let value = value
        .bytes()
        .filter(|byte| !matches!(byte, b'-' | b' '))
        .map(|byte| byte.to_ascii_uppercase())
        .collect::<Vec<_>>();
    if value.len() != 12
        || !value[..2].iter().all(u8::is_ascii_uppercase)
        || !value[2..5].iter().all(u8::is_ascii_alphanumeric)
        || !value[5..].iter().all(u8::is_ascii_digit)
    {
        return None;
    }
    String::from_utf8(value).ok()
}

fn validate_range(value: &str) -> Result<(), CatalogError> {
    let bytes = value
        .strip_prefix("bytes=")
        .ok_or(CatalogError::InvalidRequest)?;
    let (start, end) = bytes.split_once('-').ok_or(CatalogError::InvalidRequest)?;
    if start.is_empty()
        || !start.chars().all(|character| character.is_ascii_digit())
        || (!end.is_empty() && !end.chars().all(|character| character.is_ascii_digit()))
        || bytes.len() > 64
    {
        return Err(CatalogError::InvalidRequest);
    }
    let start = start
        .parse::<u64>()
        .map_err(|_| CatalogError::InvalidRequest)?;
    if !end.is_empty() {
        let end = end
            .parse::<u64>()
            .map_err(|_| CatalogError::InvalidRequest)?;
        if end < start || end.saturating_sub(start) >= MAX_MEDIA as u64 {
            return Err(CatalogError::InvalidRequest);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn extracts_client_id_from_supported_web_shapes() {
        let id = "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6";
        assert_eq!(
            public_client_id(&format!("var x={{client_id:'{id}'}};")),
            Some(id.into())
        );
        assert_eq!(
            public_client_id(&format!("x=1&client_id={id}&y=2")),
            Some(id.into())
        );
        assert_eq!(
            public_client_id(&format!("{{\"clientId\":\"{id}\"}}")),
            Some(id.into())
        );
        assert_eq!(public_client_id("client_id:short"), None);
    }

    #[test]
    fn cursor_removes_public_client_id_and_keeps_safe_paging() {
        let id = "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6";
        let raw = format!("https://api-v2.soundcloud.com/search/tracks?q=test&limit=20&offset=20&linked_partitioning=1&app_version=1730000000&client_id={id}");
        let clean = sanitize_cursor(&raw).unwrap();
        assert!(!clean.as_str().contains(id));
        assert!(!clean.query().unwrap().contains("client_id"));
        assert!(!clean.query().unwrap().contains("app_version"));
        assert_eq!(
            clean
                .query_pairs()
                .find(|(name, _)| name == "offset")
                .unwrap()
                .1,
            "20"
        );
        assert!(sanitize_cursor("https://evil.example/search/tracks?q=x").is_err());
        assert!(sanitize_cursor("https://api-v2.soundcloud.com/tracks/1?q=x").is_err());
    }

    #[test]
    fn api_and_media_allowlists_are_strict() {
        assert!(validate_api_url_str("https://api-v2.soundcloud.com/tracks/123", true).is_ok());
        assert!(
            validate_api_url_str("https://api-v2.soundcloud.com/tracks?ids=1%2C2", true).is_ok()
        );
        assert!(validate_api_url_str(
            "https://api-v2.soundcloud.com/media/soundcloud:tracks:123/abc_D-9",
            true
        )
        .is_ok());
        assert!(validate_api_url_str(
            "https://api-v2.soundcloud.com/media/soundcloud:tracks:123/abc_D-9/stream/hls",
            true
        )
        .is_ok());
        assert!(validate_api_url_str(
            "https://api-v2.soundcloud.com/media/soundcloud:tracks:123/abc_D-9/stream/progressive",
            true
        )
        .is_ok());
        assert!(validate_api_url_str(
            "https://api-v2.soundcloud.com/media/soundcloud:tracks:123/abc_D-9/stream/other",
            true
        )
        .is_err());
        assert!(
            validate_api_url_str("https://api-v2.soundcloud.com/tracks/123/../../admin", true)
                .is_err()
        );
        assert!(
            validate_media_url("https://cf-hls-media.sndcdn.com/playlist/abc.m3u8?x=1").is_ok()
        );
        assert!(validate_media_url("https://playback.media-streaming.soundcloud.cloud/x").is_ok());
        assert!(validate_media_url("http://cf-hls-media.sndcdn.com/x").is_err());
        assert!(validate_media_url("https://evil.example/x").is_err());
    }

    #[test]
    fn parses_public_candidate_without_requiring_oauth_fields() {
        let track = parse_candidate(&json!({
            "id": 42,
            "kind": "track",
            "title": "Song",
            "duration": 180000,
            "streamable": true,
            "permalink_url": "https://soundcloud.com/artist/song",
            "artwork_url": "https://i1.sndcdn.com/artworks-1-large.jpg",
            "user": {"username": "Artist"},
            "publisher_metadata": {"artist": "Artist Official", "isrc_code": "USABC2612345"}
        }))
        .unwrap();
        assert_eq!(track.id, "42");
        assert_eq!(track.artist, "Artist Official");
        assert_eq!(track.access, "playable");
        assert!(track.streamable);
        assert_eq!(track.isrc.as_deref(), Some("USABC2612345"));
    }

    #[test]
    fn parses_publisher_metadata_isrc_and_prefers_full_duration() {
        let track = parse_candidate(&json!({
            "id": 42,
            "kind": "track",
            "title": "Song",
            "duration": 30000,
            "full_duration": 143960,
            "streamable": true,
            "publisher_metadata": {"isrc": "US-ABC-26-12345"}
        }))
        .unwrap();
        assert_eq!(track.duration, 143.96);
        assert_eq!(track.isrc.as_deref(), Some("USABC2612345"));
    }

    #[test]
    fn snip_only_public_tracks_are_previews_and_never_claimed_playable() {
        let preview = parse_candidate(&json!({
            "id": 42,
            "kind": "track",
            "title": "Preview",
            "duration": 30000,
            "full_duration": 143960,
            "streamable": true,
            "policy": "SNIP",
            "media": {"transcodings": [{"snipped": true}]}
        }))
        .unwrap();
        assert_eq!(preview.access, "preview");
        assert!(!preview.streamable);
        assert_eq!(preview.duration, 143.96);

        let full = parse_candidate(&json!({
            "id": 43,
            "kind": "track",
            "title": "Full",
            "duration": 180000,
            "streamable": true,
            "policy": "SNIP",
            "media": {"transcodings": [{"snipped": false}]}
        }))
        .unwrap();
        assert_eq!(full.access, "playable");
        assert!(full.streamable);

        let blocked = parse_candidate(&json!({
            "id": 44,
            "kind": "track",
            "title": "Blocked",
            "duration": 180000,
            "streamable": false
        }))
        .unwrap();
        assert_eq!(blocked.access, "blocked");
        assert!(!blocked.streamable);
    }

    #[test]
    fn release_pages_accept_stub_tracks_and_preserve_hydration_order() {
        let playlist = json!({
            "id": 77,
            "kind": "playlist",
            "title": "Album",
            "set_type": "album",
            "track_count": 3,
            "release_date": "2026-12-25T00:00:00Z",
            "display_date": "2020-01-01T00:00:00Z",
            "published_at": "2019-01-01T00:00:00Z",
            "created_at": "2018-01-01T00:00:00Z",
            "tracks": [
                {"id": 101, "kind": "track", "title": "Full row", "duration": 30000},
                {"id": 102, "kind": "track", "policy": "SNIP"},
                {"kind": "track", "urn": "soundcloud:tracks:103", "policy": "SNIP"}
            ],
            "user": {"id": 9, "username": "Artist", "permalink_url": "https://soundcloud.com/artist"}
        });
        let page =
            parse_release_page(&json!({"collection": [playlist.clone()], "next_href": null}))
                .unwrap();
        assert_eq!(page.items.len(), 1);
        assert_eq!(page.items[0].track_count, Some(3));
        assert_eq!(
            page.items[0].created_at.as_deref(),
            Some("2026-12-25T00:00:00Z")
        );
        assert!(page.items[0].tracks.is_empty());
        assert_eq!(
            release_track_ids(&playlist).unwrap(),
            vec!["101".to_string(), "102".into(), "103".into()]
        );

        let ordered = json!({
            "track_count": 4,
            "tracks": [
                {"id": 101, "kind": "track"},
                {"id": 999, "kind": "playlist"},
                {"id": 102, "kind": "track"},
                {"urn": "soundcloud:tracks:103", "kind": "track"},
                {"id": 101, "kind": "track"}
            ]
        });
        assert_eq!(
            release_track_ids(&ordered).unwrap(),
            vec!["101".to_string(), "102".into(), "103".into(), "101".into()]
        );
    }

    #[test]
    fn release_track_ids_are_bounded_and_reject_incomplete_rows() {
        assert!(release_track_ids(&json!({"track_count": 0, "tracks": []})).is_ok());
        assert!(release_track_ids(&json!({"track_count": 1})).is_err());
        assert!(release_track_ids(&json!({"tracks": [{"kind": "track"}]})).is_err());
        let too_many = (1..=MAX_RELEASE_TRACKS + 1)
            .map(|id| json!({"id": id, "kind": "track"}))
            .collect::<Vec<_>>();
        assert!(release_track_ids(&json!({"tracks": too_many})).is_err());
    }

    #[test]
    fn full_hls_transcoding_ranks_before_snipped_preview() {
        let full = json!({"url":"https://api-v2.soundcloud.com/media/soundcloud:tracks:1/a", "preset":"aac_160k", "format":{"protocol":"hls","mime_type":"audio/mpeg"}, "snipped":false});
        let snip = json!({"url":"https://api-v2.soundcloud.com/media/soundcloud:tracks:1/b", "preset":"aac_160k", "format":{"protocol":"hls","mime_type":"audio/mpeg"}, "snipped":true});
        assert!(transcoding_rank(&full) < transcoding_rank(&snip));
        assert_eq!(
            transcoding_format(&full),
            ("hls".into(), "audio/mpeg".into())
        );
    }

    #[test]
    fn parses_direct_stream_object_but_rejects_untrusted_url() {
        let value = json!({"hls_aac_160_url":"https://cf-hls-media.sndcdn.com/playlist/a.m3u8"});
        assert_eq!(parse_stream_object(&value).unwrap().len(), 1);
        assert!(
            parse_stream_object(&json!({"hls_aac_160_url":"https://evil.example/a.m3u8"})).is_err()
        );
    }

    #[test]
    #[ignore = "requires live SoundCloud access and an active network route"]
    fn live_public_search_and_hls_probe() {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async {
            let provider = PublicSoundCloud::new();
            let page = provider.search("t1de breath", None, 5).await.unwrap();
            let track = page
                .items
                .iter()
                .find(|candidate| candidate.title.eq_ignore_ascii_case("breath"))
                .expect("expected the public SoundCloud probe track");
            let grant = provider.streams(&track.id).await.unwrap();
            let source = grant.sources.first().expect("expected a full stream");
            let manifest = provider.fetch_media(&source.url, None).await.unwrap();
            assert!(manifest.bytes.starts_with(b"#EXTM3U"));
            let text = std::str::from_utf8(&manifest.bytes).unwrap();
            let segment = text
                .lines()
                .map(str::trim)
                .find(|line| line.starts_with("https://"))
                .expect("expected an HLS segment URL");
            let media = provider.fetch_media(segment, None).await.unwrap();
            assert!(media.bytes.len() > 1024);
        });
    }

    #[test]
    #[ignore = "requires live SoundCloud access and an active network route"]
    fn live_public_artist_probe() {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async {
            let provider = PublicSoundCloud::new();
            let page = provider.search("t1de breath", None, 5).await.unwrap();
            let track = page
                .items
                .iter()
                .find(|candidate| candidate.title.eq_ignore_ascii_case("breath"))
                .unwrap();
            let uploader = track.uploader.as_ref().expect("expected uploader metadata");
            let artist = provider.artist(&uploader.id).await.unwrap();
            assert_eq!(artist.id, uploader.id);
            assert_eq!(artist.username, uploader.username);
            let tracks = provider.artist_tracks(&uploader.id, None, 5).await.unwrap();
            assert!(!tracks.items.is_empty());
            assert!(tracks.items.iter().all(|item| item
                .uploader
                .as_ref()
                .is_some_and(|owner| owner.id == uploader.id)));
            let releases = provider
                .artist_releases(&uploader.id, None, 5)
                .await
                .unwrap();
            if let Some(release) = releases.items.first() {
                let detail = provider.release(&release.id).await.unwrap();
                assert_eq!(detail.id, release.id);
            }
            let artists = provider.search_artists("t1de", None, 5).await.unwrap();
            assert!(!artists.items.is_empty());
            let mut detail = None;
            for query in ["duckwrth", "chillhop music"] {
                let artists = provider.search_artists(query, None, 5).await.unwrap();
                for artist in artists.items {
                    let Ok(page) = provider.artist_releases(&artist.id, None, 5).await else {
                        continue;
                    };
                    let Some(release) = page
                        .items
                        .into_iter()
                        .find(|item| item.track_count.unwrap_or(0) > 0)
                    else {
                        continue;
                    };
                    let hydrated = provider.release(&release.id).await.unwrap();
                    assert_eq!(hydrated.id, release.id);
                    assert!(
                        hydrated.uploader.is_some(),
                        "release uploader metadata must be retained"
                    );
                    assert!(
                        !hydrated.tracks.is_empty(),
                        "release detail must hydrate track IDs"
                    );
                    assert!(hydrated.tracks.len() as u64 <= hydrated.track_count.unwrap_or(0));
                    assert!(hydrated
                        .tracks
                        .iter()
                        .all(|track| track.access != "preview" || !track.streamable));
                    detail = Some(hydrated);
                    break;
                }
                if detail.is_some() {
                    break;
                }
            }
            assert!(
                detail.is_some(),
                "expected at least one public release fixture"
            );
        });
    }
}
