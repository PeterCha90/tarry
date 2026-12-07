//! ai-memory sidecar (PRD 5.7): loopback-only server with a generated bearer token.
//! The binary is OPTIONAL. When it cannot be found the status is `unavailable` and the rest of
//! the app keeps working.
//!
//! Binary lookup order: `TARRY_AI_MEMORY_BIN`, `<resource_dir>/binaries/ai-memory-<triple>`,
//! next to the executable (`ai-memory[.exe]`), then PATH.
//!
//! NOTE (verify in phase 2): CLI flags follow ai-memory's README (`serve --transport http`).
//! They are isolated in `build_args` so a version bump only touches one function.

use crate::device_key::random_bytes;
use crate::error::{Result, TarryError};
use crate::keychain::{SecretStore, SLOT_AI_MEMORY_TOKEN};
use serde::Serialize;
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

pub const EVENT_MEMORY: &str = "tarry://memory";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MemoryStatus {
    Unavailable,
    Off,
    Starting,
    Ready,
    Error,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemorySnapshot {
    pub status: MemoryStatus,
    pub port: Option<u16>,
    /// `http://127.0.0.1:<port>/mcp` when ready. The token is never included.
    pub mcp_url: Option<String>,
    pub binary: Option<String>,
    pub message: Option<String>,
}

/// 32 random bytes as hex, used as bearer token.
pub fn generate_token() -> Result<String> {
    Ok(data_encoding::HEXLOWER.encode(&random_bytes::<32>()?))
}

pub fn target_triple_suffix() -> &'static str {
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "aarch64-apple-darwin"
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        "x86_64-apple-darwin"
    } else if cfg!(all(windows, target_arch = "x86_64")) {
        "x86_64-pc-windows-msvc"
    } else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        "x86_64-unknown-linux-gnu"
    } else {
        "unknown"
    }
}

fn exe_name(base: &str) -> String {
    if cfg!(windows) {
        format!("{base}.exe")
    } else {
        base.to_string()
    }
}

/// Pure lookup over explicit candidate dirs (testable).
pub fn find_binary(
    env_override: Option<PathBuf>,
    resource_dir: Option<&Path>,
    exe_dir: Option<&Path>,
    path_var: Option<std::ffi::OsString>,
) -> Option<PathBuf> {
    if let Some(p) = env_override {
        if p.is_file() {
            return Some(p);
        }
    }
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(r) = resource_dir {
        candidates.push(r.join("binaries").join(exe_name(&format!("ai-memory-{}", target_triple_suffix()))));
        candidates.push(r.join(exe_name("ai-memory")));
    }
    if let Some(e) = exe_dir {
        candidates.push(e.join(exe_name("ai-memory")));
    }
    if let Some(c) = candidates.into_iter().find(|c| c.is_file()) {
        return Some(c);
    }
    let path = path_var?;
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/"));
    which::which_in("ai-memory", Some(path), cwd).ok()
}

/// Verified against ai-memory 3.7.3: `serve` has no `--host`/`--port`, only `--bind <addr:port>`.
/// The bearer token comes from the `AI_MEMORY_AUTH_TOKEN` env var (see `start`).
pub fn build_args(port: u16, data_dir: &Path) -> Vec<String> {
    vec![
        "serve".into(),
        "--transport".into(),
        "http".into(),
        "--bind".into(),
        format!("127.0.0.1:{port}"),
        "--data-dir".into(),
        data_dir.display().to_string(),
    ]
}

/// Reserve a free loopback port.
pub fn free_port() -> Result<u16> {
    let l = TcpListener::bind("127.0.0.1:0").map_err(|e| TarryError::Other(e.to_string()))?;
    Ok(l.local_addr().map_err(|e| TarryError::Other(e.to_string()))?.port())
}

struct Inner {
    child: Option<Child>,
    snap: MemorySnapshot,
    generation: u64,
}

#[derive(Clone)]
pub struct MemoryManager {
    inner: Arc<Mutex<Inner>>,
}

