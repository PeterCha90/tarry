//! Runtime sidecar lifecycle (PRD 5.7 placement, ARCHITECTURE "Clients"): start / stop / restart
//! the `tarry-runtime` externalBin, pass config JSON on stdin, parse stdout NDJSON into events.

use crate::error::{Result, TarryError};
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

pub const EVENT_RUNTIME: &str = "tarry://runtime";
pub const SIDECAR_NAME: &str = "tarry-runtime";

/// `type` values of the runtime's stdout status lines (apps/runtime/src/status.ts). The legacy
/// `status` type (`{"type":"status","state":...}`) is still understood.
pub const STATUS_TYPES: [&str; 8] = ["status", "booting", "ready", "state", "session", "error", "revoked", "stopped"];

/// One stdout line, classified.
#[derive(Debug, Clone, PartialEq)]
pub enum Line {
    /// One of [`STATUS_TYPES`].
    Status(Value),
    /// Any other JSON object with a string `type` (e.g. `job`, `error`).
    Event(Value),
    /// Not JSON, or JSON without a `type`: treated as a log line.
    Log(String),
}

pub fn parse_line(line: &str) -> Option<Line> {
    let t = line.trim();
    if t.is_empty() {
        return None;
    }
    match serde_json::from_str::<Value>(t) {
        Ok(v @ Value::Object(_)) => match v.get("type").and_then(Value::as_str) {
            Some(t) if STATUS_TYPES.contains(&t) => Some(Line::Status(v)),
            Some(_) => Some(Line::Event(v)),
            None => Some(Line::Log(t.to_string())),
        },
        _ => Some(Line::Log(t.to_string())),
    }
}

/// Payload of the `tarry://runtime` Tauri event.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RuntimeEvent {
    /// Runtime-reported status (`state`: starting|ready|busy|error|stopped ... plus extras).
    Status { status: Value },
    Event { event: Value },
    Log { stream: String, line: String },
    /// Process ended.
    Exit { code: Option<i32>, expected: bool },
}

/// Coarse state kept in Rust (also drives the tray label).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RuntimeState {
    Stopped,
    Starting,
    Ready,
    Error,
}

pub fn state_from_status(status: &Value) -> RuntimeState {
    match status.get("type").and_then(Value::as_str) {
        Some("booting") => return RuntimeState::Starting,
        Some("ready") | Some("state") => return RuntimeState::Ready,
        Some("stopped") | Some("revoked") => return RuntimeState::Stopped,
        Some("error") => {
            return if status.get("fatal").and_then(Value::as_bool).unwrap_or(false) {
                RuntimeState::Error
            } else {
                RuntimeState::Ready
            }
        }
        _ => {}
    }
    match status.get("state").and_then(Value::as_str) {
        Some("ready") | Some("busy") | Some("idle") => RuntimeState::Ready,
        Some("starting") => RuntimeState::Starting,
        Some("stopped") => RuntimeState::Stopped,
        Some("error") => RuntimeState::Error,
        _ => RuntimeState::Starting,
    }
}

/// Korean label for the tray.
pub fn tray_label(state: RuntimeState) -> &'static str {
    match state {
        RuntimeState::Ready => "Core: 온라인",
        RuntimeState::Starting => "Core: 시작하는 중",
        RuntimeState::Error => "Core: 오류",
        RuntimeState::Stopped => "Core: 오프라인",
    }
}

#[derive(Default)]
struct Inner {
    child: Option<CommandChild>,
    state: Option<RuntimeState>,
    generation: u64,
    last_status: Option<Value>,
    /// The `ready` line (port, mcpPort, controlToken): the webview needs it after a reload.
    ready: Option<Value>,
    /// The `revoked` line: this device was released.
    revoked: Option<Value>,
    last_config: Option<Value>,
}

#[derive(Default)]
pub struct RuntimeManager {
    inner: Mutex<Inner>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeSnapshot {
    pub state: RuntimeState,
    pub running: bool,
    pub last_status: Option<Value>,
    pub ready: Option<Value>,
    pub revoked: Option<Value>,
}

impl RuntimeManager {
    pub fn snapshot(&self) -> RuntimeSnapshot {
        let g = self.inner.lock().unwrap();
        RuntimeSnapshot {
            state: g.state.unwrap_or(RuntimeState::Stopped),
            running: g.child.is_some(),
            last_status: g.last_status.clone(),
            ready: g.ready.clone(),
            revoked: g.revoked.clone(),
        }
    }

    fn set_state(&self, app: &AppHandle, generation: u64, state: RuntimeState, status: Option<Value>) {
        {
            let mut g = self.inner.lock().unwrap();
            if g.generation != generation {
                return;
            }
            g.state = Some(state);
            if status.is_some() {
                g.last_status = status;
            }
        }
        crate::tray::set_core_label(app, tray_label(state));
    }

