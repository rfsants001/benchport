//! Benchport desktop shell.
//!
//! Thin Tauri layer over `benchport-core`: it owns a [`Supervisor`], exposes IPC
//! commands to the WebView and forwards process output as events. All process
//! ownership, PTY handling and lifecycle live in the core crate.

use benchport_core::process::SpawnSpec;
use benchport_core::{
    Group, Id, OriginKind, OutputEvent, ProcState, Project, RunProfile, Sample, Store, Supervisor,
};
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
    store: Arc<Store>,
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

/// Sample CPU/memory for a run's process tree (P06/P12/T07).
#[tauri::command]
fn sample_run(state: tauri::State<'_, AppState>, run_id: String) -> Option<Sample> {
    state.supervisor.sample(&Id::from_string(run_id))
}

/// List registered projects (P01/P20 — the catalog persists across restarts).
#[tauri::command]
fn list_projects(state: tauri::State<'_, AppState>) -> Result<Vec<Project>, String> {
    state.store.list_projects().map_err(|e| e.to_string())
}

/// Register a project folder and persist it (P01).
#[tauri::command]
fn add_project(
    state: tauri::State<'_, AppState>,
    path: String,
    name: String,
) -> Result<Project, String> {
    let project = Project::new(OriginKind::Folder, path, name);
    state
        .store
        .upsert_project(&project)
        .map_err(|e| e.to_string())?;
    Ok(project)
}

/// Remove a project from the catalog; its files are untouched (A01).
#[tauri::command]
fn remove_project(state: tauri::State<'_, AppState>, id: String) -> Result<(), String> {
    state
        .store
        .delete_project(&Id::from_string(id))
        .map_err(|e| e.to_string())
}

/// Repair a moved folder, preserving identity (`Locate folder`, P01/A01).
#[tauri::command]
fn locate_project(
    state: tauri::State<'_, AppState>,
    id: String,
    new_ref: String,
) -> Result<(), String> {
    state
        .store
        .repair_path(&Id::from_string(id), &new_ref)
        .map_err(|e| e.to_string())
}

/// List a project's saved run profiles (P04).
#[tauri::command]
fn list_profiles(
    state: tauri::State<'_, AppState>,
    project_id: String,
) -> Result<Vec<RunProfile>, String> {
    state
        .store
        .list_profiles(&Id::from_string(project_id))
        .map_err(|e| e.to_string())
}

/// Save a run profile so a project remembers a named command (P04).
#[tauri::command]
fn save_profile(
    state: tauri::State<'_, AppState>,
    project_id: String,
    name: String,
    dir: String,
    command: String,
    args: Vec<String>,
) -> Result<RunProfile, String> {
    let profile = RunProfile::new(Id::from_string(project_id), name, dir, command, args);
    state
        .store
        .upsert_profile(&profile)
        .map_err(|e| e.to_string())?;
    Ok(profile)
}

#[tauri::command]
fn delete_profile(state: tauri::State<'_, AppState>, id: String) -> Result<(), String> {
    state
        .store
        .delete_profile(&Id::from_string(id))
        .map_err(|e| e.to_string())
}

/// List all groups (P03).
#[tauri::command]
fn list_groups(state: tauri::State<'_, AppState>) -> Result<Vec<Group>, String> {
    state.store.list_groups().map_err(|e| e.to_string())
}

#[tauri::command]
fn create_group(
    state: tauri::State<'_, AppState>,
    name: String,
    color: Option<String>,
) -> Result<Group, String> {
    let group = Group::new(name, color);
    state
        .store
        .upsert_group(&group)
        .map_err(|e| e.to_string())?;
    Ok(group)
}

/// Delete a group; its projects and their state are preserved (A03).
#[tauri::command]
fn delete_group(state: tauri::State<'_, AppState>, id: String) -> Result<(), String> {
    state
        .store
        .delete_group(&Id::from_string(id))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn assign_project_to_group(
    state: tauri::State<'_, AppState>,
    project_id: String,
    group_id: String,
) -> Result<(), String> {
    state
        .store
        .assign_to_group(&Id::from_string(project_id), &Id::from_string(group_id))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn remove_project_from_group(
    state: tauri::State<'_, AppState>,
    project_id: String,
    group_id: String,
) -> Result<(), String> {
    state
        .store
        .remove_from_group(&Id::from_string(project_id), &Id::from_string(group_id))
        .map_err(|e| e.to_string())
}

/// The group ids a project belongs to (P03).
#[tauri::command]
fn project_groups(
    state: tauri::State<'_, AppState>,
    project_id: String,
) -> Result<Vec<String>, String> {
    state
        .store
        .groups_of_project(&Id::from_string(project_id))
        .map(|ids| ids.into_iter().map(|i| i.to_string()).collect())
        .map_err(|e| e.to_string())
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

            // Open the local catalog store under the app data directory.
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("resolve app data directory");
            std::fs::create_dir_all(&data_dir).ok();
            let db_path = data_dir.join("benchport.db");
            let store = Arc::new(
                Store::open(&db_path.to_string_lossy()).expect("open benchport catalog database"),
            );

            app.manage(AppState { supervisor, store });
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
            sample_run,
            list_projects,
            add_project,
            remove_project,
            locate_project,
            list_profiles,
            save_profile,
            delete_profile,
            list_groups,
            create_group,
            delete_group,
            assign_project_to_group,
            remove_project_from_group,
            project_groups,
        ])
        .run(tauri::generate_context!())
        .expect("error while running benchport");
}
