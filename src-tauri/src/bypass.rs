//! Optional Windows network adapter for Pulse.
//!
//! Dnik-Bypass is a bundled, domain-scoped winws/WinDivert profile. It is
//! intentionally opt-in because it requires an administrator approval and
//! affects the system route for the domains in its lists. The worker receives
//! the Pulse process id and restores the previous zapret service when Pulse
//! exits.

use serde::Serialize;
#[cfg(windows)]
use serde::Deserialize;
#[cfg(any(windows, test))]
use std::ffi::OsString;
use tauri::AppHandle;

#[cfg(windows)]
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

#[cfg(windows)]
use std::os::windows::fs::MetadataExt;

#[cfg(windows)]
const PROFILE: &str = "auto-tls";
#[cfg(windows)]
const RUNTIME_VERSION: &str = concat!(env!("CARGO_PKG_VERSION"), "-soundcloud4");
#[cfg(windows)]
const APP_IDENTIFIER: &str = "ru.vkplayer.desktop";
const BOOTSTRAP_FLAG: &str = "--pulse-bypass-bootstrap";

#[cfg(windows)]
const FILETIME_TO_DOTNET_TICKS: u64 = 504_911_232_000_000_000;

#[cfg(windows)]
mod package_manifest {
    include!(concat!(env!("OUT_DIR"), "/dnik_bypass_manifest.rs"));
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BypassStatus {
    pub supported: bool,
    pub installed: bool,
    pub running: bool,
    pub profile: Option<String>,
    pub phase: String,
    pub message: String,
    pub requires_admin: bool,
}

#[cfg(windows)]
#[derive(Deserialize, Default)]
#[serde(rename_all = "PascalCase")]
struct ScriptStatus {
    phase: Option<String>,
    active: Option<bool>,
    profile: Option<String>,
    error: Option<String>,
    restore_error: Option<String>,
}

#[cfg(any(windows, test))]
#[derive(Debug, Clone, PartialEq, Eq)]
struct BootstrapArgs {
    owner_pid: u32,
    owner_start_ticks: u64,
    token: String,
}

#[cfg(windows)]
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BootstrapResult {
    token: String,
    owner_pid: u32,
    owner_start_ticks: u64,
    success: bool,
    error: Option<String>,
}

#[cfg(not(windows))]
fn unsupported() -> BypassStatus {
    BypassStatus {
        supported: false,
        installed: false,
        running: false,
        profile: None,
        phase: "Unsupported".into(),
        message: "Системный обход доступен только в Windows-версии Pulse.".into(),
        requires_admin: false,
    }
}

pub fn is_bootstrap_mode() -> bool {
    std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new(BOOTSTRAP_FLAG))
}

#[cfg(any(windows, test))]
fn parse_bootstrap_args(args: &[OsString]) -> Result<BootstrapArgs, String> {
    let mut owner_pid = None;
    let mut owner_start_ticks = None;
    let mut token = None;
    let mut index = 0;
    while index < args.len() {
        let flag = args[index]
            .to_str()
            .ok_or_else(|| "Некорректный параметр запуска сетевого обхода.".to_string())?;
        let value = args
            .get(index + 1)
            .and_then(|value| value.to_str())
            .ok_or_else(|| "Не указано значение параметра запуска сетевого обхода.".to_string())?;
        match flag {
            "--owner-pid" => {
                if owner_pid.is_some() {
                    return Err("Параметр PID указан дважды.".into());
                }
                let parsed = value
                    .parse::<u32>()
                    .ok()
                    .filter(|value| *value > 0)
                    .ok_or_else(|| "Некорректный PID Pulse.".to_string())?;
                owner_pid = Some(parsed);
            }
            "--owner-ticks" => {
                if owner_start_ticks.is_some() {
                    return Err("Параметр времени запуска указан дважды.".into());
                }
                let parsed = value
                    .parse::<u64>()
                    .ok()
                    .filter(|value| *value > 0)
                    .ok_or_else(|| "Некорректное время запуска Pulse.".to_string())?;
                owner_start_ticks = Some(parsed);
            }
            "--token" => {
                if token.is_some() {
                    return Err("Параметр токена указан дважды.".into());
                }
                if value.len() != 32
                    || !value
                        .bytes()
                        .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
                {
                    return Err("Некорректный токен запуска сетевого обхода.".into());
                }
                token = Some(value.to_string());
            }
            _ => return Err("Неизвестный параметр запуска сетевого обхода.".into()),
        }
        index += 2;
    }
    Ok(BootstrapArgs {
        owner_pid: owner_pid.ok_or_else(|| "Не указан PID Pulse.".to_string())?,
        owner_start_ticks: owner_start_ticks
            .ok_or_else(|| "Не указано время запуска Pulse.".to_string())?,
        token: token.ok_or_else(|| "Не указан токен запуска.".to_string())?,
    })
}

