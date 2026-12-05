//! Tauri commands exposed to the frontend (`invoke`). Names are snake_case; the TS wrapper
//! lives in `src/native/bridge.ts`.

use crate::ai_memory::{MemoryManager, MemorySnapshot};
use crate::device_key;
use crate::engines::{self, EngineInfo};
use crate::error::{Result, TarryError};
use crate::keychain::{self, SecretStore, ENGINES, SLOT_AI_MEMORY_TOKEN};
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
/// `base` is whatever the frontend knows (supabase url, user token, device id, workspace
/// allowlist ...). Rust adds `devicePublicKey`, `engineKeys` (present ones only) and `aiMemory`.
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
    let mut keys = Map::new();
    for e in ENGINES {
        if let Some(k) = store.get(&keychain::engine_slot(e)?)? {
            keys.insert(e.to_string(), json!(k));
        }
    }
    obj.insert("engineKeys".into(), Value::Object(keys));
    if let (Some(url), Some(token)) = (&memory.mcp_url, store.get(SLOT_AI_MEMORY_TOKEN)?) {
        obj.insert("aiMemory".into(), json!({ "url": url, "token": token }));
    } else {
        obj.insert("aiMemory".into(), Value::Null);
    }
    Ok(Value::Object(obj))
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

#[tauri::command]
pub fn memory_start(app: AppHandle, mem: State<MemoryManager>, kc: State<Keychain>) -> Result<MemorySnapshot> {
    mem.start(&app, kc.0.as_ref())
}

#[tauri::command]
pub fn memory_stop(app: AppHandle, mem: State<MemoryManager>) -> MemorySnapshot {
    mem.stop(&app)
}

#[tauri::command]
pub fn memory_status(mem: State<MemoryManager>) -> MemorySnapshot {
    mem.snapshot()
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
    fn runtime_config_injects_public_key_and_present_engine_keys_only() {
        let s = MemoryStore::default();
        s.set("engine-key:claude-code", "sk-ant-x").unwrap();
        let cfg = build_runtime_config(json!({"deviceId":"d1"}), &s, &snap(None)).unwrap();
        assert_eq!(cfg["deviceId"], "d1");
        assert!(cfg["devicePublicKey"].as_str().unwrap().len() > 20);
        assert_eq!(cfg["engineKeys"]["claude-code"], "sk-ant-x");
        assert!(cfg["engineKeys"].get("codex").is_none());
        assert!(cfg["aiMemory"].is_null());
    }

    #[test]
    fn runtime_config_includes_ai_memory_only_when_ready() {
        let s = MemoryStore::default();
        s.set(SLOT_AI_MEMORY_TOKEN, "tok").unwrap();
        let cfg = build_runtime_config(Value::Null, &s, &snap(Some("http://127.0.0.1:9/mcp"))).unwrap();
        assert_eq!(cfg["aiMemory"]["url"], "http://127.0.0.1:9/mcp");
        assert_eq!(cfg["aiMemory"]["token"], "tok");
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
            json!({"engineKeys":{"codex":"evil"},"aiMemory":{"token":"evil"}}),
            &s,
            &snap(None),
        )
        .unwrap();
        assert!(cfg["engineKeys"].get("codex").is_none());
        assert!(cfg["aiMemory"].is_null());
    }
}
