//! Live mini visualizer in the Windows system tray and playback progress on
//! the taskbar. The drawing helpers are pure Rust so they are unit-tested on
//! every platform; only the Tauri glue is desktop-only.

pub const ICON_SIZE: u32 = 32;
pub const TRAY_ID: &str = "pulse-tray";
const BANDS: usize = 5;

#[cfg(not(target_os = "android"))]
use tauri::Manager;

#[derive(Clone, Copy)]
struct Rgb {
    r: u8,
    g: u8,
    b: u8,
}

const TILE_TOP: Rgb = Rgb { r: 26, g: 32, b: 30 };
const TILE_BOTTOM: Rgb = Rgb { r: 12, g: 15, b: 14 };
const ACCENT: Rgb = Rgb { r: 189, g: 251, b: 104 };
const ACCENT_LIGHT: Rgb = Rgb { r: 232, g: 255, b: 196 };

fn mix(a: Rgb, b: Rgb, t: f32) -> Rgb {
    let t = t.clamp(0.0, 1.0);
    let channel = |x: u8, y: u8| (x as f32 + (y as f32 - x as f32) * t).round().clamp(0.0, 255.0) as u8;
    Rgb { r: channel(a.r, b.r), g: channel(a.g, b.g), b: channel(a.b, b.b) }
}

/// Collapse a 24-band normalized spectrum into five chunky bands that stay
/// readable at 16×16 tray resolution. Low frequencies sit on the left.
pub fn fold_levels(spectrum: &[f32]) -> [f32; BANDS] {
    let mut out = [0.0f32; BANDS];
    if spectrum.is_empty() {
        return out;
    }
    for (band, slot) in out.iter_mut().enumerate() {
        let start = band * spectrum.len() / BANDS;
        let end = (((band + 1) * spectrum.len()) / BANDS).max(start + 1).min(spectrum.len());
        let slice = &spectrum[start..end];
        let peak = slice.iter().fold(0.0f32, |acc, value| acc.max(*value));
        let mean = slice.iter().sum::<f32>() / slice.len() as f32;
        *slot = (peak * 0.62 + mean * 0.38).clamp(0.0, 1.0);
    }
    out
}

/// Signed distance from a point to a rounded rectangle, used for smooth
/// anti-aliased edges in the 32 px tile.
fn rounded_box(px: f32, py: f32, cx: f32, cy: f32, half_w: f32, half_h: f32, radius: f32) -> f32 {
    let dx = (px - cx).abs() - (half_w - radius);
    let dy = (py - cy).abs() - (half_h - radius);
    let outside = (dx.max(0.0).powi(2) + dy.max(0.0).powi(2)).sqrt();
    outside + dx.max(dy).min(0.0) - radius
}

/// Source-over blend of a colour with coverage alpha onto an RGBA buffer.
fn blend(pixels: &mut [u8], index: usize, color: Rgb, coverage: f32) {
    let a = coverage.clamp(0.0, 1.0);
    if a <= 0.0 {
        return;
    }
    let dst = index * 4;
    let dst_a = pixels[dst + 3] as f32 / 255.0;
    let out_a = a + dst_a * (1.0 - a);
    if out_a <= 0.0 {
        return;
    }
    let mix_channel = |src: u8, dst_c: u8| {
        ((src as f32 * a + dst_c as f32 * dst_a * (1.0 - a)) / out_a).round().clamp(0.0, 255.0) as u8
    };
    pixels[dst] = mix_channel(color.r, pixels[dst]);
    pixels[dst + 1] = mix_channel(color.g, pixels[dst + 1]);
    pixels[dst + 2] = mix_channel(color.b, pixels[dst + 2]);
    pixels[dst + 3] = (out_a * 255.0).round().clamp(0.0, 255.0) as u8;
}

/// Render the tray icon: a dark rounded tile with five accent bars that grow
/// from the bottom edge in sync with the folded spectrum.
pub fn render_tray_rgba(levels: &[f32]) -> Vec<u8> {
    let size = ICON_SIZE as usize;
    let mut pixels = vec![0u8; size * size * 4];
    let center = ICON_SIZE as f32 / 2.0;
    for y in 0..size {
        for x in 0..size {
            let px = x as f32 + 0.5;
            let py = y as f32 + 0.5;
            let dist = rounded_box(px, py, center, center, center - 0.5, center - 0.5, 7.5);
            let coverage = (0.5 - dist).clamp(0.0, 1.0);
            let shade = mix(TILE_TOP, TILE_BOTTOM, y as f32 / (size - 1) as f32);
            blend(&mut pixels, y * size + x, shade, coverage * 0.97);
        }
    }

    let bar_width = 3.0f32;
    let gap = 2.0f32;
    let total = BANDS as f32 * bar_width + (BANDS as f32 - 1.0) * gap;
    let start_x = (ICON_SIZE as f32 - total) / 2.0;
    let bottom = ICON_SIZE as f32 - 5.0;
    let min_height = 3.5f32;
    let max_height = 19.0f32;
    for band in 0..BANDS {
        let level = levels.get(band).copied().unwrap_or(0.0);
        let level = if level.is_finite() { level.clamp(0.0, 1.0) } else { 0.0 };
        let eased = level.sqrt();
        let height = min_height + eased * (max_height - min_height);
        let cx = start_x + band as f32 * (bar_width + gap) + bar_width / 2.0;
        let cy = bottom - height / 2.0;
        let color = mix(ACCENT, ACCENT_LIGHT, 0.25 + 0.65 * eased);
        let x0 = (cx - bar_width / 2.0 - 1.0).floor().max(0.0) as usize;
        let x1 = (cx + bar_width / 2.0 + 1.0).ceil().min(size as f32) as usize;
        let y0 = (cy - height / 2.0 - 1.0).floor().max(0.0) as usize;
        let y1 = (cy + height / 2.0 + 1.0).ceil().min(size as f32) as usize;
        for y in y0..y1 {
            for x in x0..x1 {
                if x >= size || y >= size {
                    continue;
                }
                let px = x as f32 + 0.5;
                let py = y as f32 + 0.5;
                let dist = rounded_box(px, py, cx, cy, bar_width / 2.0, height / 2.0, 1.4);
                let coverage = (0.5 - dist).clamp(0.0, 1.0);
                blend(&mut pixels, y * size + x, color, coverage);
            }
        }
    }
    pixels
}

