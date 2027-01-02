use super::{covers_screen, physical_frame};
use crate::error::{Result, TarryError};
use tauri::WebviewWindow;
use windows::Win32::UI::Shell::SHQueryUserNotificationState;
use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER};

/// Standing on other windows is not written for Windows yet (it would take EnumWindows and GetWindowRect).
pub const PERCHES: bool = false;

/// Position and size in one call: in two steps the dog jumps when its window grows for the menu.
pub fn set_frame(window: &WebviewWindow, x: f64, y: f64, width: f64, height: f64) -> Result<()> {
    let other = |e: tauri::Error| TarryError::Other(e.to_string());
    let (x, y, width, height) = physical_frame(x, y, width, height, window.scale_factor().map_err(other)?);
    let hwnd = window.hwnd().map_err(other)?;
    // SAFETY: the handle is this window's, which is alive while the command that got it runs.
    unsafe { SetWindowPos(hwnd, None, x, y, width, height, SWP_NOZORDER | SWP_NOACTIVATE) }
        .map_err(|e| TarryError::Other(e.to_string()))
}

/// A game or a slide show has the screen. When Windows cannot say, the dog stays.
pub fn hidden_by_app() -> bool {
    // SAFETY: takes nothing and only reads the state of the session.
    unsafe { SHQueryUserNotificationState() }.is_ok_and(|state| covers_screen(state.0))
}
