//! The account holder's own SoundCloud favourites and playlists. Metadata only.
//! This consent is independent from the app's client-credentials catalog session.
use crate::{service_imports::{self, Collection, Descriptor}, soundcloud_player};
use serde::{Deserialize, Serialize};
use sha2::{Digest,Sha256};
use serde_json::Value;
use std::{collections::HashSet, io::{Read,Write}, net::{Ipv4Addr,TcpListener}, sync::atomic::{AtomicU64,Ordering}, time::Duration};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;
use url::Url;

pub const REDIRECT: &str = "http://127.0.0.1:43824/soundcloud/pulse-library";
const API: &str = "https://api.soundcloud.com";
const MAX_ITEMS: usize = 20_000;
const MAX_PAGES: usize = 1000;
const MAX_RESPONSE: usize = 4 * 1024 * 1024;
const MAX_FOLLOWING_PAGES: usize = 8;
static GENERATION: AtomicU64 = AtomicU64::new(1);
static CONNECTING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Serialize,Deserialize)]
#[serde(rename_all="camelCase")]
#[derive(Default)]
pub struct Status { configured: bool, connected: bool, message: String, user_name: Option<String>, redirect_uri: String }
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FollowedArtist {
    pub id: u64,
    pub name: String,
    pub photo: Option<String>,
    pub permalink_url: Option<String>,
    pub followers: Option<u64>,
    pub track_count: Option<u64>,
    pub description: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all="camelCase")]
