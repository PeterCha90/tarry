use serde::{Serialize, Serializer};

/// Error type returned from every Tauri command. Serializes to a plain string so the
/// frontend gets a readable message (`invoke` rejects with it).
#[derive(Debug, thiserror::Error)]
pub enum TarryError {
    #[error("keychain: {0}")]
    Keychain(String),
    #[error("invalid input: {0}")]
    Invalid(String),
    #[error("crypto: {0}")]
    Crypto(String),
    #[error("sidecar: {0}")]
    Sidecar(String),
    #[error("{0}")]
    Other(String),
}

impl Serialize for TarryError {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

pub type Result<T> = std::result::Result<T, TarryError>;
