//! Recovery key for the encrypted memory backup (PRD MEM-12).
//!
//! 32 random bytes are shown once as 13 groups of base32 ("words", 4 chars each, last group
//! is 4 chars too: 52 chars total). The raw key is only ever held in process memory during
//! onboarding. Only a *derived* backup key (domain-separated SHA-256) is committed to the OS
//! keychain, so backups can be encrypted without ever writing the recovery key anywhere.

use crate::device_key::random_bytes;
use crate::error::{Result, TarryError};
use crate::keychain::{SecretStore, SLOT_BACKUP_KEY};
use data_encoding::BASE32_NOPAD;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::sync::Mutex;

pub const GROUP_LEN: usize = 4;

#[derive(Debug, Clone, Serialize)]
pub struct RecoveryKeyView {
    /// 13 groups, e.g. ["ABCD", "EFGH", ...]. Shown to the user once.
    pub groups: Vec<String>,
    /// Indices (0-based, ascending) of two groups the user must re-type to confirm.
    pub challenge: [usize; 2],
}

/// Pure encoding: 32 bytes -> groups.
pub fn encode_groups(bytes: &[u8; 32]) -> Vec<String> {
    BASE32_NOPAD
        .encode(bytes)
        .as_bytes()
        .chunks(GROUP_LEN)
        .map(|c| String::from_utf8_lossy(c).into_owned())
        .collect()
}

/// Parse user-typed groups (any spacing, dashes, case) back to the 32 raw bytes.
pub fn decode_groups(input: &str) -> Result<[u8; 32]> {
    let cleaned: String = input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .collect::<String>()
        .to_uppercase();
    let bytes = BASE32_NOPAD
        .decode(cleaned.as_bytes())
        .map_err(|e| TarryError::Invalid(format!("복구 키 형식이 올바르지 않아요: {e}")))?;
    bytes
        .try_into()
        .map_err(|_| TarryError::Invalid("복구 키 길이가 올바르지 않아요".into()))
}

/// Backup encryption key derived from the recovery key (never the recovery key itself).
pub fn derive_backup_key(recovery: &[u8; 32]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(b"tarry/backup-key/v1\0");
    h.update(recovery);
    h.finalize().into()
}

fn pick_challenge(groups: usize) -> Result<[usize; 2]> {
    // Rejection sampling avoids modulo bias.
    let mut picked: Vec<usize> = Vec::new();
    while picked.len() < 2 {
        let [b] = random_bytes::<1>()?;
        if (b as usize) < (256 / groups) * groups {
            let idx = b as usize % groups;
            if !picked.contains(&idx) {
                picked.push(idx);
            }
        }
    }
    picked.sort_unstable();
    Ok([picked[0], picked[1]])
}

/// Holds the pending recovery key between `generate` and `commit`/`discard`.
#[derive(Default)]
pub struct RecoveryState(Mutex<Option<[u8; 32]>>);

impl RecoveryState {
    pub fn generate(&self) -> Result<RecoveryKeyView> {
        let key = random_bytes::<32>()?;
        let groups = encode_groups(&key);
        let challenge = pick_challenge(groups.len())?;
        *self.0.lock().unwrap() = Some(key);
        Ok(RecoveryKeyView { groups, challenge })
    }

    /// True when `words` match the pending key's groups at `indices` (case-insensitive).
    pub fn verify(&self, indices: &[usize], words: &[String]) -> Result<bool> {
        if indices.len() != words.len() || indices.is_empty() {
            return Err(TarryError::Invalid("indices and words must match".into()));
        }
        let guard = self.0.lock().unwrap();
        let key = guard
            .as_ref()
            .ok_or_else(|| TarryError::Invalid("no pending recovery key".into()))?;
        let groups = encode_groups(key);
        Ok(indices.iter().zip(words).all(|(i, w)| {
            groups
                .get(*i)
                .map(|g| g.eq_ignore_ascii_case(w.trim()))
                .unwrap_or(false)
        }))
    }

