//! Tauri commands exposed to the frontend (`invoke`). Names are snake_case; the TS wrapper
//! lives in `src/native/bridge.ts`.

use crate::ai_memory::{MemoryManager, MemorySnapshot};
use crate::device_key;
use crate::engines::{self, EngineInfo};
use crate::error::{Result, TarryError};
use crate::keychain::{self, SecretStore, SLOT_AI_MEMORY_TOKEN, SLOT_RUNTIME_VAULT_KEY};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use crate::recovery::{RecoveryKeyView, RecoveryState};
use crate::sidecar::{RuntimeManager, RuntimeSnapshot};
use serde_json::{json, Map, Value};
use std::sync::Arc;
use tauri::{AppHandle, State};

pub struct Keychain(pub Arc<dyn SecretStore>);

// ---- keychain ---------------------------------------------------------------------------

/// Save an engine API key. Only `engine-key:*` slots are writable from JS.
#[tauri::command]
pub fn secret_set(kc: State<Keychain>, slot: String, value: String) -> Result<()> {
    if !keychain::is_frontend_writable(&slot) {
        return Err(TarryError::Invalid(format!("slot '{slot}' is not writable")));
    }
    if value.trim().is_empty() {
        return Err(TarryError::Invalid("empty secret".into()));
    }
    kc.0.set(&slot, value.trim())
}

/// Whether a secret exists. The value is never returned to the frontend.
#[tauri::command]
pub fn secret_exists(kc: State<Keychain>, slot: String) -> Result<bool> {
    Ok(kc.0.get(&slot)?.is_some())
}

#[tauri::command]
pub fn secret_delete(kc: State<Keychain>, slot: String) -> Result<()> {
    if !keychain::is_frontend_writable(&slot) {
        return Err(TarryError::Invalid(format!("slot '{slot}' is not writable")));
    }
    kc.0.delete(&slot)
}

// ---- device key -------------------------------------------------------------------------

/// Create (first call) or load the device key; returns the base64 public key.
#[tauri::command]
pub fn device_public_key(kc: State<Keychain>) -> Result<String> {
    device_key::ensure_device_key(kc.0.as_ref())
}

#[tauri::command]
pub fn device_has_key(kc: State<Keychain>) -> Result<bool> {
    device_key::has_device_key(kc.0.as_ref())
}

/// The device secret (base64 seed). The webview signs agent jobs with `@tarry/shared` `signJob`, so it
/// needs the seed; it is only ever held in memory. `None` when no key exists yet.
#[tauri::command]
pub fn device_secret_key(kc: State<Keychain>) -> Result<Option<String>> {
    device_key::export_secret(kc.0.as_ref())
}

/// Replace the device key (used when a client library generated the key pair itself).
#[tauri::command]
pub fn device_import_key(kc: State<Keychain>, secret_key: String) -> Result<String> {
    device_key::import_secret(kc.0.as_ref(), &secret_key)
}

/// Sign the canonical job string with the device key (base64 signature).
#[tauri::command]
pub fn device_sign(kc: State<Keychain>, message: String) -> Result<String> {
    device_key::sign(kc.0.as_ref(), &message)
}

// ---- recovery key -----------------------------------------------------------------------

#[tauri::command]
pub fn recovery_generate(state: State<RecoveryState>) -> Result<RecoveryKeyView> {
    state.generate()
}

#[tauri::command]
pub fn recovery_verify(state: State<RecoveryState>, indices: Vec<usize>, words: Vec<String>) -> Result<bool> {
    state.verify(&indices, &words)
}

/// After the user confirmed: derive + store the backup key, forget the recovery key.
#[tauri::command]
pub fn recovery_commit(state: State<RecoveryState>, kc: State<Keychain>) -> Result<()> {
    state.commit(kc.0.as_ref())
}

#[tauri::command]
pub fn recovery_discard(state: State<RecoveryState>) {
    state.discard()
}

/// New Core PC: derive the backup key from a typed recovery key (PRD 8.5 step 4).
#[tauri::command]
pub fn recovery_restore(state: State<RecoveryState>, kc: State<Keychain>, typed: String) -> Result<()> {
    state.restore(&typed, kc.0.as_ref())
}

// ---- engines ----------------------------------------------------------------------------

#[tauri::command]
pub async fn engines_detect() -> Result<Vec<EngineInfo>> {
    tauri::async_runtime::spawn_blocking(engines::detect)
        .await
        .map_err(|e| TarryError::Other(e.to_string()))
}