struct Session { client_id: String, access: String, refresh: String, expires_at: u64 }
fn entry(actor: &impl Manager<tauri::Wry>) -> Result<crate::credential_store::Entry,String> {
    oauth_entry(&actor.app_handle().clone())
}
pub fn oauth_entry(actor: &AppHandle) -> Result<crate::credential_store::Entry,String> {
    let profile = crate::data_dir(actor).to_string_lossy().into_owned();
    crate::credential_store::Entry::new("ru.vkplayer.desktop.import.soundcloud", &profile).map_err(|_| "Защищённое хранилище пользователя SoundCloud сейчас недоступно.".into())
}
fn app_key(actor: &impl Manager<tauri::Wry>) -> Result<(String,String),String> {
    actor.state::<soundcloud_player::SourceState>().oauth_client().map_err(|_| "Для входа нужны сохранённые Client ID и Client Secret приложения SoundCloud. Откройте «Настройка доступа SoundCloud» и сохраните ключи.".into())
}
fn configured() -> bool { option_env!("PULSE_SOUNDCLOUD_CLIENT_ID").is_some_and(|v| !v.trim().is_empty()) }
fn session(actor: &impl Manager<tauri::Wry>) -> Result<Option<Session>, String> {
    match entry(actor)?.get_password() {
        Ok(raw) if raw.len() <= 32_768 => serde_json::from_str(&raw).map(Some).map_err(|_| "Сохранённый вход SoundCloud повреждён. Подключите аккаунт заново.".into()),
        Ok(_) => Err("Сохранённый вход SoundCloud повреждён. Подключите аккаунт заново.".into()),
        Err(crate::credential_store::Error::NoEntry) => Ok(None),
        Err(_) => Err("Система не разрешила прочитать вход SoundCloud.".into()),
    }
}
fn status(actor: &impl Manager<tauri::Wry>) -> Status {
    let configured = configured() || app_key(actor).is_ok();
    match session(actor) {
        Ok(Some(_)) => Status { configured, connected: true, message: "SoundCloud подключён. Можно загрузить лайки и плейлисты своего аккаунта.".into(), user_name: None, redirect_uri: REDIRECT.into() },
        Ok(None) => Status { configured, connected: false, user_name: None, message: if configured { "Подключите аккаунт и разрешите чтение вашей музыки в SoundCloud. Для входа в настройках приложения SoundCloud должен быть указан Redirect URI Pulse." } else { "Для входа нужны Client ID и Client Secret приложения SoundCloud. Сохраните ключи в разделе «Источники музыки»." }.into(), redirect_uri: REDIRECT.into() },
        Err(error) => Status { configured, connected: false, user_name: None, message: error, redirect_uri: REDIRECT.into() },
    }
}
fn mismatch_hint() -> String {
    format!("Вход SoundCloud не завершён за 5 минут. Если SoundCloud показал «redirect_uri mismatch», откройте настройки своего приложения SoundCloud и добавьте Redirect URI для авторизации: {REDIRECT} — затем нажмите «Войти» ещё раз.")
}
async fn client(actor: &AppHandle) -> Result<reqwest::Client, String> {
    let url=Url::parse(&format!("{API}/me")).map_err(|_| "Некорректный адрес SoundCloud.")?;
    // Reuse the provider's connection pool, proxy and pinned DNS for OAuth.
    let provider=soundcloud_player::catalog(actor)?;
    provider.client_for(&url).await.map_err(|_| "Проверьте доступ к SoundCloud или настройку прокси SoundCloud.".to_string())
}
fn valid_generation(epoch: u64) -> Result<(), String> { if GENERATION.load(Ordering::SeqCst) == epoch { Ok(()) } else { Err("Вход SoundCloud отменён или аккаунт сменён.".into()) } }
async fn json(response: reqwest::Response) -> Result<Value,String> {
    let mut response = response; let code = response.status().as_u16(); let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "SoundCloud прервал ответ.".to_string())? {
        if bytes.len().saturating_add(chunk.len()) > MAX_RESPONSE { return Err("Ответ SoundCloud превышает допустимый размер.".into()); }
        bytes.extend_from_slice(&chunk);
    }
    if (200..300).contains(&code) {
        serde_json::from_slice(&bytes).map_err(|_| "SoundCloud вернул неожиданный ответ.".to_string())
    } else {
        // Report the real HTTP failure before trying to decode a body: a
        // CloudFront/HTML error page must never look like a broken JSON reply.
        let reason = match code { 401 => "Вход истёк. Подключите SoundCloud заново.", 403 => "SoundCloud отклонил запрос: ограничение региона, сети или прав приложения (HTTP 403).", 404 => "SoundCloud не нашёл этот раздел коллекции (HTTP 404).", 429 => "SoundCloud ограничил частоту запросов. Повторите загрузку позже.", _ => "SoundCloud не открыл коллекцию. Повторите позже или проверьте доступность сервиса." };
        Err(format!("{reason} (HTTP {code})"))
    }
}
fn parse_session(value: &Value, client_id: String, previous: Option<&str>) -> Result<Session,String> {
    let access = value["access_token"].as_str().filter(|v| !v.is_empty() && v.len() < 4096).ok_or("SoundCloud не выдал токен входа.")?;
    let refresh = value["refresh_token"].as_str().or(previous).filter(|v| !v.is_empty() && v.len() < 4096).ok_or("SoundCloud не выдал токен для обновления входа.")?;
    let ttl = value["expires_in"].as_u64().filter(|t| *t > 0 && *t < 7_776_000).ok_or("SoundCloud вернул некорректное время действия входа.")?;
    let unix = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs();
    Ok(Session { client_id, access: access.into(), refresh: refresh.into(), expires_at: unix + ttl })
}
fn challenge(verifier: &str) -> String { use base64::Engine; base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes())) }
/// Reads one HTTP request header block without waiting for the peer to close:
/// browsers keep the connection open until Pulse answers.
fn read_request(stream: &mut std::net::TcpStream) -> Option<String> {
    stream.set_read_timeout(Some(Duration::from_millis(400))).ok()?;
    let deadline = std::time::Instant::now() + Duration::from_secs(3);
    let mut bytes = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                bytes.extend_from_slice(&chunk[..n]);
                if bytes.windows(4).any(|window| window == b"\r\n\r\n") || bytes.len() >= 16_384 { break; }
            }
            Err(error) if matches!(error.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut | std::io::ErrorKind::Interrupted) => {
                if std::time::Instant::now() >= deadline { break; }
            }
            Err(_) => break,
        }
        if std::time::Instant::now() >= deadline { break; }
    }
    String::from_utf8(bytes).ok()
}
/// Keeps the OAuth code bound to one loopback origin and one generated state.
fn callback(text: &str, expected: &str, local: &str) -> Result<Option<String>,String> {
    if text.len() > 16_384 || !text.contains("\r\n\r\n") { return Ok(None); }
    let mut line = text.lines().next().ok_or("Некорректный ответ входа.")?.split_whitespace();
    if line.next() != Some("GET") { return Ok(None); }
    let target = line.next().ok_or("Некорректный ответ входа.")?;
    if !matches!(line.next(), Some("HTTP/1.0"|"HTTP/1.1")) || !target.starts_with('/') || target.starts_with("//") { return Ok(None); }
    let hosts: Vec<_> = text.lines().skip(1).take_while(|l| !l.is_empty()).filter_map(|l| l.split_once(':').filter(|(k,_)| k.eq_ignore_ascii_case("host")).map(|(_,v)| v.trim())).collect();
    let url = Url::parse(&format!("http://{local}{target}")).map_err(|_| "Некорректный адрес входа SoundCloud.")?;
    if url.path() != "/soundcloud/pulse-library" || url.fragment().is_some() || hosts != [local] { return Ok(None); }
    let pairs: Vec<_> = url.query_pairs().collect();
    if pairs.iter().filter(|(k,_)| k == "state").count() != 1 || pairs.iter().find(|(k,_)| k == "state").map(|(_,v)| v.as_ref()) != Some(expected) { return Ok(None); }
    if pairs.iter().any(|(k,_)| k == "error") { return Err("Вход в SoundCloud отменён или разрешение не выдано.".into()); }
    if pairs.iter().filter(|(k,_)| k == "code").count() != 1 { return Ok(None); }
    let code = pairs.iter().find(|(k,v)| k == "code" && !v.is_empty() && v.len() < 8192).map(|(_,v)| v.to_string());
    if code.is_none() { return Err("SoundCloud не передал код авторизации. Повторите вход.".into()); }
    Ok(code)
}
fn finish(listener: TcpListener, expected: &str, epoch: u64, mut cancelled: impl FnMut() -> bool) -> Result<String,String> {
    let now = std::time::Instant::now();
    loop {
        valid_generation(epoch)?; if cancelled() { return Err("Вход SoundCloud отменён.".into()); }
        if now.elapsed() > Duration::from_secs(300) { return Err(mismatch_hint()); }
        match listener.accept() {
            Ok((mut stream,_)) => {
                let Some(text) = read_request(&mut stream) else { continue };
                let code = match callback(&text, expected, "127.0.0.1:43824") {
                    Ok(Some(code)) => code,
                    Ok(None) => continue,
                    Err(error) => {
                        let page = "<!doctype html><meta charset=\"utf-8\"><title>Pulse</title><body style=\"background:#111;color:#e9edd3;font:20px system-ui;padding:56px\"><h1>Pulse · SoundCloud</h1><p>Вход не завершён. Вернитесь в Pulse и попробуйте снова.</p>";
                        let _ = write!(stream,"HTTP/1.1 400 Bad Request\r\nContent-Type: text/html; charset=utf-8\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",page.len(),page);
                        let _ = stream.flush();
                        let _ = stream.shutdown(std::net::Shutdown::Write);
                        return Err(error);
                    }
                };
                let body = "<!doctype html><meta charset=\"utf-8\"><title>Pulse</title><body style=\"background:#111;color:#e9edd3;font:20px system-ui;padding:56px\"><h1>Pulse · SoundCloud</h1><p>Вход разрешён. Вернитесь в Pulse, чтобы загрузить личную музыку.</p>";
                let _ = write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",body.len(),body);
                let _ = stream.flush();
                let _ = stream.shutdown(std::net::Shutdown::Write);
                return Ok(code);
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(35)),
            Err(_) => return Err("Не удалось принять разрешение SoundCloud. Повторите вход.".into()),
        }
    }
}
fn open_listener() -> Result<TcpListener,String> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST,43824)).map_err(|_| "Порт 43824 занят. Закройте прежнее окно входа SoundCloud.".to_string())?;
    listener.set_nonblocking(true).map_err(|_| "Не удалось открыть локальный порт входа SoundCloud.".to_string())?; Ok(listener)
}
#[tauri::command]
pub fn soundcloud_owner_status(actor: AppHandle) -> Status { status(&actor) }
#[tauri::command]
pub async fn read_soundcloud_owner(actor: AppHandle, url: String) -> Result<Collection,String> {
    soundcloud_owner_collection(actor,&url).await
}
#[tauri::command]
pub async fn connect_soundcloud_owner(actor: AppHandle) -> Result<Status,String> {
    if CONNECTING.swap(true, Ordering::SeqCst) { return Err("Окно входа SoundCloud уже открыто.".into()); }
    struct Reset; impl Drop for Reset { fn drop(&mut self) { CONNECTING.store(false, Ordering::SeqCst); } }
    let _reset = Reset;
    let (key,secret) = app_key(&actor)?; let id = key.trim().to_string();
    actor.state::<soundcloud_player::SourceState>().begin_connection();
    let listener = open_listener()?;
    let epoch = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let verifier: String = { use base64::Engine; let mut bytes = [0u8; 48]; rand::RngCore::fill_bytes(&mut rand::rngs::OsRng, &mut bytes); base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes) };
    let state = challenge(&verifier); // one-use state bound to this exact redirect
    let pkce = challenge(&verifier);
    let mut url = Url::parse("https://secure.soundcloud.com/authorize").map_err(|_| "Не удалось построить адрес входа SoundCloud.")?;
    url.query_pairs_mut().extend_pairs([("response_type","code"),("client_id",id.trim()),("redirect_uri",REDIRECT),("code_challenge",pkce.as_str()),("code_challenge_method","S256"),("state",state.as_str())]);
    actor.opener().open_url(url.to_string(),None::<String>).map_err(|_| "Не удалось открыть браузер для входа SoundCloud.".to_string())?;
    let actor_cancel = actor.clone();
    let code = tauri::async_runtime::spawn_blocking(move || finish(listener, &state, epoch, || actor_cancel.app_handle().state::<soundcloud_player::SourceState>().connection_cancelled())).await.map_err(|_| "Ожидание входа SoundCloud прервано.".to_string())??;
    valid_generation(epoch)?;
    let request = client(&actor).await?;
    let response = request.post("https://secure.soundcloud.com/oauth/token").form(&[("grant_type","authorization_code"),("client_id",id.as_str()),("client_secret",secret.as_str()),("redirect_uri",REDIRECT),("code",code.as_str()),("code_verifier",verifier.as_str())]).send().await.map_err(|_| "SoundCloud не ответил при завершении входа.".to_string())?;
    let value = json(response).await?;
    let tokens = parse_session(&value,id.clone(),None)?;
    valid_generation(epoch)?;
    entry(&actor)?.set_password(&serde_json::to_string(&tokens).map_err(|_| "Не удалось сохранить вход SoundCloud.")?).map_err(|_| "Системное хранилище не разрешило сохранить вход SoundCloud.".to_string())?;
    Ok(status(&actor))
}
#[tauri::command]
pub fn cancel_soundcloud_owner(actor: AppHandle) -> Result<(),String> { let old=GENERATION.fetch_add(1,Ordering::SeqCst); actor.app_handle().state::<soundcloud_player::SourceState>().cancel_connection(old); Ok(()) }
#[tauri::command]
pub async fn disconnect_soundcloud_owner(actor: AppHandle) -> Result<Status,String> {
    GENERATION.fetch_add(1,Ordering::SeqCst); let _guard = LOCK.lock().await;
    match entry(&actor)?.delete_credential() { Ok(())|Err(crate::credential_store::Error::NoEntry) => Ok(status(&actor)), Err(_) => Err("Не удалось закрыть сессию SoundCloud.".into()) }
}
fn api_url(input: &str, origin: &str) -> Result<Url,String> {
    let url = Url::parse(input).map_err(|_| "SoundCloud вернул некорректную ссылку пагинации.")?;
    // Pagination can use another approved SoundCloud API host, never an arbitrary
    // origin. The bearer token is only sent after this allowlist check.
    let allowed = ["api.soundcloud.com","api-v2.soundcloud.com"];
    if origin != API || url.scheme() != "https" || !allowed.contains(&url.host_str().unwrap_or("")) || url.port().is_some() || !url.username().is_empty() || url.password().is_some() || url.fragment().is_some() || !url.path().starts_with("/") { return Err("Недопустимый адрес следующей страницы SoundCloud.".into()); } Ok(url)
}
fn separator(url: &mut Url) { url.query_pairs_mut().append_pair("linked_partitioning","true").append_pair("limit","50"); }
fn positive_id(value: &Value) -> Option<u64> {
    value.as_u64().or_else(|| value.as_str().and_then(|id| id.parse().ok())).filter(|id| *id > 0)
}
fn urn_numeric(row: &Value, prefix: &str) -> Option<u64> {
    let id = row.get("urn")?.as_str()?.strip_prefix(prefix)?;
    if id.is_empty() || id.len() > 20 || id.starts_with('0') || !id.bytes().all(|byte| byte.is_ascii_digit()) { return None; }
    id.parse::<u64>().ok().filter(|id| *id > 0)
}
fn uri_numeric(row: &Value, prefix: &str) -> Option<u64> {
    let url = Url::parse(row.get("uri")?.as_str()?).ok()?;
    let segments: Vec<_> = url.path_segments()?.filter(|part| !part.is_empty()).collect();
    let id = segments.last()?.strip_prefix(prefix).unwrap_or(segments.last()?);
    if id.is_empty() || id.len() > 20 || id.starts_with('0') || !id.bytes().all(|byte| byte.is_ascii_digit()) { return None; }
    id.parse::<u64>().ok().filter(|id| *id > 0)
}
fn resource_id(row: &Value, prefix: &str) -> Option<u64> {
    // Current OAuth API responses identify resources by `urn` (and `uri`);
    // older responses also carried a numeric `id`. Keep both readable.
    positive_id(&row["id"]).or_else(|| urn_numeric(row, prefix)).or_else(|| uri_numeric(row, prefix))
}
fn track(row: &Value, position: usize) -> Option<service_imports::Entry> {
    if row["kind"].as_str().is_some_and(|kind| kind != "track") { return None; }
    let id = resource_id(row, "soundcloud:tracks:")?;
    service_imports::soundcloud_entry(row,id.to_string(),position)
}
fn descriptor(row: &Value, resource: &str, kind: &str) -> Option<Descriptor> {
    if !matches!(kind,"playlists"|"albums"|"tracks"|"likes") { return None; }
    if kind == "tracks" && row["kind"].as_str() != Some("track") { return None; }
    let prefix = if kind == "tracks" || kind == "likes" { "soundcloud:tracks:" } else { "soundcloud:playlists:" };
    let id = resource_id(row, prefix)?;
    let title = service_imports::string(row,"title");
    if title.is_empty() && kind != "tracks" { return None; }
    let actual_kind=if kind=="playlists" && row["is_album"].as_bool()==Some(true) {"albums"}else{kind};
    Some(Descriptor { service:"soundcloud".into(),source_id:format!("{resource}:{actual_kind}:{id}"),source_url:format!("pulse:soundcloud:{resource}:{actual_kind}:{id}"),title:if title.is_empty(){"Трек без названия".into()}else{title.chars().take(400).collect()},total:if kind == "tracks" { Some(1) } else { row["track_count"].as_u64().and_then(|n| usize::try_from(n).ok()).or_else(|| row["tracks"].as_array().map(Vec::len)) },artwork:service_imports::soundcloud_artwork(row) })
}
async fn refresh_session(actor: &AppHandle, client: &reqwest::Client, key: &str, secret: &str, stored: &mut Session, epoch: u64) -> Result<(),String> {
    let response = client.post("https://secure.soundcloud.com/oauth/token")
        .form(&[("grant_type","refresh_token"),("refresh_token",stored.refresh.as_str()),("client_id",key),("client_secret",secret)])
        .send().await.map_err(|_| "SoundCloud не ответил при обновлении входа.".to_string())?;
    let value = json(response).await?; valid_generation(epoch)?;
    *stored = parse_session(&value,key.to_string(),Some(&stored.refresh))?;
    entry(actor)?.set_password(&serde_json::to_string(stored).map_err(|_| "Не удалось сохранить вход SoundCloud.")?)
        .map_err(|_| "Не удалось сохранить обновлённый вход SoundCloud.".to_string())?;
    Ok(())
}