#[cfg(windows)]
fn known_folder(id: windows_core::GUID) -> Result<PathBuf, String> {
    use windows::Win32::{
        System::Com::CoTaskMemFree,
        UI::Shell::{SHGetKnownFolderPath, KNOWN_FOLDER_FLAG},
    };
    let value = unsafe { SHGetKnownFolderPath(&id, KNOWN_FOLDER_FLAG(0), None) }
        .map_err(|_| "Не удалось определить системную папку Windows.".to_string())?;
    let path = unsafe { value.to_string() }
        .map_err(|_| "Не удалось прочитать системный путь Windows.".to_string());
    unsafe { CoTaskMemFree(Some(value.0 as *const _)) };
    path.map(PathBuf::from)
}

#[cfg(windows)]
fn system_directory() -> Result<PathBuf, String> {
    use windows::Win32::System::SystemInformation::GetSystemDirectoryW;
    let mut buffer = vec![0u16; 260];
    let mut length = unsafe { GetSystemDirectoryW(Some(&mut buffer)) } as usize;
    if length == 0 {
        return Err("Не удалось определить системную папку Windows.".into());
    }
    if length >= buffer.len() {
        buffer.resize(length + 1, 0);
        length = unsafe { GetSystemDirectoryW(Some(&mut buffer)) } as usize;
        if length == 0 || length >= buffer.len() {
            return Err("Не удалось определить системную папку Windows.".into());
        }
    }
    Ok(PathBuf::from(String::from_utf16_lossy(&buffer[..length])))
}

#[cfg(windows)]
fn powershell_executable() -> Result<PathBuf, String> {
    Ok(system_directory()?.join(r"WindowsPowerShell\v1.0\powershell.exe"))
}

#[cfg(windows)]
fn icacls_executable() -> Result<PathBuf, String> {
    Ok(system_directory()?.join("icacls.exe"))
}

#[cfg(windows)]
fn takeown_executable() -> Result<PathBuf, String> {
    Ok(system_directory()?.join("takeown.exe"))
}

#[cfg(windows)]
fn control_root() -> Result<PathBuf, String> {
    use windows::Win32::UI::Shell::FOLDERID_RoamingAppData;
    Ok(known_folder(FOLDERID_RoamingAppData)?
        .join(APP_IDENTIFIER)
        .join("dnik-bypass"))
}

#[cfg(windows)]
fn program_data_root() -> Result<PathBuf, String> {
    use windows::Win32::UI::Shell::FOLDERID_ProgramData;
    Ok(known_folder(FOLDERID_ProgramData)?.join("PulseBypass"))
}

#[cfg(windows)]
fn protected_runtime_root() -> Result<PathBuf, String> {
    Ok(program_data_root()?.join("runtime"))
}

#[cfg(windows)]
fn prepare_protected_runtime() -> Result<PathBuf, String> {
    let root = program_data_root()?;
    ensure_safe_directory(&root)?;
    secure_anchor(&root)?;
    let runtime = root.join("runtime");
    ensure_safe_directory(&runtime)?;
    ensure_safe_directory(&runtime.join("state"))?;
    ensure_safe_directory(&runtime.join("logs"))?;
    verify_tree_no_reparse(&runtime)?;
    secure_tree(&runtime)?;
    Ok(runtime)
}

#[cfg(windows)]
fn package_id() -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    for (relative, hash, size) in package_manifest::PACKAGE_FILES {
        hasher.update(relative.as_bytes());
        hasher.update([0]);
        hasher.update(hash.as_bytes());
        hasher.update(size.to_le_bytes());
    }
    format!(
        "{}-{}",
        RUNTIME_VERSION,
        &hex::encode(hasher.finalize())[..16]
    )
}

#[cfg(windows)]
fn package_root() -> Result<PathBuf, String> {
    Ok(program_data_root()?
        .join("packages")
        .join(package_id()))
}

#[cfg(windows)]
fn source_root() -> Result<PathBuf, String> {
    let executable = std::env::current_exe()
        .map_err(|_| "Не удалось определить расположение Pulse.".to_string())?;
    let directory = executable
        .parent()
        .ok_or_else(|| "Не удалось определить папку Pulse.".to_string())?;
    #[allow(unused_mut)]
    let mut candidates = vec![
        directory.join("dnik-bypass"),
        directory.join("Dnik-Bypass-share-folder"),
        directory.join("resources").join("dnik-bypass"),
    ];
    #[cfg(debug_assertions)]
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/Dnik-Bypass"));
    candidates
        .into_iter()
        .find(|path| path.join("src").join("bypass.ps1").is_file())
        .ok_or_else(|| {
            "Компонент сетевого обхода не найден в установщике Pulse. Установите актуальную версию приложения."
                .to_string()
        })
}