    /// Starts the sidecar and writes `config` (one JSON line) to its stdin.
    pub fn start(&self, app: &AppHandle, config: Value) -> Result<()> {
        let generation = {
            let mut g = self.inner.lock().unwrap();
            if g.child.is_some() {
                return Err(TarryError::Sidecar("runtime is already running".into()));
            }
            g.generation += 1;
            g.state = Some(RuntimeState::Starting);
            g.ready = None;
            g.revoked = None;
            g.last_config = Some(config.clone());
            g.generation
        };
        crate::tray::set_core_label(app, tray_label(RuntimeState::Starting));

        let spawned = app
            .shell()
            .sidecar(SIDECAR_NAME)
            // GUI launches (Dock, Finder, login items) get a bare PATH; give the runtime the same
            // search dirs engine detection uses, or it cannot find `claude` / `codex` in ~/.local/bin etc.
            .map(|cmd| {
                cmd.env(
                    "PATH",
                    crate::engines::search_path(std::env::var_os("PATH"), std::env::var_os("HOME").map(std::path::PathBuf::from)),
                )
            })
            .and_then(|cmd| cmd.spawn());
        let (mut rx, mut child) = match spawned {
            Ok(v) => v,
            Err(e) => {
                self.set_state(app, generation, RuntimeState::Error, None);
                return Err(TarryError::Sidecar(e.to_string()));
            }
        };
        let mut line = serde_json::to_string(&config).map_err(|e| TarryError::Sidecar(e.to_string()))?;
        line.push('\n');
        if let Err(e) = child.write(line.as_bytes()) {
            let _ = child.kill();
            self.set_state(app, generation, RuntimeState::Error, None);
            return Err(TarryError::Sidecar(format!("could not write config: {e}")));
        }
        self.inner.lock().unwrap().child = Some(child);

        let app2 = app.clone();
        tauri::async_runtime::spawn(async move {
            let mut stdout_buf = String::new();
            while let Some(ev) = rx.recv().await {
                let mgr = app2.state::<RuntimeManager>();
                match ev {
                    CommandEvent::Stdout(bytes) => {
                        // Chunks may split lines: re-assemble on '\n'.
                        stdout_buf.push_str(&String::from_utf8_lossy(&bytes));
                        while let Some(pos) = stdout_buf.find('\n') {
                            let l: String = stdout_buf.drain(..=pos).collect();
                            mgr.handle_line(&app2, generation, &l);
                        }
                    }
                    CommandEvent::Stderr(bytes) => {
                        for l in String::from_utf8_lossy(&bytes).lines() {
                            let _ = app2.emit(
                                EVENT_RUNTIME,
                                RuntimeEvent::Log { stream: "stderr".into(), line: l.to_string() },
                            );
                        }
                    }
                    CommandEvent::Error(msg) => {
                        let _ = app2.emit(
                            EVENT_RUNTIME,
                            RuntimeEvent::Log { stream: "stderr".into(), line: msg },
                        );
                    }
                    CommandEvent::Terminated(p) => {
                        let expected = {
                            let mut g = mgr.inner.lock().unwrap();
                            if g.generation != generation {
                                break;
                            }
                            let expected = g.child.is_none();
                            g.child = None;
                            expected
                        };
                        let state = if expected || p.code == Some(0) || p.code == Some(3) {
                            RuntimeState::Stopped
                        } else {
                            RuntimeState::Error
                        };
                        mgr.set_state(&app2, generation, state, None);
                        let _ = app2.emit(
                            EVENT_RUNTIME,
                            RuntimeEvent::Exit { code: p.code, expected },
                        );
                        break;
                    }
                    _ => {}
                }
            }
        });
        Ok(())
    }

    fn handle_line(&self, app: &AppHandle, generation: u64, raw: &str) {
        let Some(parsed) = parse_line(raw) else { return };
        let ev = match parsed {
            Line::Status(v) => {
                let ty = v.get("type").and_then(Value::as_str).unwrap_or("");
                {
                    let mut g = self.inner.lock().unwrap();
                    if g.generation == generation {
                        if ty == "ready" {
                            g.ready = Some(v.clone());
                        } else if ty == "revoked" {
                            g.revoked = Some(v.clone());
                        }
                    }
                }
                // `session` lines carry tokens: forward them to the webview but never keep them.
                let keep = if ty == "session" { None } else { Some(v.clone()) };
                self.set_state(app, generation, state_from_status(&v), keep);
                RuntimeEvent::Status { status: v }
            }
            Line::Event(v) => RuntimeEvent::Event { event: v },
            Line::Log(l) => RuntimeEvent::Log { stream: "stdout".into(), line: l },
        };
        let _ = app.emit(EVENT_RUNTIME, ev);
    }