// ---- runtime sidecar --------------------------------------------------------------------

/// Merge secrets into the config the sidecar receives on stdin. Pure for testability.
///
/// `base` is the runtime's own config shape (`apps/runtime/src/config.ts`: `supabase`, `session`,
/// `device`, `engines`, `memory`, `workspaces`, `http`, ...). Rust owns the secret-bearing keys and
/// overwrites whatever the frontend put there:
///   - `engines.anthropicApiKey` / `engines.openaiApiKey` from the keychain (`engine-key:*`),
///   - `memory.baseUrl` / `memory.token` when the ai-memory sidecar is ready (otherwise removed).
///   - `vault.key`, the Gmail token vault key (generated once, kept in the keychain).
/// `devicePublicKey` is added for diagnostics (the runtime ignores unknown keys).
pub fn build_runtime_config(
    base: Value,
    store: &dyn SecretStore,
    memory: &MemorySnapshot,
) -> Result<Value> {
    let mut obj: Map<String, Value> = match base {
        Value::Object(m) => m,
        Value::Null => Map::new(),
        _ => return Err(TarryError::Invalid("config must be a JSON object".into())),
    };
    obj.insert("devicePublicKey".into(), json!(device_key::ensure_device_key(store)?));

    let mut engines = match obj.remove("engines") {
        Some(Value::Object(m)) => m,
        _ => Map::new(),
    };
    engines.remove("anthropicApiKey");
    engines.remove("openaiApiKey");
    if let Some(k) = store.get(&keychain::engine_slot("claude-code")?)? {
        engines.insert("anthropicApiKey".into(), json!(k));
    }
    if let Some(k) = store.get(&keychain::engine_slot("codex")?)? {
        engines.insert("openaiApiKey".into(), json!(k));
    }
    obj.insert("engines".into(), Value::Object(engines));

    let mut mem = match obj.remove("memory") {
        Some(Value::Object(m)) => m,
        _ => Map::new(),
    };
    mem.remove("baseUrl");
    mem.remove("token");
    if let (Some(url), Some(token)) = (&memory.mcp_url, store.get(SLOT_AI_MEMORY_TOKEN)?) {
        // The runtime appends `/mcp` itself.
        let base_url = url.trim_end_matches('/').trim_end_matches("/mcp").to_string();
        mem.insert("baseUrl".into(), json!(base_url));
        mem.insert("token".into(), json!(token));
    }
    obj.insert("memory".into(), Value::Object(mem));

    // Whatever the frontend sent under `vault` is dropped; the key only ever comes from the keychain.
    obj.insert("vault".into(), json!({ "key": ensure_vault_key(store)? }));
    Ok(Value::Object(obj))
}

/// The base64 32-byte vault key, created on first use.
fn ensure_vault_key(store: &dyn SecretStore) -> Result<String> {
    if let Some(k) = store.get(SLOT_RUNTIME_VAULT_KEY)? {
        if B64.decode(k.trim()).map(|b| b.len() == 32).unwrap_or(false) {
            return Ok(k.trim().to_string());
        }
        return Err(TarryError::Crypto("stored runtime vault key is corrupt".into()));
    }
    let k = B64.encode(device_key::random_bytes::<32>()?);
    store.set(SLOT_RUNTIME_VAULT_KEY, &k)?;
    Ok(k)
}

#[tauri::command]
pub fn runtime_start(
    app: AppHandle,
    rt: State<RuntimeManager>,
    mem: State<MemoryManager>,
    kc: State<Keychain>,
    config: Value,
) -> Result<()> {
    let cfg = build_runtime_config(config, kc.0.as_ref(), &mem.snapshot())?;
    rt.start(&app, cfg)
}

#[tauri::command]
pub fn runtime_stop(app: AppHandle, rt: State<RuntimeManager>) -> Result<()> {
    rt.stop(&app)
}

#[tauri::command]
pub fn runtime_restart(
    app: AppHandle,
    rt: State<RuntimeManager>,
    mem: State<MemoryManager>,
    kc: State<Keychain>,
    config: Option<Value>,
) -> Result<()> {
    let cfg = match config {
        Some(c) => Some(build_runtime_config(c, kc.0.as_ref(), &mem.snapshot())?),
        None => None,
    };
    rt.restart(&app, cfg)
}