#[cfg(windows)]
fn is_reparse_point(metadata: &fs::Metadata) -> bool {
    metadata.file_attributes() & 0x400 != 0
}

#[cfg(windows)]
fn ensure_no_reparse_ancestors(root: &Path, relative: &str) -> Result<(), String> {
    let mut current = root.to_path_buf();
    for component in relative.split('/') {
        if component.is_empty() || component == "." || component == ".." {
            return Err("Недопустимый путь компонента сетевого обхода.".into());
        }
        current.push(component);
        let metadata = fs::symlink_metadata(&current)
            .map_err(|_| format!("Компонент сетевого обхода отсутствует: {relative}."))?;
        if is_reparse_point(&metadata) {
            return Err("Компонент сетевого обхода находится в перенаправленной папке.".into());
        }
    }
    Ok(())
}

#[cfg(windows)]
fn verify_file(path: &Path, relative: &str, expected_hash: &str, expected_size: u64) -> Result<(), String> {
    use sha2::{Digest, Sha256};
    let metadata = fs::symlink_metadata(path)
        .map_err(|_| format!("Компонент сетевого обхода отсутствует: {relative}."))?;
    if !metadata.file_type().is_file() || is_reparse_point(&metadata) {
        return Err(format!("Компонент сетевого обхода имеет недопустимый тип: {relative}."));
    }
    if metadata.len() != expected_size {
        return Err(format!("Размер компонента сетевого обхода изменён: {relative}."));
    }
    let bytes = fs::read(path)
        .map_err(|_| format!("Не удалось прочитать компонент сетевого обхода: {relative}."))?;
    if bytes.len() as u64 != expected_size
        || !hex::encode(Sha256::digest(&bytes)).eq_ignore_ascii_case(expected_hash)
    {
        return Err(format!("Контрольная сумма компонента сетевого обхода не совпадает: {relative}."));
    }
    Ok(())
}

#[cfg(windows)]
fn verify_package_at(root: &Path) -> Result<(), String> {
    let metadata = fs::symlink_metadata(root)
        .map_err(|_| "Защищённая копия сетевого обхода отсутствует.".to_string())?;
    if !metadata.file_type().is_dir() || is_reparse_point(&metadata) {
        return Err("Защищённая папка сетевого обхода имеет недопустимый тип.".into());
    }
    for (relative, hash, size) in package_manifest::PACKAGE_FILES {
        ensure_no_reparse_ancestors(root, relative)?;
        verify_file(&root.join(relative), relative, hash, *size)?;
    }
    Ok(())
}

#[cfg(windows)]
fn read_verified_resources() -> Result<Vec<(String, Vec<u8>)>, String> {
    use sha2::{Digest, Sha256};
    let root = source_root()?;
    let mut files = Vec::with_capacity(package_manifest::PACKAGE_FILES.len());
    for (relative, expected_hash, expected_size) in package_manifest::PACKAGE_FILES {
        let path = root.join(relative);
        let metadata = fs::symlink_metadata(&path)
            .map_err(|_| format!("В установщике отсутствует компонент сетевого обхода: {relative}."))?;
        if !metadata.file_type().is_file() || is_reparse_point(&metadata) {
            return Err(format!("Установочный компонент сетевого обхода имеет недопустимый тип: {relative}."));
        }
        if metadata.len() != *expected_size {
            return Err(format!("Установочный компонент сетевого обхода изменён: {relative}."));
        }
        let bytes = fs::read(&path)
            .map_err(|_| format!("Не удалось прочитать установочный компонент: {relative}."))?;
        if bytes.len() as u64 != *expected_size
            || !hex::encode(Sha256::digest(&bytes)).eq_ignore_ascii_case(expected_hash)
        {
            return Err(format!("Контрольная сумма установочного компонента не совпадает: {relative}."));
        }
        files.push((relative.to_string(), bytes));
    }
    Ok(files)
}

#[cfg(windows)]
fn run_icacls(arguments: &[OsString]) -> Result<(), String> {
    let output = Command::new(icacls_executable()?)
        .args(arguments)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|_| "Не удалось запустить настройку прав защищённой папки.".to_string())?;
    if output.status.success() {
        return Ok(());
    }
    let detail = String::from_utf8_lossy(&output.stderr).trim().chars().take(300).collect::<String>();
    Err(if detail.is_empty() {
        "Windows не применил защитные права к папке сетевого обхода.".into()
    } else {
        format!("Windows не применил защитные права к папке сетевого обхода: {detail}")
    })
}

