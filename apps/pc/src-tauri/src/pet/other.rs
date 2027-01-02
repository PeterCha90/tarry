//! Neither macOS nor Windows (a Linux build is not released).
use crate::error::{Result, TarryError};
use tauri::{LogicalPosition, LogicalSize, WebviewWindow};

pub const PERCHES: bool = false;

pub fn set_frame(window: &WebviewWindow, x: f64, y: f64, width: f64, height: f64) -> Result<()> {
    let other = |e: tauri::Error| TarryError::Other(e.to_string());
    window.set_size(LogicalSize::new(width, height)).map_err(other)?;
    window.set_position(LogicalPosition::new(x, y)).map_err(other)
}

pub fn hidden_by_app() -> bool {
    false
}