#[tauri::command]
pub fn runtime_status(rt: State<RuntimeManager>) -> RuntimeSnapshot {
    rt.snapshot()
}

/// Send a `{"type":"command", ...}` line to the running runtime.
#[tauri::command]
pub fn runtime_send(rt: State<RuntimeManager>, message: Value) -> Result<()> {
    rt.send(&message)
}

// ---- ai-memory --------------------------------------------------------------------------

// Async so they run off the main thread: start may wait for a stale server to stop and stop
// waits for a graceful shutdown (each up to a few seconds), which would freeze the window.
#[tauri::command]
pub async fn memory_start(app: AppHandle, mem: State<'_, MemoryManager>, kc: State<'_, Keychain>) -> Result<MemorySnapshot> {
    mem.start(&app, kc.0.as_ref())
}

#[tauri::command]
pub async fn memory_stop(app: AppHandle, mem: State<'_, MemoryManager>) -> Result<MemorySnapshot> {
    Ok(mem.stop(&app))
}

#[tauri::command]
pub fn memory_status(mem: State<MemoryManager>) -> MemorySnapshot {
    mem.snapshot()
}

// ---- files / OS -------------------------------------------------------------------------

/// Strip directories and leading dots from a name coming over the network.
pub fn safe_file_name(name: &str) -> String {
    let last = name.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = last.chars().filter(|c| !c.is_control()).collect();
    // dots and spaces together: ". .keep" must not come out as the dotfile ".keep"
    let cleaned = cleaned.trim_start_matches(|c: char| c == '.' || c.is_whitespace()).trim_end();
    if cleaned.is_empty() {
        "file".to_string()
    } else {
        cleaned.chars().take(200).collect()
    }
}

/// `name`, or `stem (1).ext`, `stem (2).ext` ... when it already exists.
pub fn unique_path(dir: &std::path::Path, name: &str) -> std::path::PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let p = std::path::Path::new(name);
    let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| name.to_string());
    let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    for i in 1..10_000 {
        let c = dir.join(format!("{stem} ({i}){ext}"));
        if !c.exists() {
            return c;
        }
    }
    dir.join(format!("{stem} ({}){ext}", std::process::id()))
}

/// FILE-2: store an incoming file in `~/Downloads/Tarry`. Raw request body = file bytes,
/// header `x-file-name` = URI-encoded name. Returns the saved path.
// async: a large file must not be read or written on the main thread, which would hold the window still
#[tauri::command(async)]
pub fn save_download(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(TarryError::Invalid("expected a raw body".into()));
    };
    let raw_name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("file");
    store_download(&app, &percent_decode(raw_name), bytes)
}

/// Writes `bytes` to `~/Downloads/Tarry/<name>` (or a free `name (n)`), and returns the path.
pub fn store_download(app: &AppHandle, name: &str, bytes: &[u8]) -> Result<String> {
    use tauri::Manager;
    let dir = app
        .path()
        .download_dir()
        .map_err(|e| TarryError::Other(e.to_string()))?
        .join("Tarry");
    std::fs::create_dir_all(&dir).map_err(|e| TarryError::Other(e.to_string()))?;
    let name = safe_file_name(name);
    // the auto-download already stored most incoming files: clicking the chip reuses that copy instead of
    // piling up "name (1).pdf", "name (2).pdf" with the same bytes
    if let Some(same) = existing_copy(&dir, &name, bytes) {
        return Ok(same.to_string_lossy().to_string());
    }
    let path = unique_path(&dir, &name);
    std::fs::write(&path, bytes).map_err(|e| TarryError::Other(e.to_string()))?;
    Ok(path.to_string_lossy().to_string())
}

/// A file named `name` (or `stem (n).ext`) in `dir` whose content equals `bytes`.
pub fn existing_copy(dir: &std::path::Path, name: &str, bytes: &[u8]) -> Option<std::path::PathBuf> {
    let p = std::path::Path::new(name);
    let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| name.to_string());
    let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let candidates = std::iter::once(dir.join(name)).chain((1..=20).map(|i| dir.join(format!("{stem} ({i}){ext}"))));
    for c in candidates {
        let Ok(meta) = std::fs::metadata(&c) else { continue };
        if meta.is_file() && meta.len() == bytes.len() as u64 && std::fs::read(&c).map(|b| b == bytes).unwrap_or(false) {
            return Some(c);
        }
    }
    None
}