    /// Asks the runtime to shut down (stdin command), then kills it.
    pub fn stop(&self, app: &AppHandle) -> Result<()> {
        let child = {
            let mut g = self.inner.lock().unwrap();
            g.child.take()
        };
        if let Some(mut c) = child {
            let _ = c.write(format!("{}\n", json!({"type":"command","command":"shutdown"})).as_bytes());
            c.kill().map_err(|e| TarryError::Sidecar(e.to_string()))?;
        }
        let generation = self.inner.lock().unwrap().generation;
        self.set_state(app, generation, RuntimeState::Stopped, None);
        Ok(())
    }

    pub fn restart(&self, app: &AppHandle, config: Option<Value>) -> Result<()> {
        let prev = self.inner.lock().unwrap().last_config.clone();
        self.stop(app)?;
        let cfg = config
            .or(prev)
            .ok_or_else(|| TarryError::Sidecar("no config to restart with".into()))?;
        self.start(app, cfg)
    }

    /// Forwards a command line (e.g. `{"type":"command","command":"setEngine",...}`).
    pub fn send(&self, value: &Value) -> Result<()> {
        let mut g = self.inner.lock().unwrap();
        let child = g
            .child
            .as_mut()
            .ok_or_else(|| TarryError::Sidecar("runtime is not running".into()))?;
        let mut l = serde_json::to_string(value).map_err(|e| TarryError::Sidecar(e.to_string()))?;
        l.push('\n');
        child.write(l.as_bytes()).map_err(|e| TarryError::Sidecar(e.to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_status_event_and_log_lines() {
        match parse_line(r#"{"type":"status","state":"ready","port":4317}"#) {
            Some(Line::Status(v)) => assert_eq!(v["port"], 4317),
            other => panic!("{other:?}"),
        }
        assert!(matches!(parse_line(r#"{"type":"job","id":"1"}"#), Some(Line::Event(_))));
        assert!(matches!(parse_line("hello world"), Some(Line::Log(_))));
        assert!(matches!(parse_line(r#"{"no":"type"}"#), Some(Line::Log(_))));
        assert!(matches!(parse_line("[1,2]"), Some(Line::Log(_))));
        assert_eq!(parse_line("   \r\n"), None);
    }

    #[test]
    fn tolerates_crlf_and_whitespace() {
        assert!(matches!(
            parse_line("  {\"type\":\"status\",\"state\":\"starting\"}\r\n"),
            Some(Line::Status(_))
        ));
    }

    #[test]
    fn runtime_status_lines_are_status() {
        for l in [
            r#"{"type":"booting"}"#,
            r#"{"type":"ready","port":1,"mcpPort":2,"controlToken":"t","pid":3,"version":"0"}"#,
            r#"{"type":"state","state":{"coreOnline":true}}"#,
            r#"{"type":"session","accessToken":"a","refreshToken":"r","expiresAt":null}"#,
            r#"{"type":"error","code":"x","message":"m","fatal":false}"#,
            r#"{"type":"revoked","reason":"revoked_at","deviceId":"d"}"#,
            r#"{"type":"stopped"}"#,
        ] {
            assert!(matches!(parse_line(l), Some(Line::Status(_))), "{l}");
        }
    }

    #[test]
    fn maps_runtime_status_types_to_states() {
        let st = |v: Value| state_from_status(&v);
        assert_eq!(st(json!({"type":"booting"})), RuntimeState::Starting);
        assert_eq!(st(json!({"type":"ready"})), RuntimeState::Ready);
        assert_eq!(st(json!({"type":"state"})), RuntimeState::Ready);
        assert_eq!(st(json!({"type":"revoked"})), RuntimeState::Stopped);
        assert_eq!(st(json!({"type":"stopped"})), RuntimeState::Stopped);
        assert_eq!(st(json!({"type":"error","fatal":true})), RuntimeState::Error);
        assert_eq!(st(json!({"type":"error","fatal":false})), RuntimeState::Ready);
    }

    #[test]
    fn maps_status_states() {
        let s = |st: &str| state_from_status(&json!({"type":"status","state":st}));
        assert_eq!(s("ready"), RuntimeState::Ready);
        assert_eq!(s("busy"), RuntimeState::Ready);
        assert_eq!(s("starting"), RuntimeState::Starting);
        assert_eq!(s("stopped"), RuntimeState::Stopped);
        assert_eq!(s("error"), RuntimeState::Error);
        assert_eq!(s("???"), RuntimeState::Starting);
    }

    #[test]
    fn runtime_event_serializes_with_camel_case_kind() {
        let v = serde_json::to_value(RuntimeEvent::Exit { code: Some(1), expected: false }).unwrap();
        assert_eq!(v["kind"], "exit");
        assert_eq!(v["code"], 1);
        let v = serde_json::to_value(RuntimeEvent::Status { status: json!({"state":"ready"}) }).unwrap();
        assert_eq!(v["kind"], "status");
        assert_eq!(v["status"]["state"], "ready");
    }

    #[test]
    fn tray_labels_are_korean() {
        assert_eq!(tray_label(RuntimeState::Ready), "Core: 온라인");
        assert_eq!(tray_label(RuntimeState::Stopped), "Core: 오프라인");
    }
}