/// Authenticated API request. GET is used for reading collections, PUT/DELETE
/// for following artists. A 401 response refreshes the OAuth session once.
async fn send_authorized(actor: &AppHandle, input: &str, epoch: u64, method: reqwest::Method) -> Result<reqwest::Response,String> {
    let _lock = LOCK.lock().await; valid_generation(epoch)?;
    let (key,secret) = app_key(actor)?; let client = client(actor).await?;
    let mut stored = session(actor)?.ok_or("Сначала войдите в SoundCloud, чтобы читать личную коллекцию.".to_string())?;
    let url = api_url(input,&API)?;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs();
    if stored.expires_at <= now + 45 { refresh_session(actor,&client,&key,&secret,&mut stored,epoch).await?; }
    // Current SoundCloud OAuth endpoints expect `Authorization: OAuth` and
    // some API revisions still accept Bearer, so fall back after a refresh.
    let request = |access: &str, oauth: bool| {
        let builder = client.request(method.clone(),url.clone());
        if oauth { builder.header(reqwest::header::AUTHORIZATION, format!("OAuth {access}")).send() } else { builder.bearer_auth(access).send() }
    };
    let mut response = request(&stored.access,true).await.map_err(|_| "SoundCloud не ответил. Проверьте подключение.".to_string())?;
    if response.status().as_u16() == 401 {
        refresh_session(actor,&client,&key,&secret,&mut stored,epoch).await?;
        response = request(&stored.access,true).await.map_err(|_| "SoundCloud не ответил. Проверьте подключение.".to_string())?;
        if response.status().as_u16() == 401 {
            response = request(&stored.access,false).await.map_err(|_| "SoundCloud не ответил. Проверьте подключение.".to_string())?;
        }
    }
    Ok(response)
}