#[cfg(windows)]
fn take_ownership(path: &Path, recursive: bool) -> Result<(), String> {
    let mut arguments = vec![
        OsString::from("/F"),
        path.as_os_str().to_os_string(),
        OsString::from("/A"),
    ];
    if recursive {
        arguments.push(OsString::from("/R"));
    }
    arguments.extend([OsString::from("/D"), OsString::from("Y")]);
    let output = Command::new(takeown_executable()?)
        .args(&arguments)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|_| "Не удалось запустить защиту владельца папки сетевого обхода.".to_string())?;
    if output.status.success() {
        return Ok(());
    }
    let detail = String::from_utf8_lossy(&output.stderr).trim().chars().take(300).collect::<String>();
    Err(if detail.is_empty() {
        "Windows не смог назначить защищённого владельца папки сетевого обхода.".into()
    } else {
        format!("Windows не смог назначить защищённого владельца папки сетевого обхода: {detail}")
    })
}

#[cfg(windows)]
fn secure_tree(path: &Path) -> Result<(), String> {
    take_ownership(path, true)?;
    let acl_arguments = vec![
        path.as_os_str().to_os_string(),
        OsString::from("/inheritance:r"),
        OsString::from("/grant:r"),
        OsString::from("*S-1-5-18:(OI)(CI)F"),
        OsString::from("*S-1-5-32-544:(OI)(CI)F"),
        OsString::from("*S-1-5-32-545:(OI)(CI)RX"),
        OsString::from("/T"),
        OsString::from("/Q"),
    ];
    run_icacls(&acl_arguments)
}

#[cfg(windows)]
fn secure_anchor(path: &Path) -> Result<(), String> {
    take_ownership(path, false)?;
    let acl_arguments = vec![
        path.as_os_str().to_os_string(),
        OsString::from("/inheritance:r"),
        OsString::from("/grant:r"),
        OsString::from("*S-1-5-18:(OI)(CI)F"),
        OsString::from("*S-1-5-32-544:(OI)(CI)F"),
        OsString::from("*S-1-5-32-545:(OI)(CI)RX"),
        OsString::from("/Q"),
    ];
    run_icacls(&acl_arguments)
}

#[cfg(windows)]
fn secure_file(path: &Path) -> Result<(), String> {
    take_ownership(path, false)?;
    let acl_arguments = vec![
        path.as_os_str().to_os_string(),
        OsString::from("/inheritance:r"),
        OsString::from("/grant:r"),
        OsString::from("*S-1-5-18:F"),
        OsString::from("*S-1-5-32-544:F"),
        OsString::from("*S-1-5-32-545:RX"),
        OsString::from("/Q"),
    ];
    run_icacls(&acl_arguments)
}

#[cfg(windows)]
fn verify_tree_no_reparse(root: &Path) -> Result<(), String> {
    let metadata = fs::symlink_metadata(root)
        .map_err(|_| "Не удалось проверить защищённую папку сетевого обхода.".to_string())?;
    if !metadata.file_type().is_dir() || is_reparse_point(&metadata) {
        return Err("Защищённая папка сетевого обхода имеет недопустимый тип.".into());
    }
    for entry in fs::read_dir(root)
        .map_err(|_| "Не удалось проверить содержимое защищённой папки.".to_string())?
    {
        let entry = entry
            .map_err(|_| "Не удалось проверить содержимое защищённой папки.".to_string())?;
        let path = entry.path();
        let metadata = fs::symlink_metadata(&path)
            .map_err(|_| "Не удалось проверить элемент защищённой папки.".to_string())?;
        if is_reparse_point(&metadata) {
            return Err("Защищённая папка сетевого обхода содержит перенаправленный элемент.".into());
        }
        if metadata.file_type().is_dir() {
            verify_tree_no_reparse(&path)?;
        } else if !metadata.file_type().is_file() {
            return Err("Защищённая папка сетевого обхода содержит элемент недопустимого типа.".into());
        }
    }
    Ok(())
}

#[cfg(windows)]
fn ensure_safe_directory(path: &Path) -> Result<(), String> {
    if let Ok(metadata) = fs::symlink_metadata(path) {
        if !metadata.file_type().is_dir() || is_reparse_point(&metadata) {
            return Err("Защищённая папка сетевого обхода имеет недопустимый тип.".into());
        }
        return Ok(());
    }
    fs::create_dir_all(path)
        .map_err(|_| "Не удалось создать защищённую папку сетевого обхода.".to_string())?;
    let metadata = fs::symlink_metadata(path)
        .map_err(|_| "Не удалось проверить защищённую папку сетевого обхода.".to_string())?;
    if !metadata.file_type().is_dir() || is_reparse_point(&metadata) {
        return Err("Защищённая папка сетевого обхода имеет недопустимый тип.".into());
    }
    Ok(())
}