impl Default for MemoryManager {
    fn default() -> Self {
        Self {
            inner: Arc::new(Mutex::new(Inner {
                child: None,
                snap: MemorySnapshot {
                    status: MemoryStatus::Off,
                    port: None,
                    mcp_url: None,
                    binary: None,
                    message: None,
                },
                generation: 0,
            })),
        }
    }
}

impl MemoryManager {
    pub fn snapshot(&self) -> MemorySnapshot {
        self.inner.lock().unwrap().snap.clone()
    }

    fn update(&self, app: &AppHandle, generation: u64, f: impl FnOnce(&mut MemorySnapshot)) {
        let snap = {
            let mut g = self.inner.lock().unwrap();
            if g.generation != generation {
                return;
            }
            f(&mut g.snap);
            g.snap.clone()
        };
        let _ = app.emit(EVENT_MEMORY, snap);
    }

    /// Token for the runtime config (read from keychain; generated on first use).
    pub fn token(store: &dyn SecretStore) -> Result<String> {
        if let Some(t) = store.get(SLOT_AI_MEMORY_TOKEN)? {
            return Ok(t);
        }
        let t = generate_token()?;
        store.set(SLOT_AI_MEMORY_TOKEN, &t)?;
        Ok(t)
    }

    pub fn start(&self, app: &AppHandle, store: &dyn SecretStore) -> Result<MemorySnapshot> {
        let resource_dir = app.path().resource_dir().ok();
        let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf));
        let path_var = Some(crate::engines::search_path(
            std::env::var_os("PATH"),
            std::env::var_os("HOME").map(PathBuf::from),
        ));
        let bin = find_binary(
            std::env::var_os("TARRY_AI_MEMORY_BIN").map(PathBuf::from),
            resource_dir.as_deref(),
            exe_dir.as_deref(),
            path_var,
        );

        let generation = {
            let mut g = self.inner.lock().unwrap();
            if g.child.is_some() {
                return Ok(g.snap.clone());
            }
            g.generation += 1;
            g.generation
        };

        let Some(bin) = bin else {
            self.update(app, generation, |s| {
                s.status = MemoryStatus::Unavailable;
                s.port = None;
                s.mcp_url = None;
                s.binary = None;
                s.message = Some("ai-memory 실행 파일을 찾을 수 없어요".into());
            });
            return Ok(self.snapshot());
        };

        let token = Self::token(store)?;
        let port = free_port()?;
        let data_dir = app
            .path()
            .app_data_dir()
            .map_err(|e| TarryError::Other(e.to_string()))?
            .join("ai-memory");
        std::fs::create_dir_all(&data_dir).map_err(|e| TarryError::Other(e.to_string()))?;

        let spawn = Command::new(&bin)
            .args(build_args(port, &data_dir))
            .env("AI_MEMORY_AUTH_TOKEN", &token)
            .env("AI_MEMORY_DATA_DIR", &data_dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        let child = match spawn {
            Ok(c) => c,
            Err(e) => {
                self.update(app, generation, |s| {
                    s.status = MemoryStatus::Error;
                    s.binary = Some(bin.display().to_string());
                    s.message = Some(format!("실행하지 못했어요: {e}"));
                });
                return Ok(self.snapshot());
            }
        };
        {
            let mut g = self.inner.lock().unwrap();
            g.child = Some(child);
        }
        self.update(app, generation, |s| {
            s.status = MemoryStatus::Starting;
            s.port = Some(port);
            s.mcp_url = None;
            s.binary = Some(bin.display().to_string());
            s.message = None;
        });

        // Poll until the port accepts connections (max 15 s) or the process dies.
        let me = self.clone();
        let app2 = app.clone();
        std::thread::spawn(move || {
            let addr: SocketAddr = ([127, 0, 0, 1], port).into();
            let deadline = Instant::now() + Duration::from_secs(15);
            loop {
                let exited = {
                    let mut g = me.inner.lock().unwrap();
                    if g.generation != generation {
                        return;
                    }
                    match g.child.as_mut().map(|c| c.try_wait()) {
                        Some(Ok(Some(_))) | None => true,
                        _ => false,
                    }
                };
                if exited {
                    me.inner.lock().unwrap().child = None;
                    me.update(&app2, generation, |s| {
                        s.status = MemoryStatus::Error;
                        s.message = Some("ai-memory가 예기치 않게 종료됐어요".into());
                    });
                    return;
                }
                if TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok() {
                    me.update(&app2, generation, |s| {
                        s.status = MemoryStatus::Ready;
                        s.mcp_url = Some(format!("http://127.0.0.1:{port}/mcp"));
                    });
                    return;
                }
                if Instant::now() > deadline {
                    me.update(&app2, generation, |s| {
                        s.status = MemoryStatus::Error;
                        s.message = Some("ai-memory가 제때 시작되지 않았어요".into());
                    });
                    return;
                }
                std::thread::sleep(Duration::from_millis(250));
            }
        });
        Ok(self.snapshot())
    }

    pub fn stop(&self, app: &AppHandle) -> MemorySnapshot {
        let generation = {
            let mut g = self.inner.lock().unwrap();
            if let Some(mut c) = g.child.take() {
                let _ = c.kill();
                let _ = c.wait();
            }
            g.generation += 1;
            g.generation
        };
        self.update(app, generation, |s| {
            s.status = MemoryStatus::Off;
            s.port = None;
            s.mcp_url = None;
            s.message = None;
        });
        self.snapshot()
    }
}

