//! Tray icon with "열기"/"Open", "종료"/"Quit" and, while AI is on, a Core status line (read-only menu item).
//! The labels follow the app language: the webview calls `set_tray_language` whenever it changes and the
//! choice is persisted in the app config dir so the tray is right before the window loads.

use std::sync::Mutex;
use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, Wry};

use crate::sidecar::RuntimeState;

pub const TRAY_ID: &str = "tarry-tray";
const LANG_FILE: &str = "tray-language";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayLang {
    Ko,
    En,
}

impl TrayLang {
    pub fn from_code(code: &str) -> Self {
        if code.trim().to_ascii_lowercase().starts_with("en") {
            TrayLang::En
        } else {
            TrayLang::Ko
        }
    }

    pub fn code(self) -> &'static str {
        match self {
            TrayLang::Ko => "ko",
            TrayLang::En => "en",
        }
    }

    fn open_label(self) -> &'static str {
        match self {
            TrayLang::Ko => "Tarry 열기",
            TrayLang::En => "Open Tarry",
        }
    }

    fn quit_label(self) -> &'static str {
        match self {
            TrayLang::Ko => "종료",
            TrayLang::En => "Quit",
        }
    }
}

/// Label of the read-only Core status line.
pub fn core_label(state: RuntimeState, lang: TrayLang) -> &'static str {
    match (state, lang) {
        (RuntimeState::Ready, TrayLang::Ko) => "Core: 온라인",
        (RuntimeState::Starting, TrayLang::Ko) => "Core: 시작하는 중",
        (RuntimeState::Error, TrayLang::Ko) => "Core: 오류",
        (RuntimeState::Stopped, TrayLang::Ko) => "Core: 오프라인",
        (RuntimeState::Ready, TrayLang::En) => "Core: Online",
        (RuntimeState::Starting, TrayLang::En) => "Core: Starting",
        (RuntimeState::Error, TrayLang::En) => "Core: Error",
        (RuntimeState::Stopped, TrayLang::En) => "Core: Offline",
    }
}

/// The tray menu's text lines, top to bottom. The Core line is there only while AI is on.
pub fn tray_labels(visible: bool, state: RuntimeState, lang: TrayLang) -> Vec<&'static str> {
    let mut labels = vec![lang.open_label(), lang.quit_label()];
    if visible {
        labels.insert(0, core_label(state, lang));
    }
    labels
}

fn tooltip(visible: bool, state: RuntimeState, lang: TrayLang) -> String {
    match tray_labels(visible, state, lang).first() {
        Some(line) if visible => format!("Tarry · {line}"),
        _ => "Tarry".to_string(),
    }
}

pub struct TrayState {
    pub core_item: Mutex<Option<MenuItem<Wry>>>,
    open_item: Mutex<Option<MenuItem<Wry>>>,
    quit_item: Mutex<Option<MenuItem<Wry>>>,
    menu: Mutex<Option<Menu<Wry>>>,
    /// The line under the Core status, kept to insert and remove the two together.
    core_separator: Mutex<Option<PredefinedMenuItem<Wry>>>,
    core_visible: Mutex<bool>,
    lang: Mutex<TrayLang>,
    core_state: Mutex<RuntimeState>,
}

impl Default for TrayState {
    fn default() -> Self {
        TrayState {
            core_item: Mutex::new(None),
            open_item: Mutex::new(None),
            quit_item: Mutex::new(None),
            menu: Mutex::new(None),
            core_separator: Mutex::new(None),
            core_visible: Mutex::new(false),
            lang: Mutex::new(TrayLang::Ko),
            core_state: Mutex::new(RuntimeState::Stopped),
        }
    }
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn lang_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(LANG_FILE))
}

