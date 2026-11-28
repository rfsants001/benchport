//! Benchport desktop shell.
//!
//! Thin Tauri layer over `benchport-core`: it owns a [`Supervisor`], exposes IPC
//! commands to the WebView and forwards process output as events. All process
//! ownership, PTY handling and lifecycle live in the core crate.

use benchport_core::process::SpawnSpec;
use benchport_core::{Id, OutputEvent, ProcState, Supervisor};
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::Arc;
use tauri::{Emitter, Manager};

/// Output chunk forwarded to the UI, tagged with its originating run.
#[derive(Clone, Serialize)]
struct OutputPayload {
    run_id: String,
    event: OutputEvent,
}

/// A runnable command discovered for a project folder.
#[derive(Clone, Serialize)]
pub struct CommandOption {
    label: String,
    command: String,
    args: Vec<String>,
}

struct AppState {
    supervisor: Arc<Supervisor>,
}

/// Maximum buffered output events per run (retention budget, D07 proposal).
const MAX_OUTPUT_EVENTS: usize = 20_000;

/// Inspect a folder and propose commands to run (P02/P04, vertical slice).
///
/// If a `package.json` with a `scripts` map is present, each script becomes an
/// `npm run <name>` option. A raw shell is always offered so any folder is
/// runnable. The discovered command stays visible before the first run (UX p.22)
/// and no script is executed during discovery (P02).
#[tauri::command]
fn detect_commands(path: String) -> Vec<CommandOption> {
    let mut options = Vec::new();

    let pkg_path = std::path::Path::new(&path).join("package.json");
    if let Ok(text) = std::fs::read_to_string(&pkg_path) {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) {
            if let Some(scripts) = json.get("scripts").and_then(|s| s.as_object()) {
                for name in scripts.keys() {
                    options.push(CommandOption {
                        label: format!("npm run {name}"),
                        command: "npm".into(),
                        args: vec!["run".into(), name.clone()],
                    });
                }
            }
        }
    }

    // Always offer an interactive shell so any folder can be driven.
    options.push(CommandOption {
        label: "Interactive shell".into(),
        command: default_shell(),
        args: Vec::new(),
    });
    options
}

fn default_shell() -> String {
    if cfg!(windows) {
        std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".into())
    } else {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into())
    }
}

#[tauri::command]
fn start_run(
    state: tauri::State<'_, AppState>,
    command: String,
    args: Vec<String>,
    cwd: String,
    env: Option<BTreeMap<String, String>>,
    rows: u16,
    cols: u16,
) -> Result<String, String> {
    let spec = SpawnSpec {
        command,
        args,
        cwd,
        env: env.unwrap_or_default(),
        rows,
        cols,
    };
    state
        .supervisor
        .start(spec)
        .map(|id| id.to_string())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn stop_run(state: tauri::State<'_, AppState>, run_id: String) -> Result<(), String> {
    state
        .supervisor
        .stop(&Id::from_string(run_id))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn restart_run(state: tauri::State<'_, AppState>, run_id: String) -> Result<(), String> {
    state
        .supervisor
        .restart(&Id::from_string(run_id))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn send_input(
    state: tauri::State<'_, AppState>,
    run_id: String,
    data: String,
) -> Result<(), String> {
    state
        .supervisor
        .write_input(&Id::from_string(run_id), data.as_bytes())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn resize_run(
    state: tauri::State<'_, AppState>,
    run_id: String,
    rows: u16,
    cols: u16,
) -> Result<(), String> {
    state
        .supervisor
        .resize(&Id::from_string(run_id), rows, cols)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn run_state(state: tauri::State<'_, AppState>, run_id: String) -> Option<ProcState> {
    state.supervisor.state(&Id::from_string(run_id))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let handle = app.handle().clone();
            // Output sink: forward every chunk to the UI, tagged with its run.
            let sink: benchport_core::OutputSink =
                Arc::new(move |run_id: Id, event: OutputEvent| {
                    let _ = handle.emit(
                        "benchport://output",
                        OutputPayload {
                            run_id: run_id.to_string(),
                            event,
                        },
                    );
                });
            let supervisor = Arc::new(Supervisor::new(sink, MAX_OUTPUT_EVENTS));
            app.manage(AppState { supervisor });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            detect_commands,
            start_run,
            stop_run,
            restart_run,
            send_input,
            resize_run,
            run_state,
        ])
        .run(tauri::generate_context!())
        .expect("error while running benchport");
}
