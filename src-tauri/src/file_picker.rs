use std::{path::PathBuf, sync::atomic::{AtomicU64, Ordering}};
use tauri::AppHandle;

pub const AUDIO_EXTENSIONS: &[&str] = &[
    "mp3", "flac", "wav", "m4a", "aac", "ogg", "opus", "aiff", "aif", "webm",
];

#[cfg(not(target_os = "android"))]
pub async fn pick_audio_files(app: &AppHandle, title: &str) -> Vec<PathBuf> {
    let _ = app;
    rfd::AsyncFileDialog::new()
        .set_title(title)
        .add_filter("Аудио", AUDIO_EXTENSIONS)
        .pick_files()
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|file| file.path().to_path_buf())
        .collect()
}

#[cfg(not(target_os = "android"))]
pub async fn pick_audio_file(app: &AppHandle, title: &str) -> Option<PathBuf> {
    let _ = app;
    rfd::AsyncFileDialog::new()
        .set_title(title)
        .add_filter("Аудио", AUDIO_EXTENSIONS)
        .pick_file()
        .await
        .map(|file| file.path().to_path_buf())
}

#[cfg(not(target_os = "android"))]
pub async fn pick_json_file(app: &AppHandle, title: &str) -> Option<PathBuf> {
    let _ = app;
    rfd::AsyncFileDialog::new()
        .set_title(title)
        .add_filter("SoundCloud JSON", &["json"])
        .pick_file()
        .await
        .map(|file| file.path().to_path_buf())
}

#[cfg(target_os = "android")]
use tauri_plugin_dialog::{DialogExt, FilePath};
#[cfg(target_os = "android")]
use tauri_plugin_fs::{FsExt, OpenOptions};

#[cfg(target_os = "android")]
fn sniff_audio_extension(bytes: &[u8]) -> Option<&'static str> {
    let starts = |prefix: &[u8]| bytes.starts_with(prefix);
    if starts(b"ID3") || bytes.first() == Some(&0xff) { return Some("mp3"); }
    if starts(b"fLaC") { return Some("flac"); }
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WAVE" { return Some("wav"); }
    if bytes.len() >= 12 && &bytes[..4] == b"FORM" && matches!(&bytes[8..12], b"AIFF" | b"AIFC") { return Some("aiff"); }
    if starts(b"OggS") {
        let probe = &bytes[..bytes.len().min(4096)];
        return Some(if probe.windows(8).any(|window| window == b"OpusHead") { "opus" } else { "ogg" });
    }
    if bytes.len() >= 8 && &bytes[4..8] == b"ftyp" { return Some("m4a"); }
    if starts(&[0x1a, 0x45, 0xdf, 0xa3]) { return Some("webm"); }
    if starts(b"ADIF") || (bytes.len() >= 2 && bytes[0] == 0xff && bytes[1] & 0xf6 == 0xf0) { return Some("aac"); }
    None
}

#[cfg(target_os = "android")]
fn materialize(app: &AppHandle, file: FilePath, prefix: &str, kind: &str) -> Result<PathBuf, String> {
    if let Ok(path) = file.clone().into_path() { return Ok(path); }
    let directory = crate::data_dir(app).join("selected");
    std::fs::create_dir_all(&directory).map_err(|_| "Не удалось подготовить папку выбранных файлов.".to_string())?;
    let mut options = OpenOptions::new();
    options.read(true);
    let mut source = app.fs().open(file, options)
        .map_err(|_| "Android не предоставил доступ к выбранному файлу.".to_string())?;
    let mut head = vec![0_u8; 64 * 1024];
    let read = std::io::Read::read(&mut source, &mut head).map_err(|_| "Не удалось прочитать выбранный файл.".to_string())?;
    head.truncate(read);
    let extension = if kind == "json" {
        "json"
    } else {
        sniff_audio_extension(&head).ok_or("Выбранный файл не является поддерживаемым аудиоформатом.")?
    };
    static SEQUENCE: AtomicU64 = AtomicU64::new(0);
    let sequence = SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|value| value.as_millis()).unwrap_or_default();
    let path = directory.join(format!("{prefix}-{stamp}-{sequence}.{extension}"));
    let mut destination = std::fs::File::create(&path).map_err(|_| "Не удалось сохранить выбранный файл во внутреннее хранилище Pulse.".to_string())?;
    std::io::Write::write_all(&mut destination, &head).map_err(|_| "Не удалось сохранить выбранный файл во внутреннее хранилище Pulse.".to_string())?;
    std::io::copy(&mut source, &mut destination).map_err(|_| "Не удалось скопировать выбранный файл во внутреннее хранилище Pulse.".to_string())?;
    Ok(path)
}

#[cfg(target_os = "android")]
async fn pick_android_files(app: &AppHandle, title: &str, extensions: &[&str], multiple: bool, prefix: &str, kind: &str) -> Result<Vec<PathBuf>, String> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let dialog = app.dialog().file().set_title(title).add_filter("Файлы", extensions);
    if multiple {
        dialog.pick_files(move |files| { let _ = sender.send(files.unwrap_or_default()); });
    } else {
        dialog.pick_file(move |file| { let _ = sender.send(file.into_iter().collect()); });
    }
    let picked = receiver.await.map_err(|_| "Окно выбора файла было закрыто.".to_string())?;
    let mut paths = Vec::with_capacity(picked.len());
    for file in picked { paths.push(materialize(app, file, prefix, kind)?); }
    Ok(paths)
}

#[cfg(target_os = "android")]
pub async fn pick_audio_files(app: &AppHandle, title: &str) -> Vec<PathBuf> {
    match pick_android_files(app, title, AUDIO_EXTENSIONS, true, "audio", "audio").await {
        Ok(paths) => paths,
        Err(error) => { let _ = tauri::Emitter::emit(app, "app:notice", error); Vec::new() }
    }
}

#[cfg(target_os = "android")]
pub async fn pick_audio_file(app: &AppHandle, title: &str) -> Option<PathBuf> {
    match pick_android_files(app, title, AUDIO_EXTENSIONS, false, "audio", "audio").await {
        Ok(paths) => paths.into_iter().next(),
        Err(error) => { let _ = tauri::Emitter::emit(app, "app:notice", error); None }
    }
}

#[cfg(target_os = "android")]
pub async fn pick_json_file(app: &AppHandle, title: &str) -> Option<PathBuf> {
    match pick_android_files(app, title, &["json"], false, "soundcloud-credentials", "json").await {
        Ok(paths) => paths.into_iter().next(),
        Err(error) => { let _ = tauri::Emitter::emit(app, "app:notice", error); None }
    }
}
