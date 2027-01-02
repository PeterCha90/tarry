use crate::error::{Result, TarryError};
use objc2_app_kit::NSWindow;
use tauri::WebviewWindow;

/// The puppy can stand on other windows.
pub const PERCHES: bool = true;

/// Position and size in one call. Main thread only.
pub fn set_frame(window: &WebviewWindow, x: f64, y: f64, width: f64, height: f64) -> Result<()> {
    let other = |e: tauri::Error| TarryError::Other(e.to_string());
    let scale = window.scale_factor().map_err(other)?;
    let now = window.outer_position().map_err(other)?.to_logical::<f64>(scale);
    let pointer = window.ns_window().map_err(other)?;
    // SAFETY: the pointer is this window's NSWindow, and the only caller is a command that is not async, which
    // runs on the main thread.
    let ns_window: &NSWindow = unsafe { &*pointer.cast() };
    let mut frame = ns_window.frame();
    // Cocoa counts from the lower left, upward: the move is applied to where the window is.
    let top = frame.origin.y + frame.size.height - (y - now.y);
    frame.origin.x += x - now.x;
    frame.origin.y = top - height;
    frame.size.width = width;
    frame.size.height = height;
    ns_window.setFrame_display(frame, true);
    Ok(())
}

/// macOS keeps the dog out of full-screen apps by itself: they have a space of their own.
pub fn hidden_by_app() -> bool {
    false
}
