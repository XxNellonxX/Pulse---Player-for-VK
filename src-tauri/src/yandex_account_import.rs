//! First-party, metadata-only personal collection bridge. The normal Yandex
//! login remains inside an isolated persistent WebView; no session credentials
//! are extracted. These windows have no Tauri IPC capabilities.
use serde_json::{json, Value};
use std::{collections::HashSet, sync::{atomic::{AtomicU64, Ordering}, Arc, Mutex}, time::Duration};
use tauri::{AppHandle, Manager, WebviewWindow};
use url::Url;

pub(crate) const LABEL: &str = "yandex-collection-import";
const SCRIPT: &str = include_str!("yandex_import.js");
const MAX_PAYLOAD: usize = 12 * 1024 * 1024;
static GENERATION: AtomicU64 = AtomicU64::new(0);
static NAVIGATION: AtomicU64 = AtomicU64::new(0);
static OPERATION: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static SESSION: Mutex<Option<Session>> = Mutex::new(None);

#[derive(Clone)]
struct Session { uid: String, name: String, descriptors: HashSet<String> }
fn numeric(value: &str) -> bool { !value.is_empty() && value.len() <= 19 && value.bytes().all(|b| b.is_ascii_digit()) }
fn origin(url: &Url) -> bool {
    url.scheme() == "https" && url.username().is_empty() && url.password().is_none() && url.port_or_known_default() == Some(443)
        && matches!(url.host_str(), Some("music.yandex.ru"|"music.yandex.com"|"music.yandex.kz"|"music.yandex.by"|"music.yandex.uz"))
}
fn yandex_host(host: &str) -> bool {
    ["yandex.ru", "yandex.com", "yandex.net", "yandex.kz", "yandex.by", "yandex.uz", "yandex.com.tr", "yandex.az", "ya.ru"]
        .iter().any(|domain| host == *domain || host.ends_with(&format!(".{domain}")))
}
fn navigation_allowed(url: &Url) -> bool {
    if origin(url) { return true; }
    url.scheme() == "https" && url.username().is_empty() && url.password().is_none() && url.port_or_known_default() == Some(443)
        && url.host_str().is_some_and(yandex_host)
}
fn music_url() -> Url { Url::parse("https://music.yandex.ru/collection").unwrap() }
fn auth_url() -> Url {
    let mut url = Url::parse("https://passport.yandex.ru/auth/").unwrap();
    url.query_pairs_mut()
        .append_pair("retpath", "https://music.yandex.ru/collection")
        .append_pair("origin", "musicperf")
        .append_pair("lang", "ru");
    url
}
fn auth_page(url: &Url) -> bool {
    url.scheme() == "https" && url.username().is_empty() && url.password().is_none() && url.port_or_known_default() == Some(443)
        && url.host_str().is_some_and(|host| host.ends_with(".passport.yandex.ru") || host == "passport.yandex.ru"
            || host.starts_with("id.yandex.") || host.starts_with("auth.yandex.") || host.starts_with("sso.") || host == "ya.ru")
}
fn check(epoch: u64) -> Result<(), String> { if GENERATION.load(Ordering::SeqCst) == epoch { Ok(()) } else { Err("Импорт Яндекса отменён или аккаунт отключён.".into()) } }
fn session_file(app: &AppHandle) -> std::path::PathBuf { crate::data_dir(app).join("yandex-session.json") }
fn session_value(session: &Session) -> Value {
    let mut descriptors: Vec<_> = session.descriptors.iter().cloned().collect();
    descriptors.sort();
    json!({"version": 1, "uid": &session.uid, "name": &session.name, "descriptors": descriptors})
}
fn parse_session(value: &Value) -> Option<Session> {
    if value["version"] != 1 { return None; }
    let uid = value["uid"].as_str().filter(|v| numeric(v) && *v != "0" && !v.starts_with('0'))?.to_string();
    let name: String = value["name"].as_str().unwrap_or("Яндекс Музыка").chars().filter(|c| !c.is_control()).take(200).collect();
    let descriptors = value["descriptors"].as_array().map_or_else(HashSet::new, |rows| rows.iter().filter_map(|row| row.as_str()).filter(|row| valid_url(row)).take(40001).map(str::to_string).collect());
    Some(Session { uid, name, descriptors })
}
fn save_session(app: &AppHandle, session: &Session) {
    let path = session_file(app);
    if let Some(parent) = path.parent() { let _ = std::fs::create_dir_all(parent); }
    let temporary = path.with_extension("json.tmp");
    if std::fs::write(&temporary, session_value(session).to_string()).is_ok() { let _ = std::fs::rename(&temporary, &path); }
}
fn load_session(app: &AppHandle) -> Option<Session> {
    let value: Value = serde_json::from_str(&std::fs::read_to_string(session_file(app)).ok()?).ok()?;
    parse_session(&value)
}
fn restore(app: &AppHandle) -> Option<Session> {
    let mut saved = SESSION.lock().unwrap();
    if saved.is_none() { *saved = load_session(app); }
    saved.clone()
}
fn clear_session(app: &AppHandle) { let _ = std::fs::remove_file(session_file(app)); let _ = std::fs::remove_file(session_file(app).with_extension("json.tmp")); }
pub fn status(app: &AppHandle) -> Value {
    let saved = restore(app);
    json!({"configured":true,"connected":saved.is_some(),"userName":saved.as_ref().map(|s|s.name.clone()),"message":if saved.is_some(){"Аккаунт подтверждён в официальном окне Яндекса и запомнен. Поиск и воспроизведение идут через официальную сессию; метаданные коллекции читаются отдельно."}else{"Подключите Яндекс Музыку через обычный вход в официальном окне. Поиск и 30-секундные фрагменты доступны и без входа. Пароли и токены не передаются в Pulse."}})
}
pub fn cancel() { let _session=SESSION.lock().unwrap(); GENERATION.fetch_add(1, Ordering::SeqCst); }
pub async fn disconnect(app: AppHandle) -> Result<Value, String> {
    { let mut session=SESSION.lock().unwrap(); GENERATION.fetch_add(1,Ordering::SeqCst); *session=None; }
    clear_session(&app);
    if let Some(window) = app.get_webview_window(LABEL) { crate::window_present::close(&window); }
    Ok(status(&app))
}
fn profile(app: &AppHandle) -> std::path::PathBuf { crate::data_dir(app).join("yandex-collection-webview") }
#[cfg(target_os = "macos")]
fn profile_identifier(app: &AppHandle) -> [u8;16] {
    use sha2::{Digest, Sha256}; let hash = Sha256::digest(profile(app).to_string_lossy().as_bytes()); let mut id=[0;16]; id.copy_from_slice(&hash[..16]); id
}
fn open(app: &AppHandle, visible: bool, target: Url) -> Result<WebviewWindow, String> {
    if let Some(window) = app.get_webview_window(LABEL) { if visible { crate::window_present::present(&window); } return Ok(window); }
    let popup_app = app.clone();
    let builder=tauri::WebviewWindowBuilder::new(app,LABEL,tauri::WebviewUrl::External(target))
        .title("Яндекс Музыка · вход для импорта в Pulse").inner_size(1100.,780.).visible(visible)
        .on_navigation(|url| { let allowed=navigation_allowed(url); if allowed { NAVIGATION.fetch_add(1,Ordering::SeqCst); } allowed })
        .on_new_window(move |url,_| { if navigation_allowed(&url) { if let Some(window)=popup_app.get_webview_window(LABEL) { let _=window.navigate(url); crate::window_present::present(&window); } } tauri::webview::NewWindowResponse::Deny });
    #[cfg(not(target_os="macos"))]
    let builder=builder.data_directory(profile(app));
    #[cfg(target_os="macos")]
    let builder=builder.data_store_identifier(profile_identifier(app));
    #[cfg(target_os="android")]
    // The mobile music site has no desktop collection page for the importer.
    let builder=builder.activity_name("YandexWebviewActivity").user_agent(crate::DESKTOP_WEB_USER_AGENT);
    builder.build().map_err(|_|"Не удалось открыть официальное окно Яндекс Музыки.".into())
}
pub(crate) async fn evaluate(window: &WebviewWindow, script: String) -> Result<Value,String> {
    let (sender,receiver)=tokio::sync::oneshot::channel(); let sender=Arc::new(Mutex::new(Some(sender)));
    window.eval_with_callback(script,move|value|{if let Some(sender)=sender.lock().unwrap().take(){let _=sender.send(value);}}).map_err(|_|"Окно Яндекса закрыто.")?;
    let raw=tokio::time::timeout(Duration::from_secs(8),receiver).await.map_err(|_|"Окно Яндекса не ответило вовремя.")?.map_err(|_|"Окно Яндекса закрыто.")?;
    if raw.len()>MAX_PAYLOAD{return Err("Метаданные Яндекса превышают лимит 12 МБ. Импортируйте коллекцию частями.".into());}
    serde_json::from_str(&raw).map_err(|_|"Яндекс вернул некорректный ответ страницы.".into())
}
async fn run(app:&AppHandle,window:&WebviewWindow,input:Value,epoch:u64,seconds:u64)->Result<Value,String>{
    check(epoch)?; if !app.get_webview_window(LABEL).is_some_and(|w|w.url().ok().is_some_and(|u|origin(&u))){return Err("Завершите вход на официальной странице Яндекс Музыки.".into());}
    let nav=NAVIGATION.load(Ordering::SeqCst); let key=format!("ya-{}-{}",epoch,rand::random::<u64>()); let encoded=serde_json::to_string(&key).unwrap();
    let scope="if(window.top!==window.self||!['https://music.yandex.ru','https://music.yandex.com','https://music.yandex.kz','https://music.yandex.by','https://music.yandex.uz'].includes(location.origin))return {complete:true,error:'Страница Яндекса изменилась.'};";
    let start=evaluate(window,format!("(()=>{{{scope}{SCRIPT};return {{accepted:window.__PULSE_YANDEX_IMPORT__?.start({encoded},{input})===true}};}})()")).await?;
    if start["accepted"]!=true{return Err("Официальная страница Яндекса ещё не готова к импорту.".into());}
    let deadline=tokio::time::Instant::now()+Duration::from_secs(seconds);
    let result=loop{
        if let Err(error)=check(epoch){break Err(error);}
        if NAVIGATION.load(Ordering::SeqCst)!=nav{break Err("Страница или аккаунт Яндекса изменились. Повторите импорт.".into());}
        if !app.get_webview_window(LABEL).is_some_and(|w|w.url().ok().is_some_and(|u|origin(&u))){break Err("Окно Яндекса закрыто или перешло на другую страницу.".into());}
        let receipt=match evaluate(window,format!("(()=>{{{scope}return window.__PULSE_YANDEX_IMPORT__?.read({encoded})||{{complete:true,error:'Страница Яндекса изменилась.'}};}})()")).await{Ok(v)=>v,Err(e)=>break Err(e)};
        if receipt["complete"]==true{if let Some(error)=receipt["error"].as_str(){break Err(error.chars().take(500).collect());}break receipt.get("result").cloned().ok_or("Яндекс не вернул метаданные.".into());}
        if tokio::time::Instant::now()>=deadline{break Err("Яндекс не завершил чтение коллекции вовремя. Попробуйте отдельные плейлисты или экспорт CSV/JSON.".into());}
        tokio::time::sleep(Duration::from_millis(250)).await;
    };
    let _=window.eval(format!("window.__PULSE_YANDEX_IMPORT__?.cancel({encoded})")); check(epoch)?; result
}
pub(crate) async fn ensure_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    let window = match app.get_webview_window(LABEL) { Some(window) => window, None => open(app, false, music_url())? };
    let deadline = tokio::time::Instant::now() + Duration::from_secs(30);
    loop {
        if app.get_webview_window(LABEL).is_none() { return Err("Окно Яндекса закрыто. Подключите Яндекс Музыку заново.".into()); }
        if window.url().ok().is_some_and(|url| origin(&url)) { return Ok(window); }
        if tokio::time::Instant::now() >= deadline {
            crate::window_present::present(&window);
            return Err("Сессия Яндекс Музыки истекла. Войдите в открывшемся окне и повторите получение коллекции.".into());
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
}
async fn run_ready(app: &AppHandle, window: &WebviewWindow, input: Value, epoch: u64, seconds: u64) -> Result<Value, String> {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(30);
    loop {
        match run(app, window, input.clone(), epoch, seconds).await {
            Ok(value) => return Ok(value),
            Err(error) => {
                let ready = error.contains("ещё не готова") || error.contains("не ответило вовремя");
                if !ready || tokio::time::Instant::now() >= deadline { return Err(error); }
            }
        }
        tokio::time::sleep(Duration::from_millis(700)).await;
    }
}
pub async fn connect(app:AppHandle)->Result<Value,String>{
    #[cfg(target_os = "android")]
    if !app.supports_multiple_windows() {
        return Err("Вход в Яндекс Музыку во встроенном окне требует Android 12L или новее. Используйте импорт плейлиста по ссылке или CSV / JSON.".into());
    }
    let _lock=OPERATION.try_lock().map_err(|_|"Импорт Яндекса уже выполняется.")?;
    let epoch={let mut session=SESSION.lock().unwrap();let epoch=GENERATION.fetch_add(1,Ordering::SeqCst)+1;*session=None;epoch};
    let window=open(&app, true, auth_url())?;
    let mut last=String::new();
    // A hidden music window may still have an active first-party session. Read
    // it once; anonymous or expired sessions are sent directly to the Yandex
    // auth form instead of waiting for a popup from music.yandex.ru.
    if window.url().ok().is_some_and(|url| origin(&url)) {
        match run(&app,&window,json!({"action":"connect"}),epoch,4).await{
            Ok(value)=>{
                let uid=value["uid"].as_str().filter(|v|numeric(v)&&*v!="0"&&!v.starts_with('0')).ok_or("Яндекс не подтвердил аккаунт.")?.to_string();
                let name=value["userName"].as_str().unwrap_or("Яндекс Музыка").chars().filter(|c|!c.is_control()).take(200).collect();
                {let mut saved=SESSION.lock().unwrap();check(epoch)?;*saved=Some(Session{uid,name,descriptors:HashSet::new()});if let Some(session)=saved.as_ref(){save_session(&app,session);}}
                crate::window_present::return_to_player(&window);return Ok(status(&app));
            }
            Err(error)=>last=error,
        }
        if let Ok(current)=window.url() {
            if origin(&current) { let _=window.navigate(auth_url()); }
        }
    } else if let Ok(current)=window.url() {
        if !auth_page(&current) { let _=window.navigate(auth_url()); }
    }
    crate::window_present::present(&window);
    let deadline=tokio::time::Instant::now()+Duration::from_secs(180);
    while tokio::time::Instant::now()<deadline{
        check(epoch)?;if app.get_webview_window(LABEL).is_none(){return Err("Окно входа Яндекса закрыто.".into());}
        if window.url().ok().is_some_and(|url|origin(&url)){
            match run(&app,&window,json!({"action":"connect"}),epoch,25).await{
                Ok(value)=>{let uid=value["uid"].as_str().filter(|v|numeric(v)&&*v!="0"&&!v.starts_with('0')).ok_or("Яндекс не подтвердил аккаунт.")?.to_string(); let name=value["userName"].as_str().unwrap_or("Яндекс Музыка").chars().filter(|c|!c.is_control()).take(200).collect();{let mut saved=SESSION.lock().unwrap();check(epoch)?;*saved=Some(Session{uid,name,descriptors:HashSet::new()});if let Some(session)=saved.as_ref(){save_session(&app,session);}}crate::window_present::return_to_player(&window);return Ok(status(&app));},Err(error)=>last=error,
            }
        }
        tokio::time::sleep(Duration::from_millis(800)).await;
    }
    Err(if last.is_empty(){"Вход в Яндекс Музыку не завершён за 3 минуты. Завершите его в открытом окне и повторите подключение.".into()}else{last})
}
pub async fn list(app:AppHandle)->Result<Value,String>{
    let _lock=OPERATION.try_lock().map_err(|_|"Импорт Яндекса уже выполняется.")?;let current=restore(&app).ok_or("Сначала подключите аккаунт Яндекс Музыки.")?;let epoch=GENERATION.load(Ordering::SeqCst);let window=ensure_window(&app).await?;
    let mut result=normalize_numbers(run_ready(&app,&window,json!({"action":"list","uid":current.uid}),epoch,180).await?);
    let rows=result.as_array_mut().filter(|r|r.len()<=40001).ok_or("Яндекс вернул неверный список плейлистов.")?;let mut keys=HashSet::new();
    for row in rows{let url=row["sourceUrl"].as_str().ok_or("Некорректная ссылка коллекции Яндекса.")?.to_string();let expected=expected_id(&url,&current.uid).ok_or("Некорректная ссылка коллекции Яндекса.")?;if row["service"]!="yandex"||row["sourceId"]!=expected||!valid_text(&row["title"],500,false)||!valid_total(&row["total"]){return Err("Яндекс вернул некорректные данные плейлиста.".into());}sanitize_artwork(row);keys.insert(url);}
    let mut saved=SESSION.lock().unwrap();check(epoch)?;if saved.as_ref().map_or(true,|s|s.uid!=current.uid){return Err("Аккаунт Яндекса изменился.".into());}saved.as_mut().unwrap().descriptors=keys;if let Some(session)=saved.as_ref(){save_session(&app,session);}drop(saved);
    // Android: a window created for this read covers the player while the
    // collection loads; hand the screen back once the data is in.
    #[cfg(target_os = "android")]
    crate::window_present::return_to_player(&window);
    Ok(result)
}
fn valid_url(value:&str)->bool{
    if value=="pulse:yandex:liked"{return true;}let parts:Vec<_>=value.split(':').collect();parts.len()==5&&parts[..3]==["pulse","yandex","playlist"]&&numeric(parts[3])&&parts[3]!="0"&&!parts[3].starts_with('0')&&numeric(parts[4])&&!parts[4].starts_with('0')&&parts[4].parse::<u64>().is_ok_and(|v|v<=9_007_199_254_740_991)
}
pub async fn read(app:AppHandle,url:String)->Result<Value,String>{
    let _lock=OPERATION.try_lock().map_err(|_|"Импорт Яндекса уже выполняется.")?;let current=restore(&app).ok_or("Сначала подключите аккаунт Яндекс Музыки.")?;
    if !valid_url(&url)||!current.descriptors.contains(&url){return Err("Выберите плейлист из заново загруженной коллекции этого аккаунта Яндекса.".into());}
    let epoch=GENERATION.load(Ordering::SeqCst);let window=ensure_window(&app).await?;
    let result=run_ready(&app,&window,json!({"action":"read","uid":current.uid,"url":url}),epoch,600).await?;
    if result["service"]!="yandex"||result["sourceUrl"]!=url||result["entries"].as_array().map_or(true,|rows|rows.len()>20000){return Err("Яндекс вернул некорректную коллекцию.".into());}
    let mut result=normalize_numbers(result);let expected=expected_id(&url,&current.uid).ok_or("Некорректный идентификатор коллекции Яндекса.")?;if result["sourceId"]!=expected{return Err("Яндекс вернул другой плейлист. Импорт отменён.".into());}validate_collection(&result)?;sanitize_artwork(&mut result);for row in result["entries"].as_array_mut().unwrap(){sanitize_artwork(row);}let saved=SESSION.lock().unwrap();check(epoch)?;if saved.as_ref().map_or(true,|s|s.uid!=current.uid){return Err("Аккаунт Яндекса изменился.".into());}drop(saved);
    #[cfg(target_os = "android")]
    crate::window_present::return_to_player(&window);
    Ok(result)
}
fn expected_id(value:&str,uid:&str)->Option<String>{if !valid_url(value){return None;}Some(if value=="pulse:yandex:liked"{format!("{uid}:3")}else{value.trim_start_matches("pulse:yandex:playlist:").to_string()})}
fn valid_total(value:&Value)->bool{value.is_null()||value.as_u64().is_some_and(|n|n<=1_000_000)}
fn valid_text(value:&Value,max:usize,empty:bool)->bool{value.as_str().is_some_and(|s|(empty||!s.trim().is_empty())&&s.chars().count()<=max&&!s.chars().any(char::is_control))}
fn sanitize_artwork(value:&mut Value){let valid=value["artwork"].as_str().is_some_and(|s|s.len()<=4096&&Url::parse(s).is_ok_and(|u|u.scheme()=="https"&&u.username().is_empty()&&u.password().is_none()&&u.port_or_known_default()==Some(443)&&u.host_str().is_some_and(|h|h=="yandex.net"||h.ends_with(".yandex.net")||h=="yandex.ru"||h.ends_with(".yandex.ru"))));if !valid{value["artwork"]=Value::Null;}}
fn validate_collection(value:&Value)->Result<(),String>{
    let rows=value["entries"].as_array().ok_or("В ответе Яндекса нет списка метаданных.")?;
    let complete=value["complete"].as_bool().ok_or("Яндекс не подтвердил состояние коллекции.")?;
    if !valid_total(&value["total"])||!valid_text(&value["title"],1000,false)||!valid_text(&value["description"],2000,true)||value["warnings"].as_array().map_or(true,|rows|rows.len()>30||rows.iter().any(|row|!valid_text(row,1000,false))){return Err("Яндекс вернул некорректное описание коллекции.".into());}let mut previous=None;
    for (index,row) in rows.iter().enumerate(){
        let position=row["position"].as_u64().filter(|v|*v<20000).ok_or("Некорректный порядок треков Яндекса.")?;
        if previous.is_some_and(|v|position<=v)||complete&&position!=index as u64{return Err("Яндекс вернул повторяющийся или неполный порядок треков.".into());}previous=Some(position);
        if row["sourceId"].as_str().map_or(true,|v|!numeric(v)||v=="0")||!valid_text(&row["title"],1000,false)||!valid_text(&row["album"],500,true)||row["artists"].as_array().map_or(true,|v|v.is_empty()||v.len()>30||v.iter().any(|s|!valid_text(s,200,false)))||row["duration"].as_f64().map_or(true,|v|!v.is_finite()||!(0.0..=864000.0).contains(&v))||row.get("explicit").is_some_and(|v|!v.is_boolean())||row.get("isrc").is_some_and(|v|!valid_text(v,30,false))||row.get("addedAt").is_some_and(|v|v.as_i64().map_or(true,|n|!(0..=crate::now()+60000).contains(&n))){return Err("Яндекс вернул некорректные метаданные трека.".into());}
    }
    if complete&&value["total"].as_u64()!=Some(rows.len()as u64){return Err("Полнота коллекции Яндекса не подтверждена её размером.".into());}Ok(())
}
fn normalize_numbers(mut value:Value)->Value{
    fn visit(value:&mut Value){match value{Value::Array(rows)=>for row in rows{visit(row)},Value::Object(fields)=>for(key,value)in fields{if matches!(key.as_str(),"total"|"position"|"addedAt")&&value.is_number(){if let Some(n)=value.as_f64().filter(|n|n.is_finite()&&n.fract()==0.&&n.abs()<=9_007_199_254_740_991.){*value=json!(n as i64);}}else{visit(value)}},_=>{}}}visit(&mut value);value
}

#[cfg(test)]mod tests{use super::*;
    #[test]fn restricts_first_party_navigation(){for value in["https://music.yandex.ru/collection","https://passport.yandex.ru/auth","https://id.yandex.com/","https://yandex.ru/user-id","https://sso.passport.yandex.ru/login","https://oauth.yandex.ru/authorize","https://login.yandex.ru/","https://ya.ru/"]{assert!(navigation_allowed(&Url::parse(value).unwrap()),"{value}");}for value in["http://music.yandex.ru","https://music.yandex.ru.evil.test","https://yandex.ru.evil.test","https://evil-yandex.ru","https://user:secret@music.yandex.ru","https://music.yandex.ru:444/","https://evil.test"]{assert!(!navigation_allowed(&Url::parse(value).unwrap()),"{value}");}}
    #[test]fn opens_the_current_first_party_login_form_without_a_popup(){let url=auth_url();assert_eq!(url.host_str(),Some("passport.yandex.ru"));assert_eq!(url.path(),"/auth/");let pairs:std::collections::HashMap<_,_>=url.query_pairs().collect();assert_eq!(pairs.get("retpath").map(|v|v.as_ref()),Some("https://music.yandex.ru/collection"));assert_eq!(pairs.get("origin").map(|v|v.as_ref()),Some("musicperf"));assert!(auth_page(&Url::parse("https://passport.yandex.ru/pwl-yandex/auth/add").unwrap()));assert!(!auth_page(&Url::parse("https://music.yandex.ru/collection").unwrap()));}
    #[test]fn restricts_collection_receipts(){for value in["pulse:yandex:liked","pulse:yandex:playlist:123:3"]{assert!(valid_url(value));}for value in["https://music.yandex.ru/users/a/playlists/3","pulse:yandex:playlist:123:3:evil","pulse:yandex:playlist:a:3","pulse:yandex:playlist:123:-1"]{assert!(!valid_url(value));}}
    #[test]fn normalizes_only_integer_protocol_fields(){let value=normalize_numbers(json!({"total":2.0,"entries":[{"position":0.0,"duration":123.4,"addedAt":1700000000000.0}]}));assert_eq!(value["total"].as_u64(),Some(2));assert_eq!(value["entries"][0]["duration"].as_f64(),Some(123.4));}
    #[test]fn complete_requires_verified_total_and_positions(){let row=json!({"sourceId":"123","title":"Song","artists":["Artist"],"album":"","duration":10.0,"position":0});let mut value=json!({"complete":true,"title":"Library","description":"","warnings":[],"total":1,"entries":[row]});assert!(validate_collection(&value).is_ok());value["total"]=Value::Null;assert!(validate_collection(&value).is_err());value["total"]=json!(1);value["entries"][0]["position"]=json!(1);assert!(validate_collection(&value).is_err());value["complete"]=json!(false);assert!(validate_collection(&value).is_ok());}
    #[test]fn artwork_and_receipt_identity_are_restricted(){assert_eq!(expected_id("pulse:yandex:liked","123"),Some("123:3".into()));assert_eq!(expected_id("pulse:yandex:playlist:44:5","123"),Some("44:5".into()));let mut row=json!({"artwork":"https://avatars.yandex.net/a.jpg"});sanitize_artwork(&mut row);assert!(row["artwork"].is_string());row["artwork"]=json!("https://yandex.net.evil.test/a.jpg");sanitize_artwork(&mut row);assert!(row["artwork"].is_null());}
    #[test]fn restores_saved_session_without_credentials(){
        let mut descriptors = HashSet::new(); descriptors.insert("pulse:yandex:liked".to_string()); descriptors.insert("pulse:yandex:playlist:44:5".to_string());
        let value = session_value(&Session { uid: "123".into(), name: "Даниил".into(), descriptors });
        assert!(value.get("token").is_none() && value.get("cookies").is_none());
        let restored = parse_session(&value).unwrap();
        assert_eq!(restored.uid, "123"); assert_eq!(restored.name, "Даниил"); assert!(restored.descriptors.contains("pulse:yandex:liked"));
        assert!(parse_session(&json!({"version": 1, "uid": "0", "name": "x", "descriptors": []})).is_none());
        assert!(parse_session(&json!({"version": 2, "uid": "123", "name": "x", "descriptors": []})).is_none());
        let filtered = parse_session(&json!({"version": 1, "uid": "123", "name": "x", "descriptors": ["https://evil.test", "pulse:yandex:liked"]})).unwrap();
        assert_eq!(filtered.descriptors.len(), 1); assert!(filtered.descriptors.contains("pulse:yandex:liked"));
    }
}