async fn bearer(actor: &AppHandle, input: &str, epoch: u64) -> Result<Value,String> {
    let response = send_authorized(actor,input,epoch,reqwest::Method::GET).await?;
    let value = json(response).await; valid_generation(epoch)?; value
}
fn rows<'a>(value: &'a Value, last_id: &'a mut Option<String>) -> Result<Vec<&'a Value>, String> {
    if let Some(values) = value.as_array() { *last_id = None; Ok(values.iter().collect()) }
    else {
        *last_id = value["next_href"].is_string().then(|| "next".to_string());
        value["collection"].as_array().map(|v| v.iter().take(50).collect()).ok_or("SoundCloud не вернул страницу коллекции.".into())
    }
}
#[tauri::command]
pub async fn soundcloud_owner_list(actor: AppHandle) -> Result<Vec<Descriptor>,String> {
    let epoch = GENERATION.load(Ordering::SeqCst); let mut result = vec![];
    let mut seen = HashSet::new();
    // Liked tracks and uploaded tracks are whole-account collections. They
    // need one descriptor each; the collection reader paginates them on
    // demand. The previous code emitted one identical descriptor per item.
    for (path,kind,title) in [("/me/likes/tracks","likes","Мне нравится"),("/me/tracks","tracks","Загруженные треки")] {
        let mut url = Url::parse(&format!("{API}{path}")).map_err(|_| "Некорректный адрес SoundCloud.".to_string())?; separator(&mut url);
        let value = bearer(&actor,url.as_str(),epoch).await?;
        let items = page_rows(&value)?;
        let total = if next_page(&value).is_none() { Some(items.len()) } else { None };
        let source_id = format!("me:{kind}:1");
        seen.insert(source_id.clone());
        result.push(Descriptor { service:"soundcloud".into(), source_id, source_url:format!("pulse:soundcloud:me:{kind}:1"), title:title.into(), total, artwork:None });
    }
    // Liked playlists and own playlists are separate SoundCloud resources.
    for path in ["/me/likes/playlists","/me/playlists"] {
        let mut url = Url::parse(&format!("{API}{path}")).map_err(|_| "Некорректный адрес SoundCloud.".to_string())?; separator(&mut url);
        let mut next = Some(url.to_string());
        for _ in 0..MAX_PAGES {
            let Some(address) = next.take() else { break };
            let value = bearer(&actor,&address,epoch).await?;
            let items = page_rows(&value)?;
            for raw in &items {
                let row = raw.get("playlist").or_else(|| raw.get("track")).unwrap_or(raw);
                let Some(desc) = descriptor(row,"me","playlists") else { continue };
                if !seen.insert(desc.source_id.clone()) { continue; }
                result.push(desc);
                if result.len() >= MAX_ITEMS { return Ok(result); }
            }
            let Some(href) = next_page(&value) else { break };
            if href == address || items.is_empty() { break; }
            next = Some(api_url(href,&API)?.to_string());
        }
    }

    Ok(result)
}
fn rows_len(value: &Value) -> usize { value["collection"].as_array().map(Vec::len).unwrap_or(0) }

