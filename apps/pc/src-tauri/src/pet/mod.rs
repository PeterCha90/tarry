//! The window in which the puppy walks, and what it needs to know about the screen. What differs between systems
//! is in one file each (`macos.rs`, `windows.rs`, `other.rs`), which all export `set_frame`, `hidden_by_app` and
//! `PERCHES`.

pub mod rects;

#[cfg_attr(target_os = "macos", path = "macos.rs")]
#[cfg_attr(windows, path = "windows.rs")]
#[cfg_attr(not(any(target_os = "macos", windows)), path = "other.rs")]
mod platform;

use crate::error::{Result, TarryError};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "pet";
/// The window's size when it opens; the page resizes it with `pet_frame`.
const SIZE: f64 = 170.0;

/// The part of the primary monitor without the menu bar and the Dock or taskbar, in logical pixels.
#[derive(serde::Serialize, Clone)]
pub struct PetArea {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// other windows can be stood on
    pub perches: bool,
}

fn other(e: tauri::Error) -> TarryError {
    TarryError::Other(e.to_string())
}

fn area(app: &AppHandle) -> Result<PetArea> {
    let monitor = app
        .primary_monitor()
        .map_err(other)?
        .ok_or_else(|| TarryError::Other("no monitor".into()))?;
    let scale = monitor.scale_factor();
    let position = monitor.work_area().position.to_logical::<f64>(scale);
    let size = monitor.work_area().size.to_logical::<f64>(scale);
    Ok(PetArea { x: position.x, y: position.y, width: size.width, height: size.height, perches: platform::PERCHES })
}

/// Opens the transparent window in which the puppy walks (once), and returns the main monitor's work area.
// async: making a window in a command on the main thread hangs on Windows
#[tauri::command(async)]
pub fn pet_open(app: AppHandle) -> Result<PetArea> {
    let area = area(&app)?;
    if app.get_webview_window(LABEL).is_some() {
        return Ok(area);
    }
    let built = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("pet.html".into()))
        .title("Tarry")
        .inner_size(SIZE, SIZE)
        .position(area.x + (area.width - SIZE) / 2.0, area.y + area.height - SIZE)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        // The window never gets the keyboard. On macOS a click on it still makes Tarry the active app, though:
        // only a non-activating NSPanel, which Tauri does not offer, would leave the other app active.
        .focusable(false)
        // Without this macOS keeps the first click on a window of an inactive app to itself, and the puppy
        // would not feel it.
        .accept_first_mouse(true)
        .focused(false)
        .build();
    match built {
        // two calls at the same time: the other one made the window
        Ok(_) | Err(tauri::Error::WebviewLabelAlreadyExists(_) | tauri::Error::WindowLabelAlreadyExists(_)) => Ok(area),
        Err(e) => Err(other(e)),
    }
}

/// Takes the dog's window away. `destroy`, not `close`: nothing gets to keep it around, hidden.
#[tauri::command(async)]
pub fn pet_close(app: AppHandle) -> Result<()> {
    match app.get_webview_window(LABEL) {
        Some(window) => window.destroy().map_err(other),
        None => Ok(()),
    }
}

/// The work area now: the Dock, the taskbar and the monitors can change while the dog is out.
#[tauri::command]
pub fn pet_area(app: AppHandle) -> Result<PetArea> {
    area(&app)
}

/// Moves and resizes the puppy window in one step, so that what it shows is never half way there. The frame is in
/// logical px from the top left of the primary monitor, as `PetArea` is.
// not async: AppKit allows this only on the main thread
#[tauri::command]
pub fn pet_frame(window: WebviewWindow, x: f64, y: f64, width: f64, height: f64) -> Result<()> {
    platform::set_frame(&window, x, y, width, height)
}

/// A full-screen app is in front, so the dog should not be shown (Windows only).
// async: it is polled
#[tauri::command(async)]
pub fn pet_hidden_by_app() -> bool {
    platform::hidden_by_app()
}

/// Closing a window only hides it, except the dog's, which goes away.
pub fn hides_on_close(label: &str) -> bool {
    label != LABEL
}

/// A click on the Dock icon brings the main window back whenever it is not there, whatever else is on screen.
// only macOS has a Dock to click
#[allow(dead_code)]
pub fn should_show_main(main_visible: bool) -> bool {
    !main_visible
}

/// (x, y, width, height) in physical px; the lower edge is rounded, not the height.
// used by windows.rs; here so that it is tested on every system
#[allow(dead_code)]
pub fn physical_frame(x: f64, y: f64, width: f64, height: f64, scale: f64) -> (i32, i32, i32, i32) {
    let px = |v: f64| (v * scale).round() as i32;
    let (top, bottom) = (px(y), px(y + height));
    (px(x), top, px(width), bottom - top)
}

/// Whether what Windows says about notifications means that something has the whole screen:
/// QUNS_BUSY 2, QUNS_RUNNING_D3D_FULL_SCREEN 3, QUNS_PRESENTATION_MODE 4
// used by windows.rs, as above
#[allow(dead_code)]
pub fn covers_screen(notification_state: i32) -> bool {
    matches!(notification_state, 2..=4)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_dog_closes_for_good() {
        assert!(hides_on_close("main"));
        assert!(!hides_on_close("pet"));
    }

    #[test]
    fn the_dock_brings_tarry_back_while_the_dog_is_out() {
        assert!(should_show_main(false));
        assert!(!should_show_main(true));
    }

    #[test]
    fn the_floor_stays_on_one_pixel_at_any_scale() {
        for scale in [1.0, 1.25, 1.5, 1.75, 2.0] {
            let (_, y, _, h) = physical_frame(10.0, 700.0, 170.0, 170.0, scale);
            let (_, y2, _, h2) = physical_frame(10.0, 450.0, 620.0, 420.0, scale);
            assert_eq!(y + h, y2 + h2);
        }
    }

    #[test]
    fn hides_for_games_and_slides_only() {
        assert_eq!((0..8).filter(|s| covers_screen(*s)).collect::<Vec<_>>(), [2, 3, 4]);
    }
}
