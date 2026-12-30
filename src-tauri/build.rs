use sha2::{Digest, Sha256};
use std::{
    env, fs,
    path::{Path, PathBuf},
};

fn collect_files(root: &Path, directory: &Path, files: &mut Vec<PathBuf>) {
    let entries = fs::read_dir(directory).expect("read Dnik-Bypass resource directory");
    for entry in entries {
        let entry = entry.expect("read Dnik-Bypass resource entry");
        let path = entry.path();
        let relative = path.strip_prefix(root).expect("resource path below root");
        let first = relative.components().next().and_then(|part| part.as_os_str().to_str());
        if path.is_dir() {
            if !matches!(first, Some("logs" | "state")) {
                collect_files(root, &path, files);
            }
        } else if path.is_file() {
            files.push(path);
        }
    }
}

fn main() {
    println!("cargo:rerun-if-env-changed=PULSE_GATEWAY_URL");
    println!("cargo:rerun-if-env-changed=PULSE_SPOTIFY_CLIENT_ID");

    // Dnik-Bypass is staged by an elevated helper only after every file is
    // checked against these compile-time hashes. Keep the manifest in the
    // executable so a user-writable resource directory cannot authorize a
    // modified PowerShell script or engine.
    let root = Path::new("resources/Dnik-Bypass");
    println!("cargo:rerun-if-changed={}", root.display());
    let mut paths = Vec::new();
    collect_files(root, root, &mut paths);
    paths.sort();
    let mut generated = String::from("pub const PACKAGE_FILES: &[(&str, &str, u64)] = &[\n");
    for path in paths {
        println!("cargo:rerun-if-changed={}", path.display());
        let bytes = fs::read(&path).expect("read Dnik-Bypass resource");
        let relative = path
            .strip_prefix(root)
            .expect("resource path below root")
            .to_string_lossy()
            .replace('\\', "/");
        let hash = hex::encode(Sha256::digest(&bytes)).to_uppercase();
        generated.push_str(&format!(
            "    ({:?}, {:?}, {}),\n",
            relative,
            hash,
            bytes.len()
        ));
    }
    generated.push_str("];\n");
    let output = PathBuf::from(env::var_os("OUT_DIR").expect("OUT_DIR"))
        .join("dnik_bypass_manifest.rs");
    fs::write(output, generated).expect("write Dnik-Bypass manifest");

    tauri_build::build()
}
