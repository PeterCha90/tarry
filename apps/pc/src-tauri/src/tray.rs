//! Tray icon with a Core status line (read-only menu item), "열기" and "종료".

use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, Wry};

pub const TRAY_ID: &str = "tarry-tray";

pub struct TrayState {
    pub core_item: Mutex<Option<MenuItem<Wry>>>,
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let core = MenuItem::with_id(app, "core-status", "Core: 오프라인", false, None::<&str>)?;
    let open = MenuItem::with_id(app, "open", "Tarry 열기", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&core, &sep, &open, &quit])?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Tarry")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main_window(app),
            "quit" => {
                let _ = app.state::<crate::sidecar::RuntimeManager>().stop(app);
                app.state::<crate::ai_memory::MemoryManager>().stop(app);
                app.exit(0);
            }
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    *app.state::<TrayState>().core_item.lock().unwrap() = Some(core);
    Ok(())
}

pub fn set_core_label(app: &AppHandle, label: &str) {
    if let Some(state) = app.try_state::<TrayState>() {
        if let Some(item) = state.core_item.lock().unwrap().as_ref() {
            let _ = item.set_text(label);
        }
    }
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(format!("Tarry · {label}")));
    }
}