#[cfg(windows)]
fn stage_package() -> Result<PathBuf, String> {
    let files = read_verified_resources()?;
    let root = program_data_root()?;
    ensure_safe_directory(&root)?;
    secure_anchor(&root)?;

    let packages = root.join("packages");
    ensure_safe_directory(&packages)?;
    secure_anchor(&packages)?;
    let target = packages.join(package_id());
    if target.exists() {
        if verify_package_at(&target).is_ok() {
            verify_tree_no_reparse(&target)?;
            secure_tree(&target)?;
            verify_package_at(&target)?;
            let runtime = root.join("runtime");
            ensure_safe_directory(&runtime)?;
            verify_tree_no_reparse(&runtime)?;
            secure_tree(&runtime)?;
            return Ok(target);
        }
        let quarantine = packages.join(format!(
            "invalid-{}",
            hex::encode(rand::random::<[u8; 8]>())
        ));
        fs::rename(&target, &quarantine)
            .map_err(|_| "Не удалось изолировать повреждённую копию сетевого обхода.".to_string())?;
    }

    let staging = packages.join(format!(
        ".staging-{}",
        hex::encode(rand::random::<[u8; 8]>())
    ));
    fs::create_dir(&staging)
        .map_err(|_| "Не удалось создать защищённую копию сетевого обхода.".to_string())?;
    secure_anchor(&staging)?;
    for (relative, _) in &files {
        let path = staging.join(relative);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|_| format!("Не удалось создать папку компонента: {relative}."))?;
        }
    }
    verify_tree_no_reparse(&staging)?;
    secure_tree(&staging)?;
    for (relative, bytes) in files {
        let path = staging.join(&relative);
        use std::io::Write;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|_| format!("Не удалось записать компонент сетевого обхода: {relative}."))?;
        file.write_all(&bytes)
            .map_err(|_| format!("Не удалось записать компонент сетевого обхода: {relative}."))?;
        file.sync_all()
            .map_err(|_| format!("Не удалось сохранить компонент сетевого обхода: {relative}."))?;
    }
    verify_tree_no_reparse(&staging)?;
    secure_tree(&staging)?;
    verify_package_at(&staging)?;
    fs::rename(&staging, &target)
        .map_err(|_| "Не удалось активировать защищённую копию сетевого обхода.".to_string())?;
    verify_tree_no_reparse(&target)?;
    secure_tree(&target)?;
    verify_package_at(&target)?;
    let runtime = root.join("runtime");
    ensure_safe_directory(&runtime)?;
    verify_tree_no_reparse(&runtime)?;
    secure_tree(&runtime)?;
    Ok(target)
}

#[cfg(windows)]
fn process_start_ticks(pid: u32) -> Result<u64, String> {
    use windows::Win32::{
        Foundation::{CloseHandle, FILETIME},
        System::Threading::{
            GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
        },
    };
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }
        .map_err(|_| "Не удалось проверить процесс Pulse.".to_string())?;
    let mut creation = FILETIME::default();
    let mut exit = FILETIME::default();
    let mut kernel = FILETIME::default();
    let mut user = FILETIME::default();
    let result = unsafe {
        GetProcessTimes(
            handle,
            &mut creation,
            &mut exit,
            &mut kernel,
            &mut user,
        )
    };
    let _ = unsafe { CloseHandle(handle) };
    if result.is_err() {
        return Err("Не удалось проверить время запуска Pulse.".into());
    }
    let filetime = ((creation.dwHighDateTime as u64) << 32) | creation.dwLowDateTime as u64;
    Ok(filetime.saturating_add(FILETIME_TO_DOTNET_TICKS))
}

#[cfg(windows)]
fn process_image(pid: u32) -> Result<PathBuf, String> {
    use windows::{
        Win32::{
            Foundation::CloseHandle,
            System::Threading::{
                OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
        core::PWSTR,
    };
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }
        .map_err(|_| "Не удалось проверить исполняемый файл Pulse.".to_string())?;
    let mut buffer = vec![0u16; 32768];
    let mut length = buffer.len() as u32;
    let result = unsafe {
        QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            PWSTR(buffer.as_mut_ptr()),
            &mut length,
        )
    };
    let _ = unsafe { CloseHandle(handle) };
    result.map_err(|_| "Не удалось определить исполняемый файл Pulse.".to_string())?;
    Ok(PathBuf::from(String::from_utf16_lossy(
        &buffer[..length as usize],
    )))
}