// Chat attachments are also kept in `~/.tarry/attachments/<transfer id>/<name>`: the runtime hands that path
// to the engine so the agent can read the file, and the chat shows the file from there once the relay has
// deleted its copy. The runtime prunes directories older than 30 days, except those holding the marker.
const KEEP_MARKER: &str = ".keep";

/// A transfer id is a UUID. It becomes a directory name, so nothing else is accepted.
pub fn is_transfer_id(id: &str) -> bool {
    id.len() == 36
        && id.char_indices().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => c == '-',
            _ => c.is_ascii_hexdigit(),
        })
}

/// Writes `bytes` as the only file of `root/<id>/`. The file appears under its final name in one step
/// (written as a dotfile first, which the runtime ignores), so a reader never sees half of it.
pub fn store_attachment(root: &std::path::Path, id: &str, name: &str, bytes: &[u8]) -> Result<std::path::PathBuf> {
    if !is_transfer_id(id) {
        return Err(TarryError::Invalid("not a transfer id".into()));
    }
    let dir = root.join(id);
    std::fs::create_dir_all(&dir).map_err(|e| TarryError::Other(e.to_string()))?;
    let name = safe_file_name(name);
    let part = dir.join(format!(".{name}.part"));
    std::fs::write(&part, bytes).map_err(|e| TarryError::Other(e.to_string()))?;
    // one file per transfer: a copy saved earlier under another name goes away, the marker stays
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p != part && p.is_file() && e.file_name() != KEEP_MARKER {
                let _ = std::fs::remove_file(&p);
            }
        }
    }
    let path = dir.join(&name);
    std::fs::rename(&part, &path).map_err(|e| TarryError::Other(e.to_string()))?;
    Ok(path)
}

/// Creates the empty `root/<id>/.keep`, so the runtime's cleanup never removes this copy.
pub fn keep_attachment(root: &std::path::Path, id: &str) -> Result<()> {
    if !is_transfer_id(id) {
        return Err(TarryError::Invalid("not a transfer id".into()));
    }
    let dir = root.join(id);
    std::fs::create_dir_all(&dir).map_err(|e| TarryError::Other(e.to_string()))?;
    // a linked folder would put the marker outside the attachments directory
    if !std::fs::symlink_metadata(&dir).map_err(|e| TarryError::Other(e.to_string()))?.is_dir() {
        return Err(TarryError::Invalid("not an attachment folder".into()));
    }
    let marker = dir.join(KEEP_MARKER);
    // create_new never follows a link or truncates what is there
    match std::fs::OpenOptions::new().write(true).create_new(true).open(&marker) {
        Ok(_) => Ok(()),
        Err(_) if std::fs::symlink_metadata(&marker).map(|m| m.is_file()).unwrap_or(false) => Ok(()),
        Err(e) => Err(TarryError::Other(e.to_string())),
    }
}

/// The file `store_attachment` kept for `id`, if any.
pub fn stored_attachment(root: &std::path::Path, id: &str) -> Option<std::path::PathBuf> {
    if !is_transfer_id(id) {
        return None;
    }
    let mut files: Vec<std::path::PathBuf> = std::fs::read_dir(root.join(id))
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && !p.file_name().map(|n| n.to_string_lossy().starts_with('.')).unwrap_or(true))
        .collect();
    files.sort();
    files.into_iter().next()
}

fn attachments_root(app: &AppHandle) -> Result<std::path::PathBuf> {
    use tauri::Manager;
    Ok(app.path().home_dir().map_err(|e| TarryError::Other(e.to_string()))?.join(".tarry").join("attachments"))
}

/// Keep a chat attachment on this PC. Raw request body = file bytes, headers `x-transfer-id` and
/// `x-file-name` (URI-encoded). Returns the saved path.
// async: a large file must not be read or written on the main thread, which would hold the window still
#[tauri::command(async)]
pub fn attachment_save(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(TarryError::Invalid("expected a raw body".into()));
    };
    let header = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or("");
    let name = percent_decode(header("x-file-name"));
    let path = store_attachment(&attachments_root(&app)?, header("x-transfer-id"), &name, bytes)?;
    Ok(path.to_string_lossy().to_string())
}

/// File name of the kept copy, or null when this PC has none.
#[tauri::command]
pub fn attachment_name(app: AppHandle, transfer_id: String) -> Result<Option<String>> {
    Ok(stored_attachment(&attachments_root(&app)?, &transfer_id)
        .and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_string())))
}

