//! Ed25519 device key. Generated here, private seed stored in the OS keychain only.
//! The frontend gets the public key (base64) and can ask Rust to sign; the seed never leaves.

use crate::error::{Result, TarryError};
use crate::keychain::{SecretStore, SLOT_DEVICE_KEY};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use ed25519_dalek::{Signer, SigningKey};

pub fn random_bytes<const N: usize>() -> Result<[u8; N]> {
    let mut buf = [0u8; N];
    getrandom::fill(&mut buf).map_err(|e| TarryError::Crypto(e.to_string()))?;
    Ok(buf)
}

fn load_or_create(store: &dyn SecretStore) -> Result<SigningKey> {
    if let Some(b64) = store.get(SLOT_DEVICE_KEY)? {
        let bytes = B64
            .decode(b64.trim())
            .map_err(|e| TarryError::Crypto(format!("stored device key is corrupt: {e}")))?;
        let seed: [u8; 32] = bytes
            .try_into()
            .map_err(|_| TarryError::Crypto("stored device key has wrong length".into()))?;
        return Ok(SigningKey::from_bytes(&seed));
    }
    let seed = random_bytes::<32>()?;
    store.set(SLOT_DEVICE_KEY, &B64.encode(seed))?;
    Ok(SigningKey::from_bytes(&seed))
}

/// Returns the base64 public key, creating the key pair on first use.
pub fn ensure_device_key(store: &dyn SecretStore) -> Result<String> {
    let key = load_or_create(store)?;
    Ok(B64.encode(key.verifying_key().to_bytes()))
}

pub fn has_device_key(store: &dyn SecretStore) -> Result<bool> {
    Ok(store.get(SLOT_DEVICE_KEY)?.is_some())
}

/// The stored seed (base64) or `None`.
pub fn export_secret(store: &dyn SecretStore) -> Result<Option<String>> {
    store.get(SLOT_DEVICE_KEY)
}

/// Store a 32-byte seed (base64) and return the matching public key.
pub fn import_secret(store: &dyn SecretStore, seed_b64: &str) -> Result<String> {
    let bytes = B64
        .decode(seed_b64.trim())
        .map_err(|e| TarryError::Crypto(format!("secret key is not base64: {e}")))?;
    let seed: [u8; 32] = bytes
        .try_into()
        .map_err(|_| TarryError::Crypto("secret key must be 32 bytes".into()))?;
    store.set(SLOT_DEVICE_KEY, &B64.encode(seed))?;
    Ok(B64.encode(SigningKey::from_bytes(&seed).verifying_key().to_bytes()))
}

/// Signs `message` (UTF-8, typically the canonical job string from `@tarry/shared`
/// `signJob`) and returns the base64 signature.
pub fn sign(store: &dyn SecretStore, message: &str) -> Result<String> {
    let key = load_or_create(store)?;
    Ok(B64.encode(key.sign(message.as_bytes()).to_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keychain::MemoryStore;
    use ed25519_dalek::{Signature, Verifier, VerifyingKey};

    #[test]
    fn key_is_created_once_and_stable() {
        let s = MemoryStore::default();
        assert!(!has_device_key(&s).unwrap());
        let a = ensure_device_key(&s).unwrap();
        let b = ensure_device_key(&s).unwrap();
        assert_eq!(a, b);
        assert!(has_device_key(&s).unwrap());
        assert_eq!(B64.decode(&a).unwrap().len(), 32);
    }

    #[test]
    fn export_and_import_round_trip() {
        let s = MemoryStore::default();
        assert_eq!(export_secret(&s).unwrap(), None);
        let pk = ensure_device_key(&s).unwrap();
        let secret = export_secret(&s).unwrap().unwrap();
        let s2 = MemoryStore::default();
        assert_eq!(import_secret(&s2, &secret).unwrap(), pk);
        assert!(import_secret(&s2, "AAAA").is_err());
    }

    #[test]
    fn signature_verifies_with_public_key() {
        let s = MemoryStore::default();
        let pk_b64 = ensure_device_key(&s).unwrap();
        let sig_b64 = sign(&s, "job-1|msg-1|chat|abcd").unwrap();
        let pk: [u8; 32] = B64.decode(pk_b64).unwrap().try_into().unwrap();
        let sig: [u8; 64] = B64.decode(sig_b64).unwrap().try_into().unwrap();
        let vk = VerifyingKey::from_bytes(&pk).unwrap();
        assert!(vk.verify(b"job-1|msg-1|chat|abcd", &Signature::from_bytes(&sig)).is_ok());
        assert!(vk.verify(b"tampered", &Signature::from_bytes(&sig)).is_err());
    }

    #[test]
    fn corrupt_stored_key_is_an_error_not_a_silent_reset() {
        let s = MemoryStore::default();
        s.set(SLOT_DEVICE_KEY, "not-base64!!").unwrap();
        assert!(ensure_device_key(&s).is_err());
    }
}