fn artist_numeric(value: &str) -> Result<String,String> {
    let trimmed = value.trim();
    let numeric = trimmed.strip_prefix("sc-").unwrap_or(trimmed);
    if numeric.is_empty() || numeric.len() > 20 || numeric.starts_with('0') || !numeric.bytes().all(|b| b.is_ascii_digit()) || numeric.parse::<u64>().ok().filter(|id| *id > 0).is_none() {
        return Err("Некорректный идентификатор исполнителя SoundCloud.".into());
    }
    Ok(numeric.to_string())
}
fn following_path(artist_id: &str) -> Result<String,String> {
    Ok(format!("{API}/me/followings/soundcloud:users:{}", artist_numeric(artist_id)?))
}

fn text_field(row: &Value, key: &str) -> Option<String> {
    row[key].as_str().map(str::trim).filter(|value| !value.is_empty()).map(|value| value.chars().filter(|c| !c.is_control()).take(2000).collect())
}

/// Maps one `/me/followings` user object to the bounded shape used by Pulse.
pub(crate) fn followed_artist(row: &Value) -> Option<FollowedArtist> {
    if row["kind"].as_str().is_some_and(|kind| kind != "user") { return None; }
    let id = resource_id(row, "soundcloud:users:")?;
    let username = text_field(row,"username").or_else(|| text_field(row,"full_name"));
    let name = text_field(row,"full_name").or(username).unwrap_or_else(|| format!("Артист {id}"));
    Some(FollowedArtist {
        id,
        name,
        photo: text_field(row,"avatar_url"),
        permalink_url: text_field(row,"permalink_url"),
        followers: row["followers_count"].as_u64(),
        track_count: row["track_count"].as_u64(),
        description: text_field(row,"description"),
    })
}

pub fn owner_connected(actor: &AppHandle) -> bool { matches!(session(actor), Ok(Some(_))) }

pub async fn soundcloud_owner_followings(actor: AppHandle, limit: usize) -> Result<Vec<FollowedArtist>,String> {
    let limit = limit.clamp(1, 500);
    let epoch = GENERATION.load(Ordering::SeqCst);
    let mut url = Url::parse(&format!("{API}/me/followings")).map_err(|_| "Некорректный адрес SoundCloud.".to_string())?;
    separator(&mut url);
    let mut next = Some(url.to_string());
    let mut result = Vec::new();
    let mut seen = HashSet::new();
    for _ in 0..MAX_FOLLOWING_PAGES {
        let Some(address) = next.take() else { break };
        let value = bearer(&actor,&address,epoch).await?;
        let mut more = None; let items = rows(&value,&mut more)?;
        for raw in &items {
            let Some(artist) = followed_artist(raw) else { continue };
            if seen.insert(artist.id) { result.push(artist); }
            if result.len() >= limit { return Ok(result); }
        }
        if more.is_none() { break; }
        let Some(href) = value["next_href"].as_str().filter(|href| !href.is_empty()) else { break };
        if href == address || rows_len(&value) == 0 { break; }
        next = Some(href.to_string());
    }
    Ok(result)
}