/// Bytes of the kept copy (raw response body).
// async: a large file must not be read or written on the main thread, which would hold the window still
#[tauri::command(async)]
pub fn attachment_read(app: AppHandle, transfer_id: String) -> Result<tauri::ipc::Response> {
    let path = stored_attachment(&attachments_root(&app)?, &transfer_id)
        .ok_or_else(|| TarryError::Invalid("no local copy of this file".into()))?;
    let bytes = std::fs::read(&path).map_err(|e| TarryError::Other(e.to_string()))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Mark the kept copy as an original that the cleanup must never remove.
#[tauri::command]
pub fn attachment_keep(app: AppHandle, transfer_id: String) -> Result<()> {
    keep_attachment(&attachments_root(&app)?, &transfer_id)
}

/// Show a downloaded file selected in Finder / Explorer. Only paths inside `~/Downloads/Tarry` are accepted.
#[tauri::command]
pub fn reveal_download(app: AppHandle, path: String) -> Result<()> {
    use tauri::Manager;
    let root = app.path().download_dir().map_err(|e| TarryError::Other(e.to_string()))?.join("Tarry");
    let root = std::fs::canonicalize(&root).map_err(|e| TarryError::Other(e.to_string()))?;
    let target = std::fs::canonicalize(&path).map_err(|e| TarryError::Other(e.to_string()))?;
    if !target.starts_with(&root) {
        return Err(TarryError::Invalid("only downloaded files can be shown".into()));
    }
    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open").arg("-R").arg(&target).status();
    #[cfg(windows)]
    let status = std::process::Command::new("explorer").arg(format!("/select,{}", target.display())).status();
    #[cfg(not(any(target_os = "macos", windows)))]
    let status = std::process::Command::new("xdg-open").arg(target.parent().unwrap_or(&root)).status();
    status.map(|_| ()).map_err(|e| TarryError::Other(e.to_string()))
}

/// Set the app icon (Dock on macOS, window icon on Windows) to a preset's prepared PNG.
#[tauri::command]
pub fn set_app_icon_preset(app: AppHandle, preset_id: String) -> Result<()> {
    let png = crate::app_icon::preset_png(&preset_id)?.to_vec();
    crate::app_icon::apply(&app, Some(png))
}

/// Set the app icon from an uploaded image (raw request body), rendered as a rounded square.
#[tauri::command]
pub fn set_app_icon_image(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<()> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(TarryError::Invalid("expected a raw body".into()));
    };
    let png = crate::app_icon::icon_png_for_image(bytes)?;
    crate::app_icon::apply(&app, Some(png))
}

/// Restore the default app icon.
#[tauri::command]
pub fn reset_app_icon(app: AppHandle) -> Result<()> {
    crate::app_icon::apply(&app, None)
}

pub fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 3 <= b.len() && s.is_char_boundary(i + 1) && s.is_char_boundary(i + 3) {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

/// Open an https URL in the system browser (A2UI `open.url`, Google OAuth).
#[tauri::command]
pub fn open_external(app: AppHandle, url: String) -> Result<()> {
    use tauri_plugin_shell::ShellExt;
    let ok = url.starts_with("https://") || url.starts_with("http://127.0.0.1:") || url.starts_with("http://localhost:");
    if !ok {
        return Err(TarryError::Invalid("only https links can be opened".into()));
    }
    #[allow(deprecated)]
    app.shell().open(url, None).map_err(|e| TarryError::Other(e.to_string()))
}

/// Start the app again after an update was installed. Goes through the normal exit (`RunEvent::Exit`), so the
/// child processes are stopped before the new copy starts.
#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.request_restart();
}

// ---- puppy window (development only) ------------------------------------------------------

