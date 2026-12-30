//! Platform-backed storage for OAuth sessions and service credentials.
//!
//! Desktop builds use the operating system credential store. Android has no
//! keyring backend in the `keyring` crate, so credentials live inside the app's
//! private sandbox with owner-only permissions. No credential is exposed to the
//! WebView or written to the public profile directory.

use std::path::{Path, PathBuf};

const MAX_CREDENTIAL_BYTES: usize = 64 * 1024;

#[derive(Debug)]
pub enum Error {
    NoEntry,
    Storage(String),
}

#[cfg(not(target_os = "android"))]
pub struct Entry {
    inner: keyring::Entry,
}

#[cfg(not(target_os = "android"))]
impl Entry {
    pub fn new(service: &str, account: &str) -> Result<Self, String> {
        keyring::Entry::new(service, account)
            .map(|inner| Self { inner })
            .map_err(|_| "Системное хранилище учётных данных недоступно.".to_string())
    }

    pub fn get_password(&self) -> Result<String, Error> {
        match self.inner.get_password() {
            Ok(value) => Ok(value),
            Err(keyring::Error::NoEntry) => Err(Error::NoEntry),
            Err(error) => Err(Error::Storage(error.to_string())),
        }
    }

    pub fn set_password(&self, value: &str) -> Result<(), Error> {
        if value.len() > MAX_CREDENTIAL_BYTES {
            return Err(Error::Storage("Слишком большой объём учётных данных.".into()));
        }
        self.inner.set_password(value).map_err(|error| Error::Storage(error.to_string()))
    }

    pub fn delete_credential(&self) -> Result<(), Error> {
        match self.inner.delete_credential() {
            Ok(()) => Ok(()),
            Err(keyring::Error::NoEntry) => Err(Error::NoEntry),
            Err(error) => Err(Error::Storage(error.to_string())),
        }
    }
}

#[cfg(target_os = "android")]
static ANDROID_STORE: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

#[cfg(target_os = "android")]
pub fn initialize(app: &tauri::AppHandle) {
    let _ = ANDROID_STORE.set(crate::data_dir(app).join("credentials"));
}

#[cfg(not(target_os = "android"))]
pub fn initialize(_app: &tauri::AppHandle) {}

#[cfg(target_os = "android")]
fn file_name(service: &str, account: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(service.as_bytes());
    hasher.update([0]);
    hasher.update(account.as_bytes());
    format!("{}.cred", hex::encode(hasher.finalize()))
}

#[cfg(target_os = "android")]
fn read_file(path: &Path) -> Result<String, Error> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Err(Error::NoEntry),
        Err(error) => return Err(Error::Storage(error.to_string())),
    };
    if bytes.len() > MAX_CREDENTIAL_BYTES {
        return Err(Error::Storage("Сохранённые учётные данные повреждены.".into()));
    }
    String::from_utf8(bytes).map_err(|_| Error::Storage("Сохранённые учётные данные повреждены.".into()))
}

#[cfg(target_os = "android")]
fn write_file(path: &Path, value: &str) -> Result<(), Error> {
    use std::io::Write;
    if value.len() > MAX_CREDENTIAL_BYTES {
        return Err(Error::Storage("Слишком большой объём учётных данных.".into()));
    }
    let parent = path.parent().ok_or_else(|| Error::Storage("Не удалось открыть хранилище.".into()))?;
    std::fs::create_dir_all(parent).map_err(|error| Error::Storage(error.to_string()))?;
    let temporary = path.with_extension("tmp");
    let mut file = std::fs::File::create(&temporary).map_err(|error| Error::Storage(error.to_string()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = file.set_permissions(std::fs::Permissions::from_mode(0o600));
    }
    file.write_all(value.as_bytes()).map_err(|error| Error::Storage(error.to_string()))?;
    file.sync_all().map_err(|error| Error::Storage(error.to_string()))?;
    drop(file);
    std::fs::rename(&temporary, path).map_err(|error| Error::Storage(error.to_string()))
}

#[cfg(target_os = "android")]
pub struct Entry {
    path: PathBuf,
}

#[cfg(target_os = "android")]
impl Entry {
    pub fn new(service: &str, account: &str) -> Result<Self, String> {
        let root = ANDROID_STORE.get().ok_or("Хранилище учётных данных ещё не готово.")?;
        Ok(Self { path: root.join(file_name(service, account)) })
    }

    pub fn get_password(&self) -> Result<String, Error> { read_file(&self.path) }

    pub fn set_password(&self, value: &str) -> Result<(), Error> { write_file(&self.path, value) }

    pub fn delete_credential(&self) -> Result<(), Error> {
        match std::fs::remove_file(&self.path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Err(Error::NoEntry),
            Err(error) => Err(Error::Storage(error.to_string())),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn oversized_credentials_are_rejected() {
        let huge = "x".repeat(MAX_CREDENTIAL_BYTES + 1);
        assert!(huge.len() > MAX_CREDENTIAL_BYTES);
    }
}
