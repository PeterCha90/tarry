//! The window in which the puppy walks, and what it needs to know about the screen. What differs between systems
//! is in one file each (`macos.rs`, `windows.rs`, `other.rs`), which all export `set_frame`, `hidden_by_app` and
//! `PERCHES`.

pub mod rects;

#[cfg_attr(target_os = "macos", path = "macos.rs")]
#[cfg_attr(windows, path = "windows.rs")]
#[cfg_attr(not(any(target_os = "macos", windows)), path = "other.rs")]
mod platform;

use crate::error::{Result, TarryError};
use crate::note_pdf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, PoisonError};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "pet";
/// The window's size when it opens; the page resizes it with `pet_frame`.
const SIZE: f64 = 170.0;

/// The app's own commands that the dog's window calls. Every other one is refused to it (`may_invoke`).
const DOG_COMMANDS: &[&str] = &["pet_area", "pet_frame", "pet_hidden_by_app", "pet_window_rects"];
/// The rest of the `pet_*` commands: they are for the main window.
#[cfg(test)]
const MAIN_ONLY_COMMANDS: &[&str] = &["pet_open", "pet_close"];

/// Whether the dog should be out: what the last `pet_open` or `pet_close` asked for.
static WANTED: AtomicBool = AtomicBool::new(false);
/// A `destroy` of ours is under way.
static DESTROYING: AtomicBool = AtomicBool::new(false);
/// One change to the window at a time. Never taken on the main thread: building a window waits for that thread.
static CHANGING: Mutex<()> = Mutex::new(());

/// Tauri holds the app's own commands to no capability while the app has no ACL manifest (`build.rs`), so this says
/// which of them each window may invoke: the window that prints a note none, the dog's window `DOG_COMMANDS`, every
/// other window all of them. That is all it does, and it does not keep the session from the dog's page: `pet.html`
/// has the same origin as the main window and can read its localStorage, and `capabilities/pet.json` lets it send an
/// event of any name to the main window. Plugin commands do not come here: the files in `capabilities` rule them.
pub fn may_invoke(label: &str, command: &str) -> bool {
    if label.starts_with(note_pdf::LABEL_PREFIX) {
        return false;
    }
    label != LABEL || DOG_COMMANDS.contains(&command)
}

/// What a command asks of the window: there (`true`), gone (`false`), or nothing.
fn request_of(command: &str) -> Option<bool> {
    match command {
        "pet_open" => Some(true),
        "pet_close" => Some(false),
        _ => None,
    }
}

/// Keeps what `pet_open` and `pet_close` ask for. Called on the main thread as each call arrives, because the two
/// commands are async and need not run in the order they were made.
pub fn note_request(command: &str) {
    if let Some(wanted) = request_of(command) {
        WANTED.store(wanted, Ordering::SeqCst);
    }
}

#[derive(Debug, PartialEq)]
enum Step {
    Build,
    Destroy,
    Nothing,
}

/// What brings the window to what is wanted.
fn step(wanted: bool, there: bool) -> Step {
    match (wanted, there) {
        (true, false) => Step::Build,
        (false, true) => Step::Destroy,
        _ => Step::Nothing,
    }
}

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

/// Makes or takes away the dog's window, as last asked. Not for the main thread (see `CHANGING`).
fn settle(app: &AppHandle) -> Result<()> {
    let _one = CHANGING.lock().unwrap_or_else(PoisonError::into_inner);
    let window = app.get_webview_window(LABEL);
    match (step(WANTED.load(Ordering::SeqCst), window.is_some()), window) {
        (Step::Build, _) => build(app),
        // `destroy`, not `close`: nothing gets to keep it around, hidden. It is done later, on the main thread:
        // see `destroyed`.
        (Step::Destroy, Some(window)) => {
            DESTROYING.store(true, Ordering::SeqCst);
            window.destroy().map_err(other)
        }
        _ => Ok(()),
    }
}

fn build(app: &AppHandle) -> Result<()> {
    let area = area(app)?;
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("pet.html".into()))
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
        .build()
        .map_err(other)?;
    // Clicks go through the square until the page, which knows where the dog is drawn, says otherwise: until it has
    // mounted, or if it never loads, they are meant for what is underneath. The builder has no option for this.
    if let Err(e) = window.set_ignore_cursor_events(true) {
        eprintln!("[pet] the window takes clicks until its page is there: {e}");
    }
    Ok(())
}