fn load_saved_lang(app: &AppHandle) -> TrayLang {
    lang_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .map(|s| TrayLang::from_code(&s))
        .unwrap_or(TrayLang::Ko)
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let lang = load_saved_lang(app);
    if let Some(state) = app.try_state::<TrayState>() {
        *state.lang.lock().unwrap() = lang;
    }
    let core = MenuItem::with_id(app, "core-status", core_label(RuntimeState::Stopped, lang), false, None::<&str>)?;
    let open = MenuItem::with_id(app, "open", lang.open_label(), true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", lang.quit_label(), true, None::<&str>)?;
    // hidden until the webview says AI is on
    let menu = Menu::with_items(app, &[&open, &quit])?;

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
    let state = app.state::<TrayState>();
    *state.core_item.lock().unwrap() = Some(core);
    *state.open_item.lock().unwrap() = Some(open);
    *state.quit_item.lock().unwrap() = Some(quit);
    *state.menu.lock().unwrap() = Some(menu);
    *state.core_separator.lock().unwrap() = Some(sep);
    Ok(())
}

fn apply_core_label(app: &AppHandle) {
    let Some(state) = app.try_state::<TrayState>() else { return };
    let visible = *state.core_visible.lock().unwrap();
    let runtime = *state.core_state.lock().unwrap();
    let lang = *state.lang.lock().unwrap();
    // out of the lock first: off the main thread `set_text` waits for it, and it takes this lock too
    let core = state.core_item.lock().unwrap().clone();
    if let Some(item) = core {
        let _ = item.set_text(core_label(runtime, lang));
    }
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(tooltip(visible, runtime, lang)));
    }
}

/// Shows the Core runtime state in the tray, in the current language.
pub fn set_core_state(app: &AppHandle, runtime: RuntimeState) {
    if let Some(state) = app.try_state::<TrayState>() {
        *state.core_state.lock().unwrap() = runtime;
    }
    apply_core_label(app);
}

/// Called by the webview when AI goes on or off.
#[tauri::command]
pub fn set_tray_core_visible(app: AppHandle, visible: bool) -> tauri::Result<()> {
    let Some(state) = app.try_state::<TrayState>() else { return Ok(()) };
    {
        let mut shown = state.core_visible.lock().unwrap();
        if *shown != visible {
            let menu = state.menu.lock().unwrap().clone();
            let core = state.core_item.lock().unwrap().clone();
            let sep = state.core_separator.lock().unwrap().clone();
            if let (Some(menu), Some(core), Some(sep)) = (menu, core, sep) {
                if visible {
                    menu.prepend_items(&[&core as &dyn IsMenuItem<Wry>, &sep])?;
                } else {
                    menu.remove(&core)?;
                    menu.remove(&sep)?;
                }
            }
            *shown = visible;
        }
    }
    apply_core_label(&app);
    Ok(())
}

/// Called by the webview when the app language changes ("ko" | "en").
#[tauri::command]
pub fn set_tray_language(app: AppHandle, lang: String) {
    let lang = TrayLang::from_code(&lang);
    if let Some(state) = app.try_state::<TrayState>() {
        *state.lang.lock().unwrap() = lang;
        if let Some(item) = state.open_item.lock().unwrap().as_ref() {
            let _ = item.set_text(lang.open_label());
        }
        if let Some(item) = state.quit_item.lock().unwrap().as_ref() {
            let _ = item.set_text(lang.quit_label());
        }
    }
    apply_core_label(&app);
    if let Some(path) = lang_path(&app) {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(path, lang.code());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_follow_the_language() {
        assert_eq!(core_label(RuntimeState::Ready, TrayLang::Ko), "Core: 온라인");
        assert_eq!(core_label(RuntimeState::Stopped, TrayLang::Ko), "Core: 오프라인");
        assert_eq!(core_label(RuntimeState::Ready, TrayLang::En), "Core: Online");
        assert_eq!(core_label(RuntimeState::Starting, TrayLang::En), "Core: Starting");
        assert_eq!(TrayLang::En.quit_label(), "Quit");
        assert_eq!(TrayLang::Ko.open_label(), "Tarry 열기");
    }

    #[test]
    fn the_core_line_shows_only_while_ai_is_on() {
        let off = tray_labels(false, RuntimeState::Ready, TrayLang::Ko);
        assert!(!off.iter().any(|l| l.starts_with("Core")));
        assert_eq!(off, vec!["Tarry 열기", "종료"]);
        assert!(tray_labels(true, RuntimeState::Ready, TrayLang::Ko).contains(&"Core: 온라인"));
        assert_eq!(tooltip(false, RuntimeState::Ready, TrayLang::En), "Tarry");
        assert_eq!(tooltip(true, RuntimeState::Ready, TrayLang::En), "Tarry · Core: Online");
    }

    #[test]
    fn language_codes_parse() {
        assert_eq!(TrayLang::from_code("en"), TrayLang::En);
        assert_eq!(TrayLang::from_code("en-US\n"), TrayLang::En);
        assert_eq!(TrayLang::from_code("ko"), TrayLang::Ko);
        assert_eq!(TrayLang::from_code(""), TrayLang::Ko);
        assert_eq!(TrayLang::En.code(), "en");
    }
}
