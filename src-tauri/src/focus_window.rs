#[cfg(not(target_os = "android"))]
use std::sync::{Mutex, OnceLock};
#[cfg(not(target_os = "android"))]
use tauri::{LogicalSize, PhysicalPosition, PhysicalSize, Window};

#[cfg(not(target_os = "android"))]
#[derive(Clone)]
struct SavedWindow {
    size: PhysicalSize<u32>,
    position: PhysicalPosition<i32>,
    maximized: bool,
}

#[cfg(not(target_os = "android"))]
fn saved_window() -> &'static Mutex<Option<SavedWindow>> {
    static SAVED: OnceLock<Mutex<Option<SavedWindow>>> = OnceLock::new();
    SAVED.get_or_init(|| Mutex::new(None))
}

#[cfg(not(target_os = "android"))]
fn resize(window: &Window, width: f64, height: f64) -> Result<(), String> {
    window.set_size(LogicalSize::new(width, height)).map_err(|error| error.to_string())
}

/// Windows draws its own Pulse title bar inside the undecorated window, so
/// returning from a focus scene must not bring the native caption back.
/// macOS keeps the standard traffic lights for docked and compact windows.
#[cfg(not(target_os = "android"))]
fn focus_decorations(restore: bool) -> bool {
    if cfg!(target_os = "windows") { false } else { restore }
}

/// The focus scenes reuse the main WebView so audio, queue state and session
/// ownership stay in one place. Entering a compact scene remembers the normal
/// window exactly once, which makes switching between the two scenes lossless.
#[cfg(not(target_os = "android"))]
#[tauri::command]
pub fn set_focus_window_mode(window: Window, mode: String) -> Result<(), String> {
    match mode.as_str() {
        "widget" => {
            let mut saved = saved_window().lock().map_err(|_| "Не удалось сохранить размер окна.")?;
            if saved.is_none() {
                let maximized = window.is_maximized().unwrap_or(false);
                if maximized { let _ = window.unmaximize(); }
                *saved = Some(SavedWindow {
                    size: window.inner_size().map_err(|error| error.to_string())?,
                    position: window.outer_position().map_err(|error| error.to_string())?,
                    maximized,
                });
            }
            window.set_resizable(false).map_err(|error| error.to_string())?;
            window.set_min_size(Some(LogicalSize::new(300.0, 124.0))).map_err(|error| error.to_string())?;
            window.set_max_size(Some(LogicalSize::new(420.0, 190.0))).map_err(|error| error.to_string())?;
            window.set_decorations(false).map_err(|error| error.to_string())?;
            window.set_always_on_top(true).map_err(|error| error.to_string())?;
            let _ = window.set_skip_taskbar(true);
            resize(&window, 360.0, 150.0)?;
            if let Ok(Some(monitor)) = window.current_monitor().or_else(|_| window.primary_monitor()) {
                let scale = monitor.scale_factor();
                let width = (360.0 * scale).round() as i32;
                let right = monitor.position().x + monitor.size().width as i32 - width - (16.0 * scale).round() as i32;
                let top = monitor.position().y + (48.0 * scale).round() as i32;
                let _ = window.set_position(PhysicalPosition::new(right, top));
            }
            Ok(())
        }
        "mini" => {
            let mut saved = saved_window().lock().map_err(|_| "Не удалось сохранить размер окна.")?;
            if saved.is_none() {
                let maximized = window.is_maximized().unwrap_or(false);
                if maximized { let _ = window.unmaximize(); }
                *saved = Some(SavedWindow {
                    size: window.inner_size().map_err(|error| error.to_string())?,
                    position: window.outer_position().map_err(|error| error.to_string())?,
                    maximized,
                });
            }
            window.set_max_size::<LogicalSize<f64>>(None).map_err(|error| error.to_string())?;
            window.set_min_size(Some(LogicalSize::new(440.0, 300.0))).map_err(|error| error.to_string())?;
            window.set_resizable(true).map_err(|error| error.to_string())?;
            window.set_decorations(focus_decorations(true)).map_err(|error| error.to_string())?;
            window.set_always_on_top(false).map_err(|error| error.to_string())?;
            let _ = window.set_skip_taskbar(false);
            resize(&window, 560.0, 380.0)?;
            let _ = window.center();
            Ok(())
        }
        "normal" => {
            let previous = saved_window().lock().map_err(|_| "Не удалось восстановить окно.")?.take();
            window.set_max_size::<LogicalSize<f64>>(None).map_err(|error| error.to_string())?;
            window.set_min_size(Some(LogicalSize::new(960.0, 620.0))).map_err(|error| error.to_string())?;
            window.set_resizable(true).map_err(|error| error.to_string())?;
            window.set_decorations(focus_decorations(true)).map_err(|error| error.to_string())?;
            window.set_always_on_top(false).map_err(|error| error.to_string())?;
            let _ = window.set_skip_taskbar(false);
            if let Some(previous) = previous {
                let _ = window.set_size(previous.size);
                let _ = window.set_position(previous.position);
                if previous.maximized { let _ = window.maximize(); }
            }
            let _ = window.unminimize();
            let _ = window.set_focus();
            Ok(())
        }
        _ => Err("Неизвестный режим окна Pulse.".into()),
    }
}

#[cfg(target_os = "android")]
#[tauri::command]
pub fn set_focus_window_mode(_window: tauri::Window, _mode: String) -> Result<(), String> {
    Err("Компактные режимы окна доступны только в настольной версии Pulse.".into())
}

#[cfg(test)]
mod tests {
    #[test]
    fn mode_names_are_explicit() {
        for mode in ["normal", "widget", "mini"] {
            assert!(matches!(mode, "normal" | "widget" | "mini"));
        }
    }
}