/// The part of a monitor without the menu bar and the Dock or taskbar, in logical pixels.
#[cfg(debug_assertions)]
#[derive(serde::Serialize)]
pub struct WorkArea {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Opens the transparent window in which the puppy walks (once), and returns the main monitor's work area.
/// The window's own page calls it too, to learn where it may walk.
// async: making a window in a command on the main thread hangs on Windows
#[cfg(debug_assertions)]
#[tauri::command(async)]
pub fn pet_spike_open(app: AppHandle) -> Result<WorkArea> {
    open_pet_spike(&app)
}

/// `TARRY_PET_SPIKE_CYCLE=1` makes the puppy go through its growth stages, 6 seconds each.
#[cfg(debug_assertions)]
pub fn open_pet_spike(app: &AppHandle) -> Result<WorkArea> {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
    const LABEL: &str = "pet-spike";
    const SIZE: f64 = 170.0;

    let other = |e: tauri::Error| TarryError::Other(e.to_string());
    let monitor = app
        .primary_monitor()
        .map_err(other)?
        .ok_or_else(|| TarryError::Other("no monitor".into()))?;
    let scale = monitor.scale_factor();
    let position = monitor.work_area().position.to_logical::<f64>(scale);
    let size = monitor.work_area().size.to_logical::<f64>(scale);
    let area = WorkArea { x: position.x, y: position.y, width: size.width, height: size.height };

    if app.get_webview_window(LABEL).is_none() {
        let cycle = std::env::var("TARRY_PET_SPIKE_CYCLE").is_ok_and(|v| v == "1");
        let page = if cycle { "pet-spike.html?cycle=1" } else { "pet-spike.html" };
        WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App(page.into()))
            .title("Tarry pet spike")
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
    }
    Ok(area)
}

/// Moves and resizes the puppy window in one step, so that what it shows is never half way there. The frame is in
/// logical px from the top left of the primary monitor, as the other two window calls are.
#[cfg(debug_assertions)]
#[tauri::command]
pub fn pet_spike_frame(window: tauri::WebviewWindow, x: f64, y: f64, width: f64, height: f64) -> Result<()> {
    let other = |e: tauri::Error| TarryError::Other(e.to_string());
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::NSWindow;

        let scale = window.scale_factor().map_err(other)?;
        let now = window.outer_position().map_err(other)?.to_logical::<f64>(scale);
        let pointer = window.ns_window().map_err(other)?;
        // SAFETY: the pointer is this window's NSWindow, and a command that is not async runs on the main thread.
        let ns_window: &NSWindow = unsafe { &*pointer.cast() };
        let mut frame = ns_window.frame();
        // Cocoa counts from the lower left, upward: the move is applied to where the window is.
        let top = frame.origin.y + frame.size.height - (y - now.y);
        frame.origin.x += x - now.x;
        frame.origin.y = top - height;
        frame.size.width = width;
        frame.size.height = height;
        ns_window.setFrame_display(frame, true);
    }
    #[cfg(not(target_os = "macos"))]
    {
        window.set_size(tauri::LogicalSize::new(width, height)).map_err(other)?;
        window.set_position(tauri::LogicalPosition::new(x, y)).map_err(other)?;
    }
    Ok(())
}

// ---- misc -------------------------------------------------------------------------------

