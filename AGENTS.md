# Platform policy

- Pulse uses one shared frontend in `src/` and one shared Rust backend in
  `src-tauri/`. Apply common features and bug fixes to every supported platform:
  Windows 10/11, macOS 14+ and Android 7+ (arm64). Keep OS-specific integration
  in platform adapters or conditional code; do not maintain separate
  per-platform copies of shared features.
- Android is implemented in `src-tauri/gen/android` (Kotlin activities and the
  foreground playback service) and uses the same `src/` and `src-tauri/src/`.
  Adapt native capabilities and layout while preserving the shared behavior.
  Emulator checks and successful Android builds do not establish behavior on a
  physical device: real logins, playback and notifications there are still
  outstanding, and desktop-only code must not be described as verified on
  Android.
- Build platform packages from the same source revision and application version.
  The user asked to ship the PC release first (Windows `.exe` in the 1.0.0 GitHub
  Release), with Android and macOS packages following separately. Keep the
  `/releases/latest` update check able to find the Windows installer and add
  the macOS Apple Silicon/Intel `.dmg` and Android `.apk` assets when those
  packages are published. Keep experimental preview releases separate and
  marked as prereleases. The Android package uses the same
  `VK.Player_<version>_aarch64.apk` naming scheme and is offered by the update
  check to arm64 Android devices only.
- Preserve the application identifier and existing profile/data locations across
  updates. OS packaging must not require users to recreate their library or
  reset settings.
- Verify affected shared behavior and platform-specific integrations on each
  supported target, including build compatibility. For changes to login,
  playback, imports, persistence or updates, cover the affected flow on each OS.
  State unavailable checks explicitly: a successful build does not establish
  runtime behavior on a physical device. macOS is currently an unsigned preview
  with successful arm64/x64 builds; physical-Mac login/playback verification is
  still outstanding. Android is verified on the API 35 emulator only; physical
  device login/playback verification is still outstanding. Record real results
  and limits in release documentation.