fn follow_http_error(code: u16) -> String {
    match code {
        401 => "Вход SoundCloud истёк. Подключите аккаунт заново.".into(),
        403 => "SoundCloud не разрешил менять подписки. Проверьте разрешения приложения и войдите снова.".into(),
        404 => "SoundCloud не нашёл этого исполнителя. Откройте его страницу заново.".into(),
        429 => "SoundCloud ограничил частоту запросов. Повторите через минуту.".into(),
        _ => format!("SoundCloud не подтвердил подписку (HTTP {code}). Повторите позже."),
    }
}

pub async fn soundcloud_owner_is_following(actor: AppHandle, artist_id: &str) -> Result<bool,String> {
    let epoch = GENERATION.load(Ordering::SeqCst);
    let response = send_authorized(&actor,&following_path(artist_id)?,epoch,reqwest::Method::GET).await?;
    let code = response.status().as_u16();
    if (200..300).contains(&code) { return Ok(true); }
    if code == 404 { return Ok(false); }
    Err(follow_http_error(code))
}

pub async fn soundcloud_owner_set_follow(actor: AppHandle, artist_id: &str, follow: bool) -> Result<bool,String> {
    let epoch = GENERATION.load(Ordering::SeqCst);
    let method = if follow { reqwest::Method::PUT } else { reqwest::Method::DELETE };
    let response = send_authorized(&actor,&following_path(artist_id)?,epoch,method).await?;
    let code = response.status().as_u16();
    if (200..300).contains(&code) { return Ok(follow); }
    if !follow && code == 404 { return Ok(false); }
    Err(follow_http_error(code))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn followed_users_are_mapped_to_bounded_artist_cards() {
        let row = serde_json::json!({
            "id": 42, "kind": "user", "username": "moon", "full_name": "Moon Artist",
            "avatar_url": "https://i1.sndcdn.com/avatar.jpg", "permalink_url": "https://soundcloud.com/moon",
            "followers_count": 100, "track_count": 9, "description": "Electronic producer"
        });
        let artist = followed_artist(&row).unwrap();
        assert_eq!(artist.id, 42);
        assert_eq!(artist.name, "Moon Artist");
        assert_eq!(artist.photo.as_deref(), Some("https://i1.sndcdn.com/avatar.jpg"));
        assert_eq!(artist.followers, Some(100));
        assert_eq!(artist.track_count, Some(9));
        assert_eq!(artist.description.as_deref(), Some("Electronic producer"));
        assert!(followed_artist(&serde_json::json!({"id": 0, "username": "x"})).is_none());
        assert!(followed_artist(&serde_json::json!({"id": 7, "kind": "track"})).is_none());
    }

    #[test]
    fn followed_user_name_falls_back_without_exposing_empty_text() {
        let row = serde_json::json!({"id": "7", "username": "  moon  ", "full_name": "   "});
        let artist = followed_artist(&row).unwrap();
        assert_eq!(artist.id, 7);
        assert_eq!(artist.name, "moon");
        assert_eq!(followed_artist(&serde_json::json!({"id": 8})).unwrap().name, "Артист 8");
    }

    #[test]
    fn following_requests_accept_only_canonical_numeric_artist_ids() {
        assert_eq!(artist_numeric("sc-42").unwrap(), "42");
        assert_eq!(artist_numeric("42").unwrap(), "42");
        for invalid in ["", "0", "042", "sc-42/../admin", "42?x=1"] {
            assert!(artist_numeric(invalid).is_err(), "{invalid}");
        }
        assert!(follow_http_error(403).contains("не разрешил"));
        assert!(follow_http_error(429).contains("частоту"));
    }

    #[test]
    fn callback_uri_matches_listener_and_is_reported_to_the_setup_ui() {
        let redirect = Url::parse(REDIRECT).unwrap();
        assert_eq!(redirect.scheme(), "http");
        assert_eq!(redirect.host_str(), Some("127.0.0.1"));
        assert_eq!(redirect.port(), Some(43824));
        assert_eq!(redirect.path(), "/soundcloud/pulse-library");
        assert!(redirect.query().is_none());
        // The local HTTP parser in finish() must accept the same address the provider redirects to.
        let state = "expected-state";
        let request = format!("GET /soundcloud/pulse-library?code=abc&state={state} HTTP/1.1\r\nHost: 127.0.0.1:43824\r\n\r\n");
        assert_eq!(callback(&request, state, "127.0.0.1:43824").unwrap().as_deref(), Some("abc"));
    }

    #[test]
    fn timeout_explains_redirect_uri_mismatch_with_exact_callback() {
        let hint = mismatch_hint();
        assert!(hint.contains("redirect_uri mismatch"));
        assert!(hint.contains(REDIRECT));
    }

    #[test]
    fn accepts_a_browser_callback_that_stays_open_until_pulse_answers() {
        use std::io::Read;
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let address = listener.local_addr().unwrap();
        listener.set_nonblocking(true).unwrap();
        let epoch = GENERATION.load(Ordering::SeqCst);
        let server = std::thread::spawn(move || finish(listener, "expected-state", epoch, || false));
        let mut browser = std::net::TcpStream::connect(address).unwrap();
        browser.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        // A real browser sends the header block and then waits for the response
        // without closing its side of the connection.
        browser.write_all(b"GET /soundcloud/pulse-library?code=auth-code&state=expected-state HTTP/1.1\r\nHost: 127.0.0.1:43824\r\nConnection: keep-alive\r\n\r\n").unwrap();
        browser.flush().unwrap();
        let mut response = String::new();
        browser.read_to_string(&mut response).unwrap();
        assert!(response.starts_with("HTTP/1.1 200 OK"), "{response}");
        assert!(response.contains("Вход разрешён"));
        assert_eq!(server.join().unwrap().unwrap(), "auth-code");
    }

    #[test]
    fn declined_consent_reports_immediately_instead_of_waiting_for_timeout() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let address = listener.local_addr().unwrap();
        listener.set_nonblocking(true).unwrap();
        let epoch = GENERATION.load(Ordering::SeqCst);
        let server = std::thread::spawn(move || finish(listener, "expected-state", epoch, || false));
        let mut browser = std::net::TcpStream::connect(address).unwrap();
        browser.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        browser.write_all(b"GET /soundcloud/pulse-library?error=access_denied&state=expected-state HTTP/1.1\r\nHost: 127.0.0.1:43824\r\n\r\n").unwrap();
        browser.flush().unwrap();
        let mut response = String::new();
        browser.read_to_string(&mut response).unwrap();
        assert!(response.starts_with("HTTP/1.1 400 Bad Request"), "{response}");
        assert!(server.join().unwrap().unwrap_err().contains("отменён"));
    }

    #[test]
    fn current_urn_payloads_supply_track_playlist_and_artist_ids() {
        let track_row = serde_json::json!({
            "kind":"track","urn":"soundcloud:tracks:1234","title":"Song","duration":40000,
            "user":{"kind":"user","urn":"soundcloud:users:42","username":"Artist"}
        });
        let entry = track(&track_row,0).unwrap();
        assert_eq!(entry.source_id,"1234");
        assert_eq!(entry.artists,vec!["Artist".to_string()]);

        let playlist_row = serde_json::json!({"kind":"playlist","urn":"soundcloud:playlists:12345","title":"Set","track_count":2});
        let playlist = descriptor(&playlist_row,"me","playlists").unwrap();
        assert_eq!(playlist.source_id,"me:playlists:12345");
        assert_eq!(playlist.source_url,"pulse:soundcloud:me:playlists:12345");
        assert_eq!(playlist.total,Some(2));

        let artist_row = serde_json::json!({"kind":"user","urn":"soundcloud:users:42","username":"moon","full_name":"Moon Artist"});
        assert_eq!(followed_artist(&artist_row).unwrap().id,42);
        assert_eq!(following_path("sc-42").unwrap(),"https://api.soundcloud.com/me/followings/soundcloud:users:42");
    }

    #[test]
    fn owner_collection_urls_accept_current_and_legacy_separators() {
        for url in ["pulse:soundcloud:me:likes:1","pulse:soundcloud:me|likes|1","pulse:soundcloud:public:playlists:77"] {
            let target = collection_target(url).unwrap();
            assert!(!target.resource.is_empty());
            assert!(!target.kind.is_empty());
            assert!(target.id.bytes().all(|byte| byte.is_ascii_digit()));
        }
        for invalid in ["pulse:soundcloud:me:likes","pulse:soundcloud:unknown:likes:1","pulse:soundcloud:me:likes:../x","pulse:soundcloud:public:tracks:1"] {
            assert!(collection_target(invalid).is_err(),"{invalid}");
        }
    }

    #[test]
    fn owner_collection_endpoints_match_the_current_soundcloud_api() {
        assert_eq!(collection_seed("me","likes","1").unwrap(),CollectionSeed::Tracks("https://api.soundcloud.com/me/likes/tracks".into()));
        assert_eq!(collection_seed("me","tracks","1").unwrap(),CollectionSeed::Tracks("https://api.soundcloud.com/me/tracks".into()));
        for (resource,kind) in [("me","playlists"),("me","albums"),("public","playlists"),("public","albums")] {
            assert_eq!(collection_seed(resource,kind,"77").unwrap(),CollectionSeed::Playlist {
                metadata:"https://api.soundcloud.com/playlists/soundcloud:playlists:77".into(),
                tracks:"https://api.soundcloud.com/playlists/soundcloud:playlists:77/tracks".into(),
            });
        }
        assert!(collection_seed("public","likes","1").is_err());
    }
}
#[derive(Debug, PartialEq, Eq)]
struct CollectionTarget<'a> { resource: &'a str, kind: &'a str, id: &'a str }

