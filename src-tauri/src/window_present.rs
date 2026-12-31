//! Presentation of secondary windows: the VK Music page and the Yandex Music
//! sign-in page.
//!
//! Windows and macOS show, hide and destroy a secondary window directly. On
//! Android every Tauri window is an Activity, and Tao has no visibility calls
//! for it: `show`/`hide` do nothing and a destroyed Tauri window leaves its
//! Activity on screen. The player Activity owns the task, so the helpers below
//! ask the Activity that hosts the window to reorder it inside that task
//! through the methods declared in
//! `gen/android/app/src/main/java/ru/vkplayer/desktop/`.

#[cfg(not(target_os = "android"))]
use tauri::Manager;
use tauri::WebviewWindow;

/// Brings a secondary window to the front of the user.
pub(crate) fn present(window: &WebviewWindow) {
    #[cfg(target_os = "android")]
    android(window, "bringToFront");
    #[cfg(not(target_os = "android"))]
    {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Hides a secondary page and returns the user to the player. The page keeps
/// running in the background: VK playback and Yandex collection reads depend
/// on it.
pub(crate) fn return_to_player(window: &WebviewWindow) {
    #[cfg(target_os = "android")]
    android(window, "returnToPlayer");
    #[cfg(not(target_os = "android"))]
    {
        let _ = window.hide();
        focus_player(window.app_handle());
    }
}

/// Hides a secondary page without focusing the player.
pub(crate) fn hide(window: &WebviewWindow) {
    #[cfg(target_os = "android")]
    android(window, "returnToPlayer");
    #[cfg(not(target_os = "android"))]
    {
        let _ = window.hide();
    }
}

/// Destroys a secondary window together with its Activity.
pub(crate) fn close(window: &WebviewWindow) {
    #[cfg(target_os = "android")]
    android(window, "closeWindow");
    #[cfg(not(target_os = "android"))]
    {
        let _ = window.destroy();
    }
}

#[cfg(not(target_os = "android"))]
fn focus_player(app: &tauri::AppHandle) {
    if let Some(player) = app.get_webview_window("main") {
        let _ = player.show();
        let _ = player.unminimize();
        let _ = player.set_focus();
    }
}

/// Calls one of the Activity window methods (`bringToFront`, `returnToPlayer`,
/// `closeWindow`) on the Activity that hosts `window`.
#[cfg(target_os = "android")]
fn android(window: &WebviewWindow, method: &'static str) {
    let _ = window.with_webview(move |webview| {
        webview.jni_handle().exec(move |env, activity, _| {
            let _ = env.call_method(activity, method, "()V", &[]);
        });
    });
}

/// Expires the sign-in cookies of the page hosted by `window`. Android keeps
/// one cookie jar for every Activity, so the rotated desktop profile has no
/// equivalent here.
pub(crate) fn clear_login_cookies(window: &WebviewWindow) {
    #[cfg(target_os = "android")]
    android(window, "clearLoginCookies");
    #[cfg(not(target_os = "android"))]
    let _ = window;
}

/// Android signs in on VK's mobile site. Once the session exists, the same
/// window switches to VK's desktop audio document: the Kotlin side applies the
/// desktop user agent and loads the page, keeping the window's cookies.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub(crate) fn open_desktop_vk_audio(window: &WebviewWindow) {
    #[cfg(target_os = "android")]
    android(window, "openDesktopAudio");
    #[cfg(not(target_os = "android"))]
    let _ = window;
}

/// Android only: a page requested with the desktop user agent asked for
/// credentials (expired session after a restore or in the manual VK Music
/// window). Returns the same window to the phone sign-in form: the default
/// mobile user agent and VK's mobile login page, keeping the cookies.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub(crate) fn open_mobile_login(window: &WebviewWindow) {
    #[cfg(target_os = "android")]
    android(window, "openMobileLogin");
    #[cfg(not(target_os = "android"))]
    let _ = window;
}