/// The dog's window is gone. If it was asked for again while it was going, it is made now: until this moment the
/// old one was still there, and `pet_open` left it at that. Only after a `destroy` of ours, so that a window the
/// system closes, or one that goes as the app quits, stays gone.
pub fn destroyed(app: &AppHandle) {
    if !DESTROYING.swap(false, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    // not on this, the main, thread
    std::thread::spawn(move || {
        if let Err(e) = settle(&app) {
            eprintln!("[pet] cannot open the window again: {e}");
        }
    });
}

/// Opens the transparent window in which the puppy walks (once), and returns the main monitor's work area.
// async: making a window in a command on the main thread hangs on Windows
#[tauri::command(async)]
pub fn pet_open(app: AppHandle) -> Result<PetArea> {
    let area = area(&app)?;
    settle(&app)?;
    Ok(area)
}

/// Takes the dog's window away.
#[tauri::command(async)]
pub fn pet_close(app: AppHandle) -> Result<()> {
    settle(&app)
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

    #[test]
    fn the_main_window_may_call_anything() {
        for command in ["device_secret_key", "runtime_send", "pet_open", "pet_area"] {
            assert!(may_invoke("main", command), "{command}");
        }
    }

    #[test]
    fn the_dogs_window_may_call_what_the_dog_needs() {
        for command in ["pet_area", "pet_frame", "pet_hidden_by_app", "pet_window_rects"] {
            assert!(may_invoke("pet", command), "{command}");
        }
    }

    #[test]
    fn the_dogs_window_may_call_nothing_else() {
        for command in ["device_secret_key", "secret_delete", "attachment_read", "runtime_send", "pet_open", "pet_close", "pet_nothing"] {
            assert!(!may_invoke("pet", command), "{command}");
        }
    }

    /// Only the exact label is the dog's window; the app opens no other that begins like it.
    #[test]
    fn only_the_exact_label_is_the_dogs() {
        assert!(may_invoke("pet2", "secret_delete"));
        assert!(may_invoke("petty", "secret_delete"));
    }

    /// A new pet command has to be put on one of the two lists.
    #[test]
    fn every_registered_pet_command_is_listed_once() {
        let mut registered: Vec<&str> = include_str!("../lib.rs")
            .lines()
            .filter_map(|line| line.trim().strip_prefix("pet::")?.strip_suffix(','))
            .map(|path| path.rsplit("::").next().unwrap_or(path))
            .collect();
        let mut listed = [DOG_COMMANDS, MAIN_ONLY_COMMANDS].concat();
        registered.sort_unstable();
        listed.sort_unstable();
        assert_eq!(registered, listed);
    }

    #[test]
    fn the_window_follows_the_last_request() {
        assert_eq!(step(true, false), Step::Build);
        assert_eq!(step(false, true), Step::Destroy);
        assert_eq!(step(true, true), Step::Nothing);
        assert_eq!(step(false, false), Step::Nothing);
    }

    #[test]
    fn open_and_close_are_the_requests() {
        assert_eq!(request_of("pet_open"), Some(true));
        assert_eq!(request_of("pet_close"), Some(false));
        assert_eq!(request_of("pet_area"), None);
    }

    /// The plugin calls of the dog's page (apps/pc/src/pet). Each one missing here fails only when the app runs.
    #[test]
    fn the_dogs_window_has_the_permissions_its_page_uses() {
        let capability: serde_json::Value = serde_json::from_str(include_str!("../../capabilities/pet.json")).unwrap();
        let allowed = capability["permissions"].as_array().unwrap();
        for permission in [
            "core:window:allow-set-position",
            "core:window:allow-cursor-position",
            "core:window:allow-scale-factor",
            "core:window:allow-set-ignore-cursor-events",
            "core:window:allow-set-focusable",
            "core:window:allow-set-focus",
            "core:event:allow-listen",
            "core:event:allow-unlisten",
            "core:event:allow-emit-to",
        ] {
            assert!(allowed.iter().any(|p| p == permission), "{permission}");
        }
    }

    /// The page that is printed to PDF has no script (print.ts); the app's commands are none of its business.
    #[test]
    fn the_print_window_may_call_nothing() {
        for command in ["save_note_pdf", "device_secret_key", "attachment_read", "runtime_send", "pet_open", "pet_area"] {
            assert!(!may_invoke("note-print-1", command), "{command}");
            assert!(!may_invoke("note-print-42", command), "{command}");
        }
    }

    #[test]
    fn only_the_print_windows_are_held_as_print_windows() {
        assert!(may_invoke("main", "save_note_pdf"));
        assert!(may_invoke("note-print", "save_note_pdf"));
    }
}