#[tauri::command]
pub fn platform_info() -> Value {
    json!({
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        // matches DevicePlatform in @tarry/shared
        "platform": if cfg!(target_os = "macos") { "macos" } else { "windows" },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const TID: &str = "0b7e3c1a-9f2d-4c55-8a10-3e5d7f9b2c44";

    #[test]
    fn transfer_ids_are_uuids_only() {
        assert!(is_transfer_id(TID));
        assert!(!is_transfer_id("../../etc"));
        assert!(!is_transfer_id("0b7e3c1a-9f2d-4c55-8a10-3e5d7f9b2c4"));
        assert!(!is_transfer_id("0b7e3c1a/9f2d-4c55-8a10-3e5d7f9b2c44"));
        assert!(!is_transfer_id(""));
    }

    #[test]
    fn an_attachment_is_stored_once_per_transfer_and_read_back() {
        let root = tempfile::tempdir().unwrap();
        let path = store_attachment(root.path(), TID, "../receipt.png", b"one").unwrap();
        assert_eq!(path, root.path().join(TID).join("receipt.png"));
        assert_eq!(stored_attachment(root.path(), TID), Some(path.clone()));
        assert_eq!(std::fs::read(&path).unwrap(), b"one");

        // saving again under another name replaces the copy instead of adding a second file
        let again = store_attachment(root.path(), TID, "photo.jpg", b"two").unwrap();
        assert_eq!(stored_attachment(root.path(), TID), Some(again.clone()));
        assert_eq!(std::fs::read_dir(root.path().join(TID)).unwrap().count(), 1);
        assert_eq!(std::fs::read(&again).unwrap(), b"two");
    }

    #[test]
    fn a_bad_id_never_touches_the_disk() {
        let root = tempfile::tempdir().unwrap();
        assert!(store_attachment(root.path(), "../escape", "a.txt", b"x").is_err());
        assert_eq!(stored_attachment(root.path(), "../escape"), None);
        assert_eq!(stored_attachment(root.path(), TID), None);
        assert_eq!(std::fs::read_dir(root.path()).unwrap().count(), 0);
    }
    #[test]
    fn saving_again_leaves_the_keep_marker() {
        let root = tempfile::tempdir().unwrap();
        let first = store_attachment(root.path(), TID, "a.txt", b"one").unwrap();
        let marker = root.path().join(TID).join(".keep");
        std::fs::write(&marker, b"").unwrap();
        let second = store_attachment(root.path(), TID, "b.txt", b"two").unwrap();
        assert!(!first.exists());
        assert!(marker.is_file());
        assert_eq!(std::fs::read(&second).unwrap(), b"two");
    }

    #[test]
    fn no_saved_file_can_take_the_marker_name() {
        assert_eq!(safe_file_name(".keep"), "keep");
        assert_eq!(safe_file_name("../.keep"), "keep");
        assert_eq!(safe_file_name(" ..keep"), "keep");
        assert_eq!(safe_file_name(". .keep"), "keep");
        assert_eq!(safe_file_name("\u{1}.keep"), "keep");
    }

    #[test]
    fn the_marker_is_never_read_as_the_attachment() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join(TID)).unwrap();
        std::fs::write(root.path().join(TID).join(".keep"), b"").unwrap();
        assert_eq!(stored_attachment(root.path(), TID), None);
        let path = store_attachment(root.path(), TID, "a.txt", b"one").unwrap();
        assert_eq!(stored_attachment(root.path(), TID), Some(path));
    }

    #[test]
    fn keeping_creates_an_empty_marker_once() {
        let root = tempfile::tempdir().unwrap();
        let attachments = root.path().join("attachments");
        keep_attachment(&attachments, TID).unwrap();
        let marker = attachments.join(TID).join(".keep");
        assert!(marker.is_file());
        assert_eq!(std::fs::read(&marker).unwrap(), b"");

        // an existing marker is left as it is
        std::fs::write(&marker, b"x").unwrap();
        keep_attachment(&attachments, TID).unwrap();
        assert_eq!(std::fs::read(&marker).unwrap(), b"x");
    }

    #[test]
    fn keeping_rejects_anything_but_a_uuid() {
        let root = tempfile::tempdir().unwrap();
        let attachments = root.path().join("attachments");
        for id in ["", "..", "../escape", "a/b", "a\\b", "0b7e3c1a/9f2d-4c55-8a10-3e5d7f9b2c44"] {
            assert!(keep_attachment(&attachments, id).is_err(), "{id}");
        }
        assert_eq!(std::fs::read_dir(root.path()).unwrap().count(), 0);
    }

    #[test]
    fn keeping_fails_when_something_else_sits_at_the_marker() {
        let root = tempfile::tempdir().unwrap();
        let marker = root.path().join(TID).join(".keep");
        std::fs::create_dir_all(&marker).unwrap();
        assert!(keep_attachment(root.path(), TID).is_err());
        assert!(marker.is_dir());
    }

    #[cfg(unix)]
    #[test]
    fn keeping_never_writes_through_a_link() {
        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();

        // a linked marker
        std::fs::create_dir(root.path().join(TID)).unwrap();
        let marker = root.path().join(TID).join(".keep");
        std::os::unix::fs::symlink(outside.path().join("target"), &marker).unwrap();
        assert!(keep_attachment(root.path(), TID).is_err());

        // a linked transfer folder
        let other = "1b7e3c1a-9f2d-4c55-8a10-3e5d7f9b2c44";
        std::os::unix::fs::symlink(outside.path(), root.path().join(other)).unwrap();
        assert!(keep_attachment(root.path(), other).is_err());

        assert_eq!(std::fs::read_dir(outside.path()).unwrap().count(), 0);
    }

    use crate::ai_memory::MemoryStatus;
    use crate::keychain::MemoryStore;

    fn snap(url: Option<&str>) -> MemorySnapshot {
        MemorySnapshot {
            status: if url.is_some() { MemoryStatus::Ready } else { MemoryStatus::Off },
            port: None,
            mcp_url: url.map(String::from),
            binary: None,
            message: None,
        }
    }

    #[test]
    fn runtime_config_injects_public_key_and_engine_keys_into_engines() {
        let s = MemoryStore::default();
        s.set("engine-key:claude-code", "sk-ant-x").unwrap();
        let cfg = build_runtime_config(json!({"device":{"id":"d1"},"engines":{"ollamaModel":"m"}}), &s, &snap(None)).unwrap();
        assert_eq!(cfg["device"]["id"], "d1");
        assert!(cfg["devicePublicKey"].as_str().unwrap().len() > 20);
        assert_eq!(cfg["engines"]["anthropicApiKey"], "sk-ant-x");
        assert_eq!(cfg["engines"]["ollamaModel"], "m");
        assert!(cfg["engines"].get("openaiApiKey").is_none());
        assert!(cfg["memory"].get("baseUrl").is_none());
    }

    #[test]
    fn runtime_config_points_memory_at_ready_ai_memory_without_mcp_suffix() {
        let s = MemoryStore::default();
        s.set(SLOT_AI_MEMORY_TOKEN, "tok").unwrap();
        let cfg = build_runtime_config(Value::Null, &s, &snap(Some("http://127.0.0.1:9/mcp"))).unwrap();
        assert_eq!(cfg["memory"]["baseUrl"], "http://127.0.0.1:9");
        assert_eq!(cfg["memory"]["token"], "tok");
    }

    #[test]
    fn runtime_config_rejects_non_objects() {
        let s = MemoryStore::default();
        assert!(build_runtime_config(json!([1]), &s, &snap(None)).is_err());
    }

    #[test]
    fn frontend_supplied_secrets_cannot_override_injected_ones() {
        let s = MemoryStore::default();
        let cfg = build_runtime_config(
            json!({"engines":{"openaiApiKey":"evil"},"memory":{"token":"evil","baseUrl":"http://evil","enabled":true}}),
            &s,
            &snap(None),
        )
        .unwrap();
        assert!(cfg["engines"].get("openaiApiKey").is_none());
        assert!(cfg["memory"].get("token").is_none());
        assert!(cfg["memory"].get("baseUrl").is_none());
        assert_eq!(cfg["memory"]["enabled"], true);
    }

    #[test]
    fn vault_key_is_generated_once_and_reused() {
        let s = MemoryStore::default();
        let a = build_runtime_config(Value::Null, &s, &snap(None)).unwrap();
        let b = build_runtime_config(Value::Null, &s, &snap(None)).unwrap();
        let key = a["vault"]["key"].as_str().unwrap();
        assert_eq!(B64.decode(key).unwrap().len(), 32);
        assert_eq!(a["vault"]["key"], b["vault"]["key"]);
        assert_eq!(s.get(SLOT_RUNTIME_VAULT_KEY).unwrap().as_deref(), Some(key));
    }

    #[test]
    fn frontend_cannot_override_the_vault_key() {
        let s = MemoryStore::default();
        let cfg = build_runtime_config(json!({"vault":{"key":"evil","x":1}}), &s, &snap(None)).unwrap();
        assert_ne!(cfg["vault"]["key"], "evil");
        assert!(cfg["vault"].get("x").is_none());
    }

    #[test]
    fn download_names_are_sanitised() {
        assert_eq!(safe_file_name("../../etc/passwd"), "passwd");
        assert_eq!(safe_file_name("a/b\\c.txt"), "c.txt");
        assert_eq!(safe_file_name(".hidden"), "hidden");
        assert_eq!(safe_file_name("   "), "file");
        assert_eq!(safe_file_name("보고서.pdf"), "보고서.pdf");
    }

    #[test]
    fn download_names_do_not_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        let a = unique_path(dir.path(), "r.txt");
        std::fs::write(&a, b"1").unwrap();
        let b = unique_path(dir.path(), "r.txt");
        assert_ne!(a, b);
        assert!(b.file_name().unwrap().to_string_lossy().starts_with("r (1)"));
    }

    #[test]
    fn existing_copy_reuses_identical_files_only() {
        let dir = tempfile::tempdir().unwrap();
        assert!(existing_copy(dir.path(), "a.pdf", b"one").is_none());
        std::fs::write(dir.path().join("a.pdf"), b"other").unwrap();
        std::fs::write(dir.path().join("a (1).pdf"), b"one").unwrap();
        assert_eq!(existing_copy(dir.path(), "a.pdf", b"one"), Some(dir.path().join("a (1).pdf")));
        assert!(existing_copy(dir.path(), "a.pdf", b"two").is_none());
    }
}
