//! OS keychain access. Secrets never live in files: device private key, engine API keys,
//! ai-memory bearer token and the derived memory-backup key all go through `SecretStore`.

use crate::error::{Result, TarryError};
#[cfg(test)]
use std::collections::HashMap;
#[cfg(test)]
use std::sync::Mutex;

const SERVICE: &str = "app.tarry.desktop";

pub const SLOT_DEVICE_KEY: &str = "device-private-key";
pub const SLOT_AI_MEMORY_TOKEN: &str = "ai-memory-token";
pub const SLOT_BACKUP_KEY: &str = "backup-key";
/// Seals the Gmail tokens the runtime keeps on disk. Rust-only, injected as `vault.key`.
pub const SLOT_RUNTIME_VAULT_KEY: &str = "runtime-vault-key";
pub const ENGINE_KEY_PREFIX: &str = "engine-key:";

/// Engines whose API key may be stored.
pub const ENGINES: [&str; 3] = ["claude-code", "codex", "ollama"];

pub fn engine_slot(engine: &str) -> Result<String> {
    if ENGINES.contains(&engine) {
        Ok(format!("{ENGINE_KEY_PREFIX}{engine}"))
    } else {
        Err(TarryError::Invalid(format!("unknown engine '{engine}'")))
    }
}

/// Slots the frontend may write or delete directly. Device key and backup key are managed
/// by Rust only (generated here, never accepted from JS).
pub fn is_frontend_writable(slot: &str) -> bool {
    slot.strip_prefix(ENGINE_KEY_PREFIX)
        .map(|e| ENGINES.contains(&e))
        .unwrap_or(false)
}

pub trait SecretStore: Send + Sync {
    fn get(&self, slot: &str) -> Result<Option<String>>;
    fn set(&self, slot: &str, value: &str) -> Result<()>;
    fn delete(&self, slot: &str) -> Result<()>;
}

/// Real OS keychain (macOS Keychain, Windows Credential Manager, Secret Service).
pub struct OsKeychain;

impl OsKeychain {
    fn entry(slot: &str) -> Result<keyring::Entry> {
        keyring::Entry::new(SERVICE, slot).map_err(|e| TarryError::Keychain(e.to_string()))
    }
}

impl SecretStore for OsKeychain {
    fn get(&self, slot: &str) -> Result<Option<String>> {
        match Self::entry(slot)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(TarryError::Keychain(e.to_string())),
        }
    }
    fn set(&self, slot: &str, value: &str) -> Result<()> {
        Self::entry(slot)?
            .set_password(value)
            .map_err(|e| TarryError::Keychain(e.to_string()))
    }
    fn delete(&self, slot: &str) -> Result<()> {
        match Self::entry(slot)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(TarryError::Keychain(e.to_string())),
        }
    }
}

/// In-memory store for unit tests.
#[cfg(test)]
#[derive(Default)]
pub struct MemoryStore(Mutex<HashMap<String, String>>);

#[cfg(test)]
impl SecretStore for MemoryStore {
    fn get(&self, slot: &str) -> Result<Option<String>> {
        Ok(self.0.lock().unwrap().get(slot).cloned())
    }
    fn set(&self, slot: &str, value: &str) -> Result<()> {
        self.0.lock().unwrap().insert(slot.to_string(), value.to_string());
        Ok(())
    }
    fn delete(&self, slot: &str) -> Result<()> {
        self.0.lock().unwrap().remove(slot);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn engine_slots_are_whitelisted() {
        assert_eq!(engine_slot("codex").unwrap(), "engine-key:codex");
        assert!(engine_slot("rm -rf").is_err());
    }

    #[test]
    fn frontend_cannot_touch_device_or_backup_keys() {
        assert!(is_frontend_writable("engine-key:claude-code"));
        assert!(!is_frontend_writable(SLOT_DEVICE_KEY));
        assert!(!is_frontend_writable(SLOT_BACKUP_KEY));
        assert!(!is_frontend_writable(SLOT_RUNTIME_VAULT_KEY));
        assert!(!is_frontend_writable(SLOT_AI_MEMORY_TOKEN));
        assert!(!is_frontend_writable("engine-key:evil"));
    }

    #[test]
    fn memory_store_roundtrip() {
        let s = MemoryStore::default();
        assert_eq!(s.get("a").unwrap(), None);
        s.set("a", "1").unwrap();
        assert_eq!(s.get("a").unwrap().as_deref(), Some("1"));
        s.delete("a").unwrap();
        assert_eq!(s.get("a").unwrap(), None);
    }
}