#[cfg(windows)]
fn validate_owner(args: &BootstrapArgs) -> Result<(), String> {
    let actual_ticks = process_start_ticks(args.owner_pid)?;
    if actual_ticks != args.owner_start_ticks {
        return Err("Процесс Pulse изменился до подтверждения прав администратора.".into());
    }
    let owner_image = process_image(args.owner_pid)?;
    let current_image = std::env::current_exe()
        .map_err(|_| "Не удалось определить путь текущего Pulse.".to_string())?;
    let owner = fs::canonicalize(&owner_image).unwrap_or(owner_image);
    let current = fs::canonicalize(&current_image).unwrap_or(current_image);
    if owner.to_string_lossy().to_lowercase() != current.to_string_lossy().to_lowercase() {
        return Err("Запрос на сетевой обход пришёл не от исполняемого файла Pulse.".into());
    }
    Ok(())
}

#[cfg(windows)]
fn parse_status(stdout: &[u8]) -> Option<ScriptStatus> {
    let text = String::from_utf8_lossy(stdout)
        .trim_start_matches('\u{feff}')
        .trim()
        .to_string();
    serde_json::from_str(&text).ok().or_else(|| {
        let start = text.rfind('{')?;
        serde_json::from_str(&text[start..]).ok()
    })
}

#[cfg(windows)]
fn run_script(
    package: &Path,
    runtime: &Path,
    control: &Path,
    action: &str,
    owner: Option<&BootstrapArgs>,
) -> Result<(), String> {
    let script = package.join("src").join("bypass.ps1");
    let mut command = Command::new(powershell_executable()?);
    command
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
        ])
        .arg(&script)
        .args(["-Action", action, "-Profile", PROFILE])
        .arg("-RuntimeRoot")
        .arg(runtime)
        .arg("-ControlRoot")
        .arg(control)
        .current_dir(package)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(owner) = owner {
        command
            .arg("-OwnerPid")
            .arg(owner.owner_pid.to_string())
            .arg("-OwnerStartTicks")
            .arg(owner.owner_start_ticks.to_string());
    }
    let output = command
        .output()
        .map_err(|_| "Не удалось запустить компонент сетевого обхода.".to_string())?;
    if output.status.success() {
        return Ok(());
    }
    let detail = parse_status(&output.stdout)
        .and_then(|value| value.error.or(value.restore_error))
        .or_else(|| {
            let text = String::from_utf8_lossy(&output.stderr).trim().to_string();
            (!text.is_empty()).then_some(text)
        })
        .unwrap_or_else(|| format!("Операция {action} завершилась с ошибкой."));
    Err(detail.chars().take(500).collect())
}

#[cfg(windows)]
fn script_status(package: &Path, runtime: &Path, control: &Path) -> Result<ScriptStatus, String> {
    let script = package.join("src").join("bypass.ps1");
    let output = Command::new(powershell_executable()?)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
        ])
        .arg(&script)
        .args(["-Action", "Status"])
        .arg("-RuntimeRoot")
        .arg(runtime)
        .arg("-ControlRoot")
        .arg(control)
        .current_dir(package)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|_| "Не удалось проверить состояние сетевого обхода.".to_string())?;
    parse_status(&output.stdout).ok_or_else(|| "Сетевой обход вернул повреждённый статус.".into())
}

#[cfg(windows)]
fn status_from(package: &Path, script: ScriptStatus) -> BypassStatus {
    let active = script.active.unwrap_or(false);
    let phase = script.phase.unwrap_or_else(|| "Stopped".into());
    let message = script.error.or(script.restore_error).unwrap_or_else(|| {
        if active {
            "Сетевой обход включён.".into()
        } else {
            "Сетевой обход выключен.".into()
        }
    });
    BypassStatus {
        supported: true,
        installed: package.join("engine").join("winws.exe").is_file(),
        running: active,
        profile: script.profile,
        phase,
        message,
        requires_admin: false,
    }
}

#[cfg(windows)]
fn bootstrap_result_path(runtime: &Path, token: &str) -> PathBuf {
    runtime.join(format!("bootstrap-{token}.json"))
}

#[cfg(windows)]
fn write_bootstrap_result(runtime: &Path, args: &BootstrapArgs, result: Result<(), &str>) {
    let payload = BootstrapResult {
        token: args.token.clone(),
        owner_pid: args.owner_pid,
        owner_start_ticks: args.owner_start_ticks,
        success: result.is_ok(),
        error: result.err().map(str::to_string),
    };
    let Ok(bytes) = serde_json::to_vec(&payload) else {
        return;
    };
    let target = bootstrap_result_path(runtime, &args.token);
    let temporary = runtime.join(format!(
        ".bootstrap-result-{}.tmp",
        hex::encode(rand::random::<[u8; 8]>())
    ));
    if fs::write(&temporary, bytes).is_ok() {
        if fs::rename(&temporary, &target).is_ok() {
            let _ = secure_file(&target);
        }
    }
}

