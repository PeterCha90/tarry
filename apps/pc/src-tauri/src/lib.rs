mod ai_memory;
mod app_icon;
mod commands;
mod device_key;
mod engines;
mod error;
mod keychain;
mod note_pdf;
mod pet;
mod recovery;
mod sidecar;
mod tray;

use std::sync::Arc;
use tauri::{Manager, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // Single instance must be registered first. With the `deep-link` feature it forwards
    // `tarry://` URLs opened while the app is already running to the first instance.
    #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show_main_window(app);
        }));
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    // Which window may call which of these is decided in front of them, in `invoke_handler`.
    let commands: Box<dyn Fn(tauri::ipc::Invoke) -> bool + Send + Sync> = Box::new(tauri::generate_handler![
        commands::secret_set,
        commands::secret_exists,
        commands::secret_delete,
        commands::device_public_key,
        commands::device_has_key,
        commands::device_sign,
        commands::device_secret_key,
        commands::device_import_key,
        commands::recovery_generate,
        commands::recovery_verify,
        commands::recovery_commit,
        commands::recovery_discard,
        commands::recovery_restore,
        commands::engines_detect,
        commands::runtime_start,
        commands::runtime_stop,
        commands::runtime_restart,
        commands::runtime_status,
        commands::runtime_send,
        commands::memory_start,
        commands::memory_stop,
        commands::memory_status,
        commands::platform_info,
        commands::save_download,
        commands::reveal_download,
        note_pdf::save_note_pdf,
        commands::attachment_save,
        commands::attachment_name,
        commands::attachment_read,
        commands::attachment_keep,
        commands::open_external,
        commands::restart_app,
        commands::set_app_icon_preset,
        commands::set_app_icon_image,
        commands::reset_app_icon,
        tray::set_tray_language,
        tray::set_tray_core_visible,
        pet::pet_open,
        pet::pet_close,
        pet::pet_area,
        pet::pet_frame,
        pet::pet_hidden_by_app,
        pet::rects::pet_window_rects,
    ]);

    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .manage(commands::Keychain(Arc::new(keychain::OsKeychain)))
        .manage(recovery::RecoveryState::default())
        .manage(sidecar::RuntimeManager::default())
        .manage(ai_memory::MemoryManager::default())
        .manage(tray::TrayState::default())
        .manage(note_pdf::PrintPages::default())
        .register_uri_scheme_protocol(note_pdf::SCHEME, |ctx, request| note_pdf::serve(ctx.app_handle(), &request))
        .setup(|app| {
            #[cfg(any(windows, target_os = "linux"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                // Dev builds are not installed, so register the scheme at runtime.
                let _ = app.deep_link().register_all();
            }
            tray::build(app.handle())?;
            // macOS shows nothing from an app that was never allowed to notify, and does not ask by itself:
            // ask once, at the first start, so the first reminder is not the one that gets lost. Off the main
            // thread (the answer arrives when the user picks one). A dev binary has no bundle and is skipped.
            // Once the user (or macOS) has said no, this never asks again: the logged state is how to tell
            // "denied in System Settings > Notifications" apart from a reminder that was never sent.
            #[cfg(target_os = "macos")]
            if !tauri::is_dev() {
                std::thread::spawn(|| {
                    let granted = notify_rust::request_auth_blocking();
                    let settings = notify_rust::get_notification_settings_blocking();
                    eprintln!("[notify] permission: {granted:?}, settings: {settings:?}");
                });
            }
            if std::env::args().any(|a| a == "--minimized") {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.hide();
                }
            }
            Ok(())
        })
        // The app keeps running in the tray when the window is closed (reminders, and the Core when AI is on).
        // The dog's window is the exception: it closes for good.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if pet::hides_on_close(window.label()) {
                    let _ = window.hide();
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(move |invoke| {
            let (label, command) = (invoke.message.webview_ref().label(), invoke.message.command());
            if !pet::may_invoke(label, command) {
                let refusal = format!("Command {command} not allowed in this window");
                invoke.resolver.reject(refusal);
                return true;
            }
            pet::note_request(command);
            commands(invoke)
        })
        .build(tauri::generate_context!())
        .expect("error while building Tarry")
        .run(|app, event| match event {
            // Tauri has forgotten the window by now, so the label is free again.
            tauri::RunEvent::WindowEvent { label, event: WindowEvent::Destroyed, .. } if label == pet::LABEL => {
                pet::destroyed(app);
            }
            // Managed state is not dropped on exit, so child processes started with
            // std::process would outlive the app and hold ai-memory's data-dir lock.
            tauri::RunEvent::Exit => {
                app.state::<ai_memory::MemoryManager>().shutdown();
            }
            // Closing the window only hides it, and macOS sends this (not a second launch) when the Dock or
            // Launchpad icon of a running app is clicked: without it the window could never come back. It does not
            // go by `has_visible_windows`, which the dog's window alone makes true.
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => {
                let main_visible = app.get_webview_window("main").is_some_and(|w| w.is_visible().unwrap_or(false));
                if pet::should_show_main(main_visible) {
                    tray::show_main_window(app);
                }
            }
            _ => {}
        });
}
