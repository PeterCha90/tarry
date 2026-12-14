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
use std::collections::VecDeque;
use std::io::{BufRead, BufReader};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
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

/// ai-memory writes `pid=N` here while it holds its single-instance serve lock.
pub const HOLDER_FILE: &str = ".serve.lock.holder";

/// Lines of ai-memory's stderr kept in memory so a crash can say why.
const STDERR_TAIL: usize = 20;

pub fn parse_holder_pid(text: &str) -> Option<u32> {
    let pid: u32 = text.trim().strip_prefix("pid=")?.trim().parse().ok()?;
    (pid > 0).then_some(pid)
}

/// True when `cmdline` is an ai-memory server on exactly `data_dir`. Guards against killing an
/// unrelated process that reused the pid, or a server on another data dir.
pub fn is_our_server(cmdline: &str, data_dir: &Path) -> bool {
    if !cmdline.contains("ai-memory") {
        return false;
    }
    let needle = format!("--data-dir {}", data_dir.display());
    cmdline
        .match_indices(&needle)
        .any(|(i, m)| matches!(cmdline[i + m.len()..].chars().next(), None | Some(' ')))
}

fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c == '\x1b' && it.peek() == Some(&'[') {
            it.next();
            for d in it.by_ref() {
                if d.is_ascii_alphabetic() {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// The most useful line of a stderr tail: the last `Error:` line, else the last non-empty one.
pub fn last_error_line(log: &str) -> Option<String> {
    let clean = strip_ansi(log);
    let lines: Vec<&str> = clean.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let pick = lines
        .iter()
        .rev()
        .find_map(|l| l.strip_prefix("Error:").map(str::trim))
        .or_else(|| lines.last().copied())?;
    Some(pick.chars().take(300).collect())
}

#[cfg(unix)]
fn command_line(pid: u32) -> Option<String> {
    let out = Command::new("ps").args(["-ww", "-p", &pid.to_string(), "-o", "command="]).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!s.is_empty()).then_some(s)
}

#[cfg(unix)]
fn send_signal(pid: u32, sig: &str) {
    let _ = Command::new("kill")
        .args([sig, &pid.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

/// A server from an earlier app run can outlive it (force quit, crash, update). It keeps the
/// data-dir lock, so every new server exits at once. Stop it (SIGTERM, then SIGKILL after 5 s).
/// Returns true when a stale server was found and stopped.
pub fn reclaim_stale_server(data_dir: &Path) -> bool {
    let Ok(text) = std::fs::read_to_string(data_dir.join(HOLDER_FILE)) else {
        return false;
    };
    match parse_holder_pid(&text) {
        Some(pid) if pid != std::process::id() => reclaim_pid(pid, data_dir),
        _ => false,
    }
}

#[cfg(unix)]
fn reclaim_pid(pid: u32, data_dir: &Path) -> bool {
    // Zombies and recycled pids no longer match, which also counts as gone.
    let alive = || command_line(pid).is_some_and(|c| is_our_server(&c, data_dir));
    if !alive() {
        return false;
    }
    send_signal(pid, "-TERM");
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if !alive() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    send_signal(pid, "-KILL");
    std::thread::sleep(Duration::from_millis(200));
    true
}

#[cfg(not(unix))]
fn reclaim_pid(_pid: u32, _data_dir: &Path) -> bool {
    false
}

/// Graceful stop: SIGTERM lets ai-memory drain and close its index; SIGKILL after 3 s.
fn terminate(mut child: Child) {
    #[cfg(unix)]
    {
        send_signal(child.id(), "-TERM");
        let deadline = Instant::now() + Duration::from_secs(3);
        while Instant::now() < deadline {
            if matches!(child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    let _ = child.kill();
    let _ = child.wait();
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
        reclaim_stale_server(&data_dir);

        let spawn = crate::engines::no_console_window(&mut Command::new(&bin))
            .args(build_args(port, &data_dir))
            .env("AI_MEMORY_AUTH_TOKEN", &token)
            .env("AI_MEMORY_DATA_DIR", &data_dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn();
        let mut child = match spawn {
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
        // Drain stderr (ai-memory logs everything there) and keep the tail for error messages.
        let tail = Arc::new(Mutex::new(VecDeque::<String>::new()));
        let (eof_tx, eof_rx) = mpsc::channel::<()>();
        if let Some(err) = child.stderr.take() {
            let tail = tail.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(err).lines().map_while(std::result::Result::ok) {
                    let mut t = tail.lock().unwrap();
                    if t.len() == STDERR_TAIL {
                        t.pop_front();
                    }
                    t.push_back(line);
                }
                let _ = eof_tx.send(());
            });
        }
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
                    let _ = eof_rx.recv_timeout(Duration::from_millis(500));
                    let why = last_error_line(&tail.lock().unwrap().iter().cloned().collect::<Vec<_>>().join("\n"));
                    me.update(&app2, generation, |s| {
                        s.status = MemoryStatus::Error;
                        s.message = Some(match why {
                            Some(w) => format!("ai-memory가 예기치 않게 종료됐어요: {w}"),
                            None => "ai-memory가 예기치 않게 종료됐어요".into(),
                        });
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
        let (child, generation) = {
            let mut g = self.inner.lock().unwrap();
            let child = g.child.take();
            g.generation += 1;
            (child, g.generation)
        };
        if let Some(c) = child {
            terminate(c);
        }
        self.update(app, generation, |s| {
            s.status = MemoryStatus::Off;
            s.port = None;
            s.mcp_url = None;
            s.message = None;
        });
        self.snapshot()
    }

    /// App is exiting: stop the server without emitting events. `Drop` does not run when
    /// Tauri exits the process, so this is wired to `RunEvent::Exit` in `lib.rs`.
    pub fn shutdown(&self) {
        let child = {
            let mut g = self.inner.lock().unwrap();
            g.generation += 1;
            g.child.take()
        };
        if let Some(c) = child {
            terminate(c);
        }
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
    fn holder_pid_is_parsed() {
        assert_eq!(parse_holder_pid("pid=11108\n"), Some(11108));
        assert_eq!(parse_holder_pid("  pid=42"), Some(42));
        assert_eq!(parse_holder_pid("pid=0"), None);
        assert_eq!(parse_holder_pid("pid=abc"), None);
        assert_eq!(parse_holder_pid(""), None);
    }

    #[test]
    fn only_our_server_on_our_data_dir_matches() {
        let d = Path::new("/Users/x/Library/Application Support/app.tarry.desktop/ai-memory");
        let ours = "/Applications/Tarry.app/Contents/MacOS/ai-memory serve --transport http --bind 127.0.0.1:49765 --data-dir /Users/x/Library/Application Support/app.tarry.desktop/ai-memory";
        assert!(is_our_server(ours, d));
        // Same binary, different data dir (including a longer dir that shares the prefix).
        assert!(!is_our_server(ours, Path::new("/other")));
        assert!(!is_our_server(&format!("{ours}2"), d));
        // A recycled pid now running something else.
        assert!(!is_our_server("/usr/bin/vim notes.txt", d));
        assert!(!is_our_server("", d));
    }

    #[test]
    fn last_error_line_strips_ansi_and_picks_the_error() {
        let log = "\x1b[2m2026\x1b[0m \x1b[32m INFO\x1b[0m ai-memory starting\nError: another ai-memory serve process appears to be using /d (pid=1)\n";
        assert_eq!(
            last_error_line(log).as_deref(),
            Some("another ai-memory serve process appears to be using /d (pid=1)")
        );
        assert_eq!(last_error_line("just info\n").as_deref(), Some("just info"));
        assert_eq!(last_error_line("\n  \n"), None);
    }

    /// A stale server left behind by an earlier app run is stopped before a new one starts.
    #[cfg(unix)]
    #[test]
    fn reclaim_stops_a_stale_holder_and_ignores_strangers() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("ai-memory");
        std::fs::create_dir_all(&data).unwrap();
        // Stand-in for a stale server: its command line names ai-memory and our data dir.
        let mut stale = Command::new("perl")
            .args(["-e", "sleep 30", "ai-memory", "--data-dir"])
            .arg(&data)
            .spawn()
            .unwrap();
        std::thread::sleep(Duration::from_millis(200));
        std::fs::write(data.join(HOLDER_FILE), format!("pid={}\n", stale.id())).unwrap();

        let mut stranger = Command::new("sleep").arg("30").spawn().unwrap();
        let other = dir.path().join("other");
        std::fs::create_dir_all(&other).unwrap();
        std::fs::write(other.join(HOLDER_FILE), format!("pid={}\n", stranger.id())).unwrap();

        assert!(reclaim_stale_server(&data));
        let gone = (0..40).any(|_| {
            std::thread::sleep(Duration::from_millis(50));
            matches!(stale.try_wait(), Ok(Some(_)))
        });
        assert!(gone, "stale server should have been stopped");

        assert!(!reclaim_stale_server(&other));
        assert!(matches!(stranger.try_wait(), Ok(None)), "unrelated process must survive");
        let _ = stranger.kill();
        let _ = stranger.wait();

        // No holder file at all: nothing to do.
        assert!(!reclaim_stale_server(&dir.path().join("empty")));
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