#[cfg(windows)]
fn read_bootstrap_result(runtime: &Path, args: &BootstrapArgs) -> Result<BootstrapResult, String> {
    let bytes = fs::read(bootstrap_result_path(runtime, &args.token))
        .map_err(|_| "Повышенный помощник не сообщил результат запуска.".to_string())?;
    let result: BootstrapResult = serde_json::from_slice(&bytes)
        .map_err(|_| "Повышенный помощник вернул повреждённый результат.".to_string())?;
    if result.token != args.token
        || result.owner_pid != args.owner_pid
        || result.owner_start_ticks != args.owner_start_ticks
    {
        return Err("Результат повышенного помощника не относится к текущему запуску.".into());
    }
    Ok(result)
}

#[cfg(windows)]
fn cleanup_bootstrap_results(runtime: &Path) {
    let Ok(entries) = fs::read_dir(runtime) else {
        return;
    };
    let now = std::time::SystemTime::now();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let is_result = name.starts_with("bootstrap-") && name.ends_with(".json");
        let is_temp = name.starts_with(".bootstrap-result-") && name.ends_with(".tmp");
        if !is_result && !is_temp {
            continue;
        }
        let old = entry
            .metadata()
            .ok()
            .and_then(|metadata| metadata.modified().ok())
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age.as_secs() > 3600);
        if old {
            let _ = fs::remove_file(entry.path());
        }
    }
}

#[cfg(windows)]
fn bootstrap_inner(args: &BootstrapArgs) -> Result<(), String> {
    validate_owner(args)?;
    let package = stage_package()?;
    let runtime = protected_runtime_root()?;
    let control = control_root()?;
    run_script(&package, &runtime, &control, "Start", Some(args))?;
    Ok(())
}

#[cfg(windows)]
pub fn bootstrap_main() -> i32 {
    let raw: Vec<OsString> = std::env::args_os().skip(2).collect();
    let args = match parse_bootstrap_args(&raw) {
        Ok(args) => args,
        Err(error) => {
            eprintln!("{error}");
            return 2;
        }
    };
    let runtime = match prepare_protected_runtime() {
        Ok(path) => path,
        Err(error) => {
            eprintln!("{error}");
            return 1;
        }
    };
    cleanup_bootstrap_results(&runtime);
    let outcome = bootstrap_inner(&args);
    if let Err(error) = &outcome {
        eprintln!("{error}");
    }
    match &outcome {
        Ok(()) => write_bootstrap_result(&runtime, &args, Ok(())),
        Err(error) => write_bootstrap_result(&runtime, &args, Err(error.as_str())),
    }
    if outcome.is_ok() {
        0
    } else {
        1
    }
}

#[cfg(windows)]
fn power_shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

#[cfg(windows)]
fn launch_bootstrap(exe: &Path, args: &BootstrapArgs) -> Result<(), String> {
    let bootstrap_arguments = format!(
        "{BOOTSTRAP_FLAG} --owner-pid {} --owner-ticks {} --token {}",
        args.owner_pid, args.owner_start_ticks, args.token
    );
    let script = format!(
        "$ErrorActionPreference='Stop'; try {{ $p=Start-Process -FilePath {} -ArgumentList {} -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode }} catch {{ [Console]::Error.WriteLine($_.Exception.Message); exit 1 }}",
        power_shell_quote(&exe.to_string_lossy()),
        power_shell_quote(&bootstrap_arguments)
    );
    let encoded = {
        use base64::{engine::general_purpose::STANDARD, Engine};
        STANDARD.encode(script.encode_utf16().flat_map(u16::to_le_bytes).collect::<Vec<u8>>())
    };
    let output = Command::new(powershell_executable()?)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-EncodedCommand",
        ])
        .arg(encoded)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|_| "Не удалось открыть запрос прав администратора.".to_string())?;
    if output.status.success() {
        return Ok(());
    }
    let detail = String::from_utf8_lossy(&output.stderr)
        .trim()
        .chars()
        .take(300)
        .collect::<String>();
    Err(if detail.is_empty() {
        "Запрос прав администратора отклонён или не выполнен.".into()
    } else {
        format!("Запрос прав администратора не выполнен: {detail}")
    })
}