impl Drop for Inner {
    fn drop(&mut self) {
        if let Some(mut c) = self.child.take() {
            let _ = c.kill();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keychain::MemoryStore;

    #[test]
    fn token_is_64_hex_chars_and_unique() {
        let a = generate_token().unwrap();
        let b = generate_token().unwrap();
        assert_eq!(a.len(), 64);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    #[test]
    fn token_is_persisted_in_store_and_reused() {
        let s = MemoryStore::default();
        let a = MemoryManager::token(&s).unwrap();
        assert_eq!(MemoryManager::token(&s).unwrap(), a);
    }

    #[test]
    fn args_bind_loopback_only() {
        let args = build_args(4242, Path::new("/tmp/d"));
        let i = args.iter().position(|a| a == "--bind").unwrap();
        assert_eq!(args[i + 1], "127.0.0.1:4242");
        assert!(!args.iter().any(|a| a == "--host" || a == "--port"));
        assert!(!args.iter().any(|a| a.contains("0.0.0.0")));
    }

    #[test]
    fn missing_binary_is_none() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            find_binary(None, Some(dir.path()), Some(dir.path()), Some(dir.path().as_os_str().to_owned())),
            None
        );
    }

    #[test]
    fn finds_binary_in_resource_dir_and_env_override() {
        let dir = tempfile::tempdir().unwrap();
        let bin_dir = dir.path().join("binaries");
        std::fs::create_dir_all(&bin_dir).unwrap();
        let p = bin_dir.join(exe_name(&format!("ai-memory-{}", target_triple_suffix())));
        std::fs::write(&p, "x").unwrap();
        assert_eq!(find_binary(None, Some(dir.path()), None, None), Some(p.clone()));

        let other = dir.path().join("custom");
        std::fs::write(&other, "x").unwrap();
        assert_eq!(find_binary(Some(other.clone()), None, None, None), Some(other));
        // env override pointing at nothing falls through to other lookups
        assert_eq!(find_binary(Some(dir.path().join("nope")), Some(dir.path()), None, None), Some(p));
    }

    #[test]
    fn free_port_is_usable() {
        let p = free_port().unwrap();
        assert!(p > 0);
        assert!(TcpListener::bind(("127.0.0.1", p)).is_ok());
    }

    #[test]
    fn snapshot_serializes_camel_case_without_token() {
        let m = MemoryManager::default();
        let v = serde_json::to_value(m.snapshot()).unwrap();
        assert_eq!(v["status"], "off");
        assert!(v.get("token").is_none());
        assert!(v.get("mcpUrl").is_some());
    }
}