    /// Derive + store the backup key in the keychain and forget the recovery key.
    pub fn commit(&self, store: &dyn SecretStore) -> Result<()> {
        let key = self
            .0
            .lock()
            .unwrap()
            .take()
            .ok_or_else(|| TarryError::Invalid("no pending recovery key".into()))?;
        let derived = derive_backup_key(&key);
        store.set(SLOT_BACKUP_KEY, &data_encoding::HEXLOWER.encode(&derived))
    }

    /// Restore flow (new Core PC): user typed the recovery key; derive and store the backup key.
    pub fn restore(&self, typed: &str, store: &dyn SecretStore) -> Result<()> {
        let key = decode_groups(typed)?;
        store.set(
            SLOT_BACKUP_KEY,
            &data_encoding::HEXLOWER.encode(&derive_backup_key(&key)),
        )
    }

    pub fn discard(&self) {
        *self.0.lock().unwrap() = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keychain::MemoryStore;

    #[test]
    fn groups_are_13_of_4_base32_chars() {
        let g = encode_groups(&[7u8; 32]);
        assert_eq!(g.len(), 13);
        assert!(g.iter().all(|x| x.len() == 4));
        assert!(g.concat().chars().all(|c| c.is_ascii_uppercase() || ('2'..='7').contains(&c)));
    }

    #[test]
    fn encode_decode_roundtrip_with_messy_input() {
        let mut key = [0u8; 32];
        for (i, b) in key.iter_mut().enumerate() {
            *b = (i * 7 + 3) as u8;
        }
        let groups = encode_groups(&key);
        let typed = groups.join(" - ").to_lowercase();
        assert_eq!(decode_groups(&typed).unwrap(), key);
        assert!(decode_groups("AAAA").is_err());
        assert!(decode_groups("!!!!").is_err());
    }

    #[test]
    fn challenge_has_two_distinct_sorted_indices() {
        let st = RecoveryState::default();
        for _ in 0..50 {
            let v = st.generate().unwrap();
            assert!(v.challenge[0] < v.challenge[1]);
            assert!(v.challenge[1] < v.groups.len());
        }
    }

    #[test]
    fn verify_checks_the_requested_words() {
        let st = RecoveryState::default();
        let v = st.generate().unwrap();
        let idx = v.challenge;
        let ok: Vec<String> = idx.iter().map(|i| v.groups[*i].to_lowercase()).collect();
        assert!(st.verify(&idx, &ok).unwrap());
        let bad = vec!["ZZZZ".to_string(), v.groups[idx[1]].clone()];
        assert!(!st.verify(&idx, &bad).unwrap());
        assert!(st.verify(&[99], &["AAAA".to_string()]).unwrap() == false);
    }

    #[test]
    fn commit_stores_only_derived_key_and_forgets_recovery_key() {
        let st = RecoveryState::default();
        let v = st.generate().unwrap();
        let store = MemoryStore::default();
        st.commit(&store).unwrap();
        let stored = store.get(SLOT_BACKUP_KEY).unwrap().unwrap();
        assert_eq!(stored.len(), 64);
        // the stored value is not the recovery key itself
        assert!(!stored.eq_ignore_ascii_case(&v.groups.concat()));
        // second commit fails: key was forgotten
        assert!(st.commit(&store).is_err());
    }

    #[test]
    fn restore_derives_same_key_as_commit() {
        let st = RecoveryState::default();
        let v = st.generate().unwrap();
        let a = MemoryStore::default();
        st.commit(&a).unwrap();
        let b = MemoryStore::default();
        RecoveryState::default().restore(&v.groups.join(" "), &b).unwrap();
        assert_eq!(a.get(SLOT_BACKUP_KEY).unwrap(), b.get(SLOT_BACKUP_KEY).unwrap());
    }
}