#[tauri::command]
pub fn bypass_status(app: AppHandle) -> Result<BypassStatus, String> {
    #[cfg(not(windows))]
    {
        let _ = app;
        return Ok(unsupported());
    }
    #[cfg(windows)]
    {
        let _ = app;
        let package = package_root()?;
        if verify_package_at(&package).is_err() {
            return Ok(BypassStatus {
                supported: true,
                installed: false,
                running: false,
                profile: None,
                phase: "NotInstalled".into(),
                message: "Компонент будет подготовлен при первом включении.".into(),
                requires_admin: true,
            });
        }
        let runtime = protected_runtime_root()?;
        let control = control_root()?;
        Ok(status_from(
            &package,
            script_status(&package, &runtime, &control)?,
        ))
    }
}

#[tauri::command]
pub async fn bypass_start(app: AppHandle) -> Result<BypassStatus, String> {
    #[cfg(not(windows))]
    {
        let _ = app;
        return Ok(unsupported());
    }
    #[cfg(windows)]
    tauri::async_runtime::spawn_blocking(move || {
        let _ = app;
        let package = package_root()?;
        let runtime = protected_runtime_root()?;
        let control = control_root()?;
        if verify_package_at(&package).is_ok() {
            let current = status_from(&package, script_status(&package, &runtime, &control)?);
            if current.running {
                return Ok(current);
            }
        }
        let args = BootstrapArgs {
            owner_pid: std::process::id(),
            owner_start_ticks: process_start_ticks(std::process::id())?,
            token: hex::encode(rand::random::<[u8; 16]>()),
        };
        let exe = std::env::current_exe()
            .map_err(|_| "Не удалось определить расположение Pulse.".to_string())?;
        let launch_error = launch_bootstrap(&exe, &args).err();
        let result = match read_bootstrap_result(&runtime, &args) {
            Ok(result) => result,
            Err(read_error) => return Err(launch_error.unwrap_or(read_error)),
        };
        if !result.success {
            return Err(result
                .error
                .unwrap_or_else(|| "Не удалось запустить сетевой обход.".into()));
        }
        let package = package_root()?;
        verify_package_at(&package)?;
        let next = status_from(&package, script_status(&package, &runtime, &control)?);
        if !next.running {
            return Err(next.message);
        }
        Ok(next)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn bypass_stop(app: AppHandle) -> Result<BypassStatus, String> {
    #[cfg(not(windows))]
    {
        let _ = app;
        return Ok(unsupported());
    }
    #[cfg(windows)]
    tauri::async_runtime::spawn_blocking(move || {
        let _ = app;
        let package = package_root()?;
        if verify_package_at(&package).is_err() {
            return Ok(BypassStatus {
                supported: true,
                installed: false,
                running: false,
                profile: None,
                phase: "NotInstalled".into(),
                message: "Компонент не был включён.".into(),
                requires_admin: false,
            });
        }
        let runtime = protected_runtime_root()?;
        let control = control_root()?;
        let current = status_from(&package, script_status(&package, &runtime, &control)?);
        if current.running {
            run_script(&package, &runtime, &control, "Stop", None)?;
        }
        Ok(status_from(
            &package,
            script_status(&package, &runtime, &control)?,
        ))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(values: &[&str]) -> Vec<OsString> {
        values.iter().map(OsString::from).collect()
    }

    #[test]
    fn bootstrap_arguments_are_strict_and_complete() {
        let token = "0123456789abcdef0123456789abcdef";
        let parsed = parse_bootstrap_args(&args(&[
            "--owner-pid",
            "42",
            "--owner-ticks",
            "123456789",
            "--token",
            token,
        ]))
        .unwrap();
        assert_eq!(
            parsed,
            BootstrapArgs {
                owner_pid: 42,
                owner_start_ticks: 123_456_789,
                token: token.into(),
            }
        );
        assert!(parse_bootstrap_args(&args(&["--owner-pid", "42"])).is_err());
        assert!(parse_bootstrap_args(&args(&[
            "--owner-pid",
            "42",
            "--owner-ticks",
            "1",
            "--token",
            "NOT-A-TOKEN",
        ]))
        .is_err());
        assert!(parse_bootstrap_args(&args(&[
            "--owner-pid",
            "42",
            "--owner-pid",
            "43",
            "--owner-ticks",
            "1",
            "--token",
            token,
        ]))
        .is_err());
    }

    #[cfg(windows)]
    #[test]
    fn bundled_bypass_resources_match_compile_time_manifest() {
        let files = read_verified_resources().unwrap();
        assert_eq!(files.len(), package_manifest::PACKAGE_FILES.len());
        assert!(files.iter().any(|(path, _)| path == "src/bypass.ps1"));
        assert!(files.iter().any(|(path, _)| path == "engine/winws.exe"));
        assert!(files.iter().any(|(path, _)| path == "engine-manifest.json"));
        assert!(!files.iter().any(|(path, _)| {
            path.starts_with("state/") || path.starts_with("logs/")
        }));
    }
}