fn collection_target(url: &str) -> Result<CollectionTarget<'_>,String> {
    let path = url.strip_prefix("pulse:soundcloud:").ok_or("Некорректная коллекция SoundCloud.")?;
    // Current descriptors use `pulse:soundcloud:me:likes:1`; accept the
    // earlier pipe-separated form as well so saved imports keep working.
    let parts: Vec<_> = path.split(|ch| ch == ':' || ch == '|').collect();
    if parts.len() != 3 { return Err("Некорректная коллекция SoundCloud.".into()); }
    let (resource,kind,id) = (parts[0],parts[1],parts[2]);
    if !matches!(resource,"public"|"me") || !matches!(kind,"playlists"|"albums"|"likes"|"tracks") || id.is_empty() || id.len() > 24 || !id.bytes().all(|b|b.is_ascii_digit()) { return Err("Некорректная коллекция SoundCloud.".into()); }
    if resource == "public" && !matches!(kind,"playlists"|"albums") { return Err("Поддерживаются публичные плейлисты и альбомы SoundCloud.".into()); }
    Ok(CollectionTarget { resource, kind, id })
}

#[derive(Debug, PartialEq, Eq)]
enum CollectionSeed { Tracks(String), Playlist { metadata: String, tracks: String } }

fn collection_seed(resource: &str, kind: &str, id: &str) -> Result<CollectionSeed,String> {
    match (resource,kind) {
        ("me","likes") => Ok(CollectionSeed::Tracks(format!("{API}/me/likes/tracks"))),
        ("me","tracks") => Ok(CollectionSeed::Tracks(format!("{API}/me/tracks"))),
        ("me","playlists") | ("me","albums") | ("public","playlists") | ("public","albums") => {
            // The current API exposes every playlist/album through playlist
            // URNs. `/me/albums` and numeric `/playlists/{id}` are legacy.
            let urn = format!("soundcloud:playlists:{id}");
            Ok(CollectionSeed::Playlist { metadata: format!("{API}/playlists/{urn}"), tracks: format!("{API}/playlists/{urn}/tracks") })
        }
        _ => Err("Некорректная коллекция SoundCloud.".into()),
    }
}