/// Tooltip text shown when the pointer rests on the tray icon.
pub fn tooltip_for(title: Option<&str>, artist: Option<&str>) -> String {
    match (title.filter(|value| !value.trim().is_empty()), artist.filter(|value| !value.trim().is_empty())) {
        (Some(title), Some(artist)) => format!("Pulse · {title} — {artist}"),
        (Some(title), None) => format!("Pulse · {title}"),
        _ => "Pulse".to_string(),
    }
}

#[tauri::command]
pub fn set_tray_visualizer(
    app: tauri::AppHandle,
    levels: Vec<f32>,
    playing: bool,
    tooltip: Option<String>,
) -> Result<(), String> {
    #[cfg(not(target_os = "android"))]
    {
        use tauri::image::Image;
        let Some(tray) = app.tray_by_id(TRAY_ID) else { return Ok(()); };
        if playing {
            let icon = Image::new_owned(render_tray_rgba(&levels), ICON_SIZE, ICON_SIZE);
            tray.set_icon(Some(icon)).map_err(|error| error.to_string())?;
        } else if let Some(default) = app.default_window_icon() {
            let _ = tray.set_icon(Some(default.clone()));
        }
        if let Some(text) = tooltip.as_deref() {
            let _ = tray.set_tooltip(Some(text));
        }
    }
    #[cfg(target_os = "android")]
    {
        let _ = (app, levels, playing, tooltip);
    }
    Ok(())
}

/// Percent is 0-100, or None to hide the taskbar progress indicator.
#[tauri::command]
pub fn set_taskbar_progress(
    app: tauri::AppHandle,
    percent: Option<f64>,
    playing: bool,
) -> Result<(), String> {
    #[cfg(not(target_os = "android"))]
    {
        use tauri::window::{ProgressBarState, ProgressBarStatus};
        let Some(window) = app.get_webview_window("main") else { return Ok(()); };
        let state = match percent.filter(|value| value.is_finite()) {
            Some(value) => ProgressBarState {
                status: Some(if playing { ProgressBarStatus::Normal } else { ProgressBarStatus::Paused }),
                progress: Some(value.clamp(0.0, 100.0).round() as u64),
            },
            None => ProgressBarState { status: Some(ProgressBarStatus::None), progress: None },
        };
        let _ = window.set_progress_bar(state);
    }
    #[cfg(target_os = "android")]
    {
        let _ = (app, percent, playing);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folds_spectrum_into_five_readable_bands() {
        let spectrum: Vec<f32> = (0..24).map(|index| index as f32 / 23.0).collect();
        let levels = fold_levels(&spectrum);
        assert_eq!(levels.len(), BANDS);
        assert!(levels.windows(2).all(|pair| pair[1] >= pair[0] - 0.001));
        assert!(levels[0] < 0.3 && levels[4] > 0.8);
        assert_eq!(fold_levels(&[]), [0.0; BANDS]);
    }

    #[test]
    fn ignores_out_of_range_and_non_finite_levels() {
        let rgba = render_tray_rgba(&[f32::NAN, 4.0, -2.0, 0.5]);
        assert_eq!(rgba.len(), (ICON_SIZE * ICON_SIZE * 4) as usize);
        assert!(rgba.chunks(4).any(|pixel| pixel[3] > 200));
    }

    #[test]
    fn taller_levels_paint_more_accent_pixels() {
        let quiet = render_tray_rgba(&[0.0; BANDS]);
        let loud = render_tray_rgba(&[1.0; BANDS]);
        let bright = |rgba: &[u8]| rgba.chunks(4).filter(|pixel| pixel[1] > 170 && pixel[3] > 128).count();
        assert!(bright(&loud) > bright(&quiet) + 40);
    }

    #[test]
    fn tooltip_summarises_the_current_track() {
        assert_eq!(tooltip_for(Some("Название"), Some("Артист")), "Pulse · Название — Артист");
        assert_eq!(tooltip_for(None, None), "Pulse");
    }
}
