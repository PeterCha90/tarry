//! AI engine detection (CHAT-3): `claude`, `codex`, `ollama` binaries + Ollama HTTP ping.
//! GUI apps on macOS start with a minimal PATH, so common install dirs are appended.

use serde::Serialize;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

pub const OLLAMA_ADDR: &str = "127.0.0.1:11434";

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct EngineInfo {
    /// `claude-code` | `codex` | `ollama` (matches `@tarry/shared` Engine)
    pub id: String,
    pub installed: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    /// Ollama only: HTTP server answered on 127.0.0.1:11434
    pub reachable: Option<bool>,
}

fn binary_for(id: &str) -> &'static str {
    match id {
        "claude-code" => "claude",
        "codex" => "codex",
        _ => "ollama",
    }
}

/// PATH plus the usual places GUI apps do not inherit.
pub fn search_path(base: Option<OsString>, home: Option<PathBuf>) -> OsString {
    let mut dirs: Vec<PathBuf> = base
        .as_ref()
        .map(|p| std::env::split_paths(p).collect())
        .unwrap_or_default();
    let mut extra: Vec<PathBuf> = vec![
        "/opt/homebrew/bin".into(),
        "/usr/local/bin".into(),
        "/usr/bin".into(),
    ];
    if let Some(h) = home {
        for rel in [
            ".local/bin",
            ".claude/local",
            ".npm-global/bin",
            ".bun/bin",
            ".cargo/bin",
            "AppData/Roaming/npm",
        ] {
            extra.push(h.join(rel));
        }
    }
    for d in extra {
        if !dirs.contains(&d) {
            dirs.push(d);
        }
    }
    std::env::join_paths(dirs).unwrap_or_default()
}

/// Keeps a console program from opening its own black window on Windows (the app has no console to share).
/// Every child process the app starts goes through this. Does nothing elsewhere.
pub fn no_console_window(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Runs `<bin> --version` with a timeout; first non-empty line of stdout.
pub fn read_version(bin: &std::path::Path, timeout: Duration) -> Option<String> {
    let bin = bin.to_owned();
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let out = no_console_window(&mut Command::new(bin))
            .arg("--version")
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output();
        let _ = tx.send(out);
    });
    let out = rx.recv_timeout(timeout).ok()?.ok()?;
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map(str::to_string)
}

/// Minimal HTTP GET /api/version against Ollama. Returns the version string when reachable.
pub fn ollama_ping(addr: SocketAddr, timeout: Duration) -> Option<String> {
    let mut s = TcpStream::connect_timeout(&addr, timeout).ok()?;
    s.set_read_timeout(Some(timeout)).ok()?;
    s.set_write_timeout(Some(timeout)).ok()?;
    s.write_all(b"GET /api/version HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        .ok()?;
    let mut buf = String::new();
    s.read_to_string(&mut buf).ok()?;
    if !buf.starts_with("HTTP/1.1 200") && !buf.starts_with("HTTP/1.0 200") {
        return None;
    }
    let body = buf.split("\r\n\r\n").nth(1).unwrap_or("");
    let v: serde_json::Value = serde_json::from_str(body.trim()).ok()?;
    v.get("version").and_then(|x| x.as_str()).map(str::to_string)
}

pub fn detect_in(path: &OsString, ollama: SocketAddr) -> Vec<EngineInfo> {
    ["claude-code", "codex", "ollama"]
        .iter()
        .map(|id| {
            let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/"));
            let found = which::which_in(binary_for(id), Some(path), cwd).ok();
            let mut info = EngineInfo {
                id: (*id).to_string(),
                installed: found.is_some(),
                path: found.as_ref().map(|p| p.display().to_string()),
                version: found
                    .as_ref()
                    .and_then(|p| read_version(p, Duration::from_millis(1500))),
                reachable: None,
            };
            if *id == "ollama" {
                let ping = ollama_ping(ollama, Duration::from_millis(500));
                info.reachable = Some(ping.is_some());
                // The server can run without the CLI on PATH (e.g. the desktop app).
                if ping.is_some() {
                    info.installed = true;
                    if info.version.is_none() {
                        info.version = ping;
                    }
                }
            }
            info
        })
        .collect()
}

pub fn detect() -> Vec<EngineInfo> {
    let path = search_path(std::env::var_os("PATH"), std::env::var_os("HOME").map(PathBuf::from));
    detect_in(&path, OLLAMA_ADDR.parse().expect("static addr"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[cfg(unix)]
    fn fake_bin(dir: &std::path::Path, name: &str, out: &str) {
        use std::os::unix::fs::PermissionsExt;
        let p = dir.join(name);
        std::fs::write(&p, format!("#!/bin/sh\necho '{out}'\n")).unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn closed_addr() -> SocketAddr {
        // bind then drop to get a port nobody listens on
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let a = l.local_addr().unwrap();
        drop(l);
        a
    }

    #[test]
    fn search_path_appends_gui_friendly_dirs_without_duplicates() {
        let p = search_path(Some("/usr/bin:/bin".into()), Some("/home/x".into()));
        let dirs: Vec<_> = std::env::split_paths(&p).collect();
        assert!(dirs.contains(&PathBuf::from("/opt/homebrew/bin")));
        assert!(dirs.contains(&PathBuf::from("/home/x/.local/bin")));
        assert_eq!(dirs.iter().filter(|d| **d == PathBuf::from("/usr/bin")).count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn detects_installed_binaries_and_versions() {
        let dir = tempfile::tempdir().unwrap();
        fake_bin(dir.path(), "claude", "1.2.3 (Claude Code)");
        fake_bin(dir.path(), "codex", "codex-cli 0.9.0");
        let path: OsString = dir.path().as_os_str().to_owned();
        let res = detect_in(&path, closed_addr());
        let by_id = |id: &str| res.iter().find(|e| e.id == id).unwrap().clone();
        assert!(by_id("claude-code").installed);
        assert_eq!(by_id("claude-code").version.as_deref(), Some("1.2.3 (Claude Code)"));
        assert!(by_id("codex").installed);
        let ollama = by_id("ollama");
        assert!(!ollama.installed);
        assert_eq!(ollama.reachable, Some(false));
    }

    #[test]
    fn missing_binaries_report_not_installed() {
        let dir = tempfile::tempdir().unwrap();
        let path: OsString = dir.path().as_os_str().to_owned();
        let res = detect_in(&path, closed_addr());
        assert_eq!(res.len(), 3);
        assert!(res.iter().all(|e| !e.installed && e.path.is_none()));
    }

    #[test]
    fn ollama_ping_parses_version_from_http_response() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap();
        std::thread::spawn(move || {
            if let Ok((mut s, _)) = l.accept() {
                let mut b = [0u8; 512];
                let _ = s.read(&mut b);
                let body = r#"{"version":"0.5.1"}"#;
                let _ = write!(
                    s,
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
            }
        });
        assert_eq!(ollama_ping(addr, Duration::from_secs(2)).as_deref(), Some("0.5.1"));
    }

    #[test]
    fn ollama_ping_none_when_closed() {
        assert_eq!(ollama_ping(closed_addr(), Duration::from_millis(300)), None);
    }
}