fn page_rows(value: &Value) -> Result<Vec<&Value>,String> {
    if let Some(items) = value.as_array() { Ok(items.iter().collect()) }
    else { value["collection"].as_array().map(|items| items.iter().collect()).ok_or("SoundCloud не вернул страницу коллекции.".into()) }
}

fn next_page(value: &Value) -> Option<&str> {
    value["next_href"].as_str().filter(|href| !href.is_empty())
}

pub async fn soundcloud_owner_collection(actor: AppHandle, url: &str) -> Result<Collection,String> {
    let epoch = GENERATION.load(Ordering::SeqCst);
    let target = collection_target(url)?;
    let (resource,kind,id) = (target.resource,target.kind,target.id);
    let seed = collection_seed(resource,kind,id)?;
    let (title,description,artwork,source_url,mut total,mut next) = match seed {
        CollectionSeed::Tracks(path) => {
            let mut address = Url::parse(&path).map_err(|_| "Некорректный адрес SoundCloud.".to_string())?; separator(&mut address);
            let fallback = if kind == "likes" { "Мне нравится · SoundCloud" } else { "Загруженные треки · SoundCloud" };
            (fallback.to_string(),String::new(),None,String::new(),None,Some(address.to_string()))
        }
        CollectionSeed::Playlist { metadata: metadata_path, tracks: tracks_path } => {
            let mut metadata_url = Url::parse(&metadata_path).map_err(|_| "Некорректный адрес SoundCloud.".to_string())?;
            metadata_url.query_pairs_mut().append_pair("show_tracks","false");
            let metadata = bearer(&actor,metadata_url.as_str(),epoch).await?;
            if metadata["kind"].as_str().is_some_and(|value| !matches!(value,"playlist"|"album")) { return Err("SoundCloud не подтвердил плейлист.".into()); }
            let fallback = if kind == "albums" { "Сохранённый альбом · SoundCloud" } else { "Плейлист · SoundCloud" };
            let title = service_imports::string(&metadata,"title");
            let title = if title.is_empty() { fallback.to_string() } else { title.chars().take(400).collect() };
            let description = service_imports::string(&metadata,"description");
            let artwork = service_imports::soundcloud_artwork(&metadata);
            let total = metadata["track_count"].as_u64().and_then(|count| usize::try_from(count).ok());
            let source_url = if resource == "public" { metadata["permalink_url"].as_str().filter(|link| link.starts_with("https://soundcloud.com/")).unwrap_or("").to_string() } else { String::new() };
            let mut address = Url::parse(&tracks_path).map_err(|_| "Некорректный адрес SoundCloud.".to_string())?; separator(&mut address);
            (title,description,artwork,source_url,total,Some(address.to_string()))
        }
    };
    let mut entries = Vec::new(); let mut warnings = Vec::new(); let mut complete = false;
    let mut seen = HashSet::new(); let mut count = 0usize; let mut failures = 0usize;
    for _ in 0..MAX_PAGES {
        let Some(address) = next.take() else { complete = warnings.is_empty(); break };
        if !seen.insert(address.clone()) { warnings.push("SoundCloud повторил страницу. Полученная часть сохранена.".into()); break; }
        let value = match bearer(&actor,&address,epoch).await { Ok(value) => value, Err(error) if !entries.is_empty() => { valid_generation(epoch)?; warnings.push(error); break }, Err(error) => return Err(error) };
        let items = match page_rows(&value) { Ok(items) => items, Err(error) if !entries.is_empty() => { warnings.push(error); break }, Err(error) => return Err(error) };
        for raw in &items {
            if count >= MAX_ITEMS { warnings.push("За один раз можно импортировать до 20 000 записей.".into()); break; }
            let row = raw.get("track").unwrap_or(raw);
            match track(row,entries.len()) { Some(entry) => entries.push(entry), None => failures += 1 }
            count += 1;
        }
        if count >= MAX_ITEMS { break; }
        if let Some(href) = next_page(&value) {
            let parsed = api_url(href,&API)?;
            if parsed.as_str() == address || items.is_empty() { warnings.push("SoundCloud повторил страницу. Полученная часть сохранена.".into()); break; }
            next = Some(parsed.to_string());
        } else { complete = true; break; }
    }
    if next.is_some() && warnings.is_empty() { warnings.push("Полученная часть достигла лимита пагинации.".into()); }
    if failures > 0 { complete = false; warnings.push(format!("Несколько записей ({failures}) не относятся к трекам и не добавлены. Исходные позиции остальных сохранены.")); }
    if let Some(expected) = total {
        if expected != count && warnings.is_empty() {
            complete = false;
            warnings.push(format!("Получено {count} из {expected} записей. Часть коллекции недоступна."));
        }
    }
    if complete && warnings.is_empty() { total = Some(count); }
    if entries.is_empty() && total.unwrap_or(count) > 0 { return Err("В коллекции SoundCloud не удалось прочитать допустимые записи.".into()); }
    let complete = complete && warnings.is_empty() && failures == 0 && total.is_none_or(|expected| expected == count);
    valid_generation(epoch)?;
    Ok(Collection { service:"soundcloud".into(),source_id:format!("{resource}:{kind}:{id}"),source_url,title,description,artwork,total,complete,warnings,entries })
}

