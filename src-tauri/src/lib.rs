//! Benchport desktop shell.
//!
//! Thin Tauri layer over `benchport-core`: it owns a [`Supervisor`], exposes IPC
//! commands to the WebView and forwards process output as events. All process
//! ownership, PTY handling and lifecycle live in the core crate.

mod instance;
mod live;
mod preview;
mod vpn;
mod work_sessions;

use benchport_core::preparation::{self, StepDecision};
use benchport_core::process::SpawnSpec;
use benchport_core::recipe::Recipe;
use benchport_core::sessions::SavedSession;
use benchport_core::{
    Attempt, Group, History, Id, OriginKind, OutputEvent, ProcState, Project, Readiness,
    RunProfile, Sample, Store, Supervisor,
};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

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
    _catalog_lock: std::fs::File,
    capture_context: AtomicBool,
    supervisor: Arc<Supervisor>,
    store: Arc<Store>,
    history: Arc<History>,
    previews: preview::Previews,
    live: live::Registry,
    tracked: Arc<Mutex<HashMap<Id, TrackedRun>>>,
    preparing: Arc<Mutex<HashMap<Id, Arc<AtomicBool>>>>,
    confirming_quit: AtomicBool,
    tray_available: bool,
    portuguese: AtomicBool,
}

#[derive(Clone, Deserialize)]
struct RunContext {
    session_name: Option<String>,
    project_id: String,
    project: String,
    profile: String,
    profile_id: Option<Id>,
}

struct TrackedRun {
    closed: bool,
    context: RunContext,
    command: String,
    directory: String,
    secrets: Vec<String>,
    attempt: Option<Id>,
    observed_exit: Option<Instant>,
    readiness: Option<Readiness>,
    readiness_cursor: u64,
    readiness_tail: String,
    marker_seen: bool,
}

impl TrackedRun {
    fn new_attempt(&self) -> Attempt {
        let mut attempt = Attempt::new(
            self.context.project_id.clone(),
            self.context.project.clone(),
            self.context.profile.clone(),
            &self.command,
            &self.directory,
            &self.secrets,
        );
        attempt.session_name = self.context.session_name.clone();
        attempt
    }
}

fn archive_run(
    history: &History,
    store: &Store,
    supervisor: &Supervisor,
    id: &Id,
    run: &mut TrackedRun,
    status: &ProcState,
) -> Result<(), String> {
    if let Some(attempt) = &run.attempt {
        let (events, gap) = supervisor.replay_from(id, 0).unwrap_or_default();
        let output: String = events.into_iter().map(|event| event.text).collect();
        history
            .finish(store, attempt, status, output, gap, &run.secrets)
            .map_err(|error| error.to_string())?;
        run.attempt = None;
        run.observed_exit = None;
    }
    Ok(())
}

#[tauri::command]
fn app_version() -> String {
    format!(
        "Benchport {} / {}",
        env!("CARGO_PKG_VERSION"),
        env!("BENCHPORT_REVISION")
    )
}
#[tauri::command]
fn history_options(state: tauri::State<'_, AppState>, private: bool, retain: i64, context: bool) {
    state.history.options(private, retain);
    state.capture_context.store(context, Ordering::Release);
}

#[tauri::command]
fn list_attempts(state: tauri::State<'_, AppState>) -> Result<Vec<Attempt>, String> {
    state
        .history
        .list(&state.store)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn attempt_output(state: tauri::State<'_, AppState>, id: String) -> Result<Option<String>, String> {
    state
        .history
        .output(&state.store, &id)
        .map_err(|error| error.to_string())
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
        command: if benchport_core::wsl::Project::for_directory(&path).is_some() {
            benchport_core::wsl::SHELL.into()
        } else {
            default_shell()
        },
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

type Environment = BTreeMap<String, String>;

fn verify_environment(values: &Environment) -> Result<(), String> {
    if values.len() > 128
        || values.iter().any(|(name, value)| {
            name.is_empty()
                || name.len() > 128
                || value.len() > 8192
                || value.contains('\0')
                || !name.bytes().enumerate().all(|(index, byte)| {
                    byte == b'_'
                        || byte.is_ascii_alphabetic()
                        || (index > 0 && byte.is_ascii_digit())
                })
        })
    {
        return Err("Environment keys need a valid variable name and values under 8 KiB.".into());
    }
    Ok(())
}

#[cfg(any(target_os = "linux", target_os = "freebsd", target_os = "openbsd"))]
use keyring_core as keyring;

fn keyring_entry(profile: &Id) -> Result<keyring::Entry, String> {
    const SERVICE: &str = "dev.benchport.profile";
    #[cfg(any(target_os = "linux", target_os = "freebsd", target_os = "openbsd"))]
    let entry = dbus_secret_service_keyring_store::Store::new().and_then(|store| {
        // Keep the service and username used by profiles saved with keyring 3.
        let store: Arc<keyring::CredentialStore> = store;
        keyring::Entry::new_in_store(&store, SERVICE, profile.as_str())
    });
    #[cfg(not(any(target_os = "linux", target_os = "freebsd", target_os = "openbsd")))]
    let entry = keyring::Entry::new(SERVICE, profile.as_str());
    entry.map_err(|_| "The system credential store is unavailable.".into())
}

fn load_profile_secret(store: &Store, profile: &Id) -> Result<Environment, String> {
    if !store
        .profile_has_secrets(profile)
        .map_err(|error| error.to_string())?
    {
        return Ok(Environment::new());
    }
    let raw = keyring_entry(profile)?.get_password().map_err(|_| {
        "Unlock the system credential store or restore the missing profile secret.".to_owned()
    })?;
    serde_json::from_str(&raw)
        .map_err(|_| "The credential store returned an invalid profile secret.".to_owned())
}

fn erase_profile_secret(profile: &Id) -> Result<(), String> {
    match keyring_entry(profile)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("Could not remove the profile secret from the credential store.".into()),
    }
}

// Preserve the named IPC arguments used by desktop clients.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn start_run(
    state: tauri::State<'_, AppState>,
    command: String,
    args: Vec<String>,
    cwd: String,
    env: Option<BTreeMap<String, String>>,
    rows: u16,
    cols: u16,
    context: Option<RunContext>,
    readiness: Option<Readiness>,
) -> Result<String, String> {
    if !Path::new(&cwd).is_dir() {
        return Err(format!(
            "Working directory unavailable. Locate this folder first: {cwd}"
        ));
    }
    let mut environment = env.unwrap_or_default();
    if let Some(profile) = context
        .as_ref()
        .and_then(|context| context.profile_id.clone())
    {
        let store = Arc::clone(&state.store);
        let secret =
            tauri::async_runtime::spawn_blocking(move || load_profile_secret(&store, &profile))
                .await
                .map_err(|error| error.to_string())??;
        environment.extend(secret);
    }
    verify_environment(&environment)?;
    environment = configured_runtime_env(
        &state.store,
        &cwd,
        environment,
        context
            .as_ref()
            .and_then(|context| context.profile_id.as_ref()),
    )?;
    if let Some(check) = &readiness {
        check.check_available()?;
    }
    let mut spec = SpawnSpec {
        command,
        args,
        cwd,
        env: environment,
        rows,
        cols,
    };
    if let Some(check) = &readiness {
        if let Some(variable) = &check.port_variable {
            spec.env.insert(variable.clone(), check.port.to_string());
        }
    }
    let Some(context) = context else {
        return state
            .supervisor
            .start(spec)
            .map(|id| id.to_string())
            .map_err(|error| error.to_string());
    };
    let mut run = TrackedRun {
        closed: false,
        context,
        command: spec.command.clone(),
        directory: spec.cwd.clone(),
        secrets: spec
            .env
            .iter()
            .filter(|(key, _)| {
                readiness.as_ref().and_then(|r| r.port_variable.as_ref()) != Some(*key)
            })
            .map(|(_, value)| value.clone())
            .collect(),
        attempt: None,
        observed_exit: None,
        readiness,
        readiness_cursor: 0,
        readiness_tail: String::new(),
        marker_seen: false,
    };
    let mut attempt = run.new_attempt();
    if state.capture_context.load(Ordering::Acquire) {
        let (dir, command, env) = (spec.cwd.clone(), spec.command.clone(), spec.env.clone());
        attempt.source = tauri::async_runtime::spawn_blocking(move || {
            benchport_core::runtime::execution_context(&dir, &command, &env)
        })
        .await
        .ok()
        .flatten()
        .filter(|label| {
            !run.secrets
                .iter()
                .any(|secret| !secret.is_empty() && label.contains(secret))
        });
    }
    state
        .history
        .start(&state.store, &attempt)
        .map_err(|error| error.to_string())?;
    match state.supervisor.start(spec) {
        Ok(id) => {
            run.attempt = Some(attempt.id);
            state.tracked.lock().insert(id.clone(), run);
            Ok(id.to_string())
        }
        Err(error) => {
            state
                .history
                .finish(
                    &state.store,
                    &attempt.id,
                    &ProcState::Failed { code: None },
                    String::new(),
                    false,
                    &run.secrets,
                )
                .map_err(|failure| format!("{error}; recording history failed: {failure}"))?;
            Err(error.to_string())
        }
    }
}

#[tauri::command]
fn close_run(state: tauri::State<'_, AppState>, run_id: Id) -> Result<(), String> {
    let mut tracked = state.tracked.lock();
    if matches!(
        state.supervisor.state(&run_id),
        Some(ProcState::Running | ProcState::Starting)
    ) {
        return Err("Stop this run before closing.".into());
    }
    if let Some(run) = tracked.get_mut(&run_id) {
        run.closed = true
    } else {
        state.supervisor.forget_finished(&run_id)
    }
    Ok(())
}

#[tauri::command]
fn stop_run(state: tauri::State<'_, AppState>, run_id: String) -> Result<(), String> {
    let id = Id::from_string(run_id);
    state.previews.revoke_for_run(&id);
    state.supervisor.stop(&id).map_err(|e| e.to_string())
}

#[tauri::command]
fn restart_run(state: tauri::State<'_, AppState>, run_id: String) -> Result<(), String> {
    let id = Id::from_string(run_id);
    state.previews.revoke_for_run(&id);
    let mut tracked = state.tracked.lock();
    let Some(run) = tracked.get_mut(&id) else {
        return state
            .supervisor
            .restart(&id)
            .map_err(|error| error.to_string());
    };
    if let Some(status) = state.supervisor.state(&id) {
        let status = match status {
            ProcState::Starting | ProcState::Running => {
                state
                    .supervisor
                    .stop(&id)
                    .map_err(|error| error.to_string())?;
                ProcState::Stopped
            }
            other => other,
        };
        archive_run(
            &state.history,
            &state.store,
            &state.supervisor,
            &id,
            run,
            &status,
        )?;
    }
    let attempt = run.new_attempt();
    state
        .history
        .start(&state.store, &attempt)
        .map_err(|error| error.to_string())?;
    run.readiness_cursor = 0;
    run.readiness_tail.clear();
    run.marker_seen = false;
    match state.supervisor.restart(&id) {
        Ok(()) => {
            run.attempt = Some(attempt.id);
            Ok(())
        }
        Err(error) => {
            state
                .history
                .finish(
                    &state.store,
                    &attempt.id,
                    &ProcState::Failed { code: None },
                    String::new(),
                    false,
                    &run.secrets,
                )
                .map_err(|failure| format!("{error}; recording history failed: {failure}"))?;
            Err(error.to_string())
        }
    }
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

#[derive(Serialize)]
struct ReadinessStatus {
    port: u16,
    ready: bool,
    method: &'static str,
}

#[tauri::command]
async fn run_readiness(
    state: tauri::State<'_, AppState>,
    run_id: String,
) -> Result<Option<ReadinessStatus>, String> {
    let id = Id::from_string(run_id);
    let (config, marker_seen) = {
        let mut tracked = state.tracked.lock();
        let Some(run) = tracked.get_mut(&id) else {
            return Ok(None);
        };
        let Some(config) = run.readiness.clone() else {
            return Ok(None);
        };
        if !run.marker_seen {
            if let Some((events, gap)) = state.supervisor.replay_from(&id, run.readiness_cursor) {
                if gap {
                    run.readiness_tail.clear();
                }
                for event in events {
                    run.readiness_cursor = event.seq;
                    run.readiness_tail.push_str(&event.text);
                    if run.readiness_tail.contains(&config.marker) {
                        run.marker_seen = true;
                        run.readiness_tail.clear();
                        break;
                    }
                    let mut keep = run.readiness_tail.len().saturating_sub(config.marker.len());
                    while !run.readiness_tail.is_char_boundary(keep) {
                        keep += 1;
                    }
                    run.readiness_tail.drain(..keep);
                }
            }
        }
        (config, run.marker_seen)
    };
    let method = if config.http_path.is_some() {
        "HTTP health"
    } else {
        "TCP"
    };
    let port = config.port;
    let ready = marker_seen
        && matches!(state.supervisor.state(&id), Some(ProcState::Running))
        && tauri::async_runtime::spawn_blocking(move || config.responds())
            .await
            .map_err(|error| error.to_string())?
        && matches!(state.supervisor.state(&id), Some(ProcState::Running));
    Ok(Some(ReadinessStatus {
        port,
        ready,
        method,
    }))
}

/// Replay buffered chunks that may have arrived before the webview subscribed.
#[tauri::command]
fn replay_output(
    state: tauri::State<'_, AppState>,
    run_id: String,
) -> Option<(Vec<OutputEvent>, bool)> {
    state.supervisor.replay_from(&Id::from_string(run_id), 0)
}

/// Sample CPU/memory for a run's process tree (P06/P12/T07).
#[tauri::command]
async fn sample_run(
    state: tauri::State<'_, AppState>,
    run_id: String,
) -> Result<Option<Sample>, String> {
    let supervisor = Arc::clone(&state.supervisor);
    tauri::async_runtime::spawn_blocking(move || supervisor.sample(&Id::from_string(run_id)))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn monitor_snapshot(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<benchport_core::monitor::Tree>, String> {
    let owner = Arc::clone(&state.supervisor);
    let store = Arc::clone(&state.store);
    let live = state.live.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let roots = live.roots();
        let projects = store.list_projects().map_err(|e| e.to_string())?;
        let mut result = owner.monitor_with_roots(&projects, roots);
        // A process can exit during sampling. Reject stale session roots.
        result.retain(|row| {
            !row.source.starts_with("owned:") || live.contains(&row.source, &row.roots)
        });
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// List registered projects (P01/P20 — the catalog persists across restarts).
#[tauri::command]
fn list_projects(state: tauri::State<'_, AppState>) -> Result<Vec<Project>, String> {
    state.store.list_projects().map_err(|e| e.to_string())
}

#[tauri::command]
async fn scan_project_root(
    path: String,
) -> Result<Vec<benchport_core::discovery::Candidate>, String> {
    tauri::async_runtime::spawn_blocking(move || benchport_core::discovery::scan(Path::new(&path)))
        .await
        .map_err(|error| error.to_string())?
}

fn validate_origin(path: &Path, origin: &OriginKind) -> Result<(), String> {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default();
    let valid = match origin {
        OriginKind::Folder => path.is_dir(),
        OriginKind::Portable => path.is_file(),
        OriginKind::InstalledApp if cfg!(target_os = "macos") => {
            path.is_dir() && extension.eq_ignore_ascii_case("app")
        }
        OriginKind::InstalledApp if cfg!(target_os = "windows") => {
            path.is_file()
                && ["lnk", "exe"]
                    .iter()
                    .any(|kind| extension.eq_ignore_ascii_case(kind))
        }
        OriginKind::InstalledApp => path.is_file() && extension.eq_ignore_ascii_case("desktop"),
    };
    if valid {
        Ok(())
    } else {
        Err("Choose an existing path matching the project type.".into())
    }
}

#[tauri::command]
fn add_project(
    state: tauri::State<'_, AppState>,
    path: String,
    name: String,
    origin_kind: Option<OriginKind>,
) -> Result<Project, String> {
    let origin = origin_kind.unwrap_or(OriginKind::Folder);
    validate_origin(Path::new(&path), &origin)?;
    let project = Project::new(origin, path, name);
    state
        .store
        .upsert_project(&project)
        .map_err(|error| error.to_string())?;
    Ok(project)
}

#[tauri::command]
fn open_installed_app(state: tauri::State<'_, AppState>, id: String) -> Result<(), String> {
    let project = state
        .store
        .list_projects()
        .map_err(|error| error.to_string())?
        .into_iter()
        .find(|item| item.id.as_str() == id && item.origin_kind == OriginKind::InstalledApp)
        .ok_or_else(|| "Installed app is not registered.".to_string())?;
    validate_origin(Path::new(&project.local_ref), &project.origin_kind)?;
    #[cfg(target_os = "linux")]
    {
        let result = std::process::Command::new("gio")
            .arg("launch")
            .arg(project.local_ref)
            .status()
            .map_err(|error| error.to_string())?;
        if result.success() {
            Ok(())
        } else {
            Err("The desktop launcher could not open this entry.".into())
        }
    }
    #[cfg(not(target_os = "linux"))]
    {
        open::that_detached(project.local_ref).map_err(|error| error.to_string())
    }
}

#[tauri::command]
fn open_local_url(url: String) -> Result<(), String> {
    let addr = tauri::Url::parse(&url).map_err(|_| "Invalid local URL")?;
    if !matches!(addr.scheme(), "http" | "https")
        || !matches!(addr.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
        || !addr.username().is_empty()
        || addr.password().is_some()
    {
        return Err("Choose a loopback web address.".into());
    }
    open::that_detached(addr.as_str()).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_archived(state: tauri::State<'_, AppState>) -> Result<Vec<Project>, String> {
    state
        .store
        .projects_by_archive(true)
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn set_archived(state: tauri::State<'_, AppState>, id: Id, archived: bool) -> Result<(), String> {
    state
        .store
        .archive(&id, archived)
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn cleanup_credentials(state: tauri::State<'_, AppState>) -> Result<usize, String> {
    state
        .store
        .clean_secrets(|key| erase_profile_secret(key).is_ok())
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn count_credentials(
    state: tauri::State<'_, AppState>,
    profiles: Vec<Id>,
) -> Result<usize, String> {
    let mut count = 0;
    for id in profiles {
        if state
            .store
            .profile_has_secrets(&id)
            .map_err(|e| e.to_string())?
        {
            count += 1
        }
    }
    Ok(count)
}
#[tauri::command]
fn remove_project(state: tauri::State<'_, AppState>, id: Id) -> Result<(), String> {
    state.store.purge(&id, true).map_err(|e| e.to_string())
}
#[tauri::command]
fn preview_move(
    state: tauri::State<'_, AppState>,
    id: Id,
    new_ref: String,
) -> Result<Vec<String>, String> {
    let plan = state
        .store
        .relocation(&id, &new_ref)
        .map_err(|err| err.to_string())?;
    Ok(plan
        .into_iter()
        .map(|(p, dir, command)| {
            let status = if !Path::new(&dir).is_dir() {
                "[!] Missing"
            } else if p.dir == dir && p.command == command {
                "[=] Keep"
            } else {
                "[>] Update"
            };
            format!("{status} {} · {} → {dir} · {command}", p.name, p.dir)
        })
        .collect())
}

/// Repair a moved folder, preserving identity (`Locate folder`, P01/A01).
#[tauri::command]
fn locate_project(
    state: tauri::State<'_, AppState>,
    id: String,
    new_ref: String,
) -> Result<(), String> {
    let project = state
        .store
        .list_projects()
        .map_err(|error| error.to_string())?
        .into_iter()
        .find(|item| item.id.as_str() == id)
        .ok_or_else(|| "Project is not registered.".to_string())?;
    validate_origin(Path::new(&new_ref), &project.origin_kind)?;
    state
        .store
        .repair_path(&project.id, &new_ref)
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

#[tauri::command]
fn cancel_preparation(state: tauri::State<'_, AppState>, profile_id: Id) {
    if let Some(flag) = state.preparing.lock().get(&profile_id) {
        flag.store(true, Ordering::Release)
    }
}

#[tauri::command]
async fn prepare_profile(
    state: tauri::State<'_, AppState>,
    project_id: String,
    profile_id: String,
    skip_optional: bool,
) -> Result<(), String> {
    let profiles = state
        .store
        .list_profiles(&Id::from_string(&project_id))
        .map_err(|error| error.to_string())?;
    let mut profile = profiles
        .into_iter()
        .find(|profile| profile.id.as_str() == profile_id)
        .ok_or_else(|| "Run profile no longer exists.".to_string())?;
    if profile.steps.is_empty() {
        return Ok(());
    }
    let cancelled = Arc::new(AtomicBool::new(false));
    {
        let mut preparing = state.preparing.lock();
        if preparing.contains_key(&profile.id) {
            return Err("This profile is already preparing.".into());
        }
        preparing.insert(profile.id.clone(), cancelled.clone());
    }
    let preparing = Arc::clone(&state.preparing);
    let store = Arc::clone(&state.store);
    let supervisor = Arc::clone(&state.supervisor);
    let history = Arc::clone(&state.history);
    let work_id = profile.id.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        profile
            .env
            .extend(load_profile_secret(&store, &profile.id)?);
        profile.env = configured_runtime_env(&store, &profile.dir, profile.env, Some(&profile.id))?;
        let mut previous = true;
        let project = store
            .list_projects()
            .map_err(|error| error.to_string())?
            .into_iter()
            .find(|project| project.id == profile.project_id)
            .ok_or_else(|| "Project no longer exists.".to_string())?;
        let mut steps: Vec<_> = profile.steps.iter().collect();
        steps.sort_by_key(|step| step.position);
        let secrets: Vec<_> = profile.env.values().cloned().collect();
        for step in steps {
            if cancelled.load(Ordering::Acquire) {
                return Err("Launch cancelled.".into());
            }
            let StepDecision::Run { signature } =
                preparation::decide(&profile, step, &store, previous, skip_optional)?
            else {
                continue;
            };
            if cancelled.load(Ordering::Acquire) {
                return Err("Launch cancelled.".into());
            }
            preparation::invalidate(&store, &profile.id, &step.id)
                .map_err(|error| error.to_string())?;
            let entry = Attempt::new(
                project_id.clone(),
                project.name.clone(),
                format!("{} · {}", profile.name, step.command),
                &step.command,
                &profile.dir,
                &secrets,
            );
            history
                .start(&store, &entry)
                .map_err(|error| error.to_string())?;
            let report = preparation::run_step(&supervisor, &profile, step);
            let (status, output, gap) = match report {
                Ok(report) => report,
                Err(message) => (ProcState::Failed { code: None }, message, false),
            };
            history
                .finish(&store, &entry.id, &status, output, gap, &secrets)
                .map_err(|error| error.to_string())?;
            if matches!(status, ProcState::Stopped) {
                return Err("Preparation was stopped.".to_string());
            }
            previous = matches!(status, ProcState::Completed { code: 0 });
            if previous {
                preparation::record_success(&store, &profile.id, &step.id, &signature)
                    .map_err(|error| error.to_string())?;
            } else if step.required {
                return Err(format!(
                    "Preparation step {} failed. Open Runs to see its output.",
                    step.command
                ));
            }
        }
        Ok(())
    })
    .await;
    preparing.lock().remove(&work_id);
    result.map_err(|error| error.to_string())?
}

// Preserve the named IPC arguments used by desktop clients.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn save_profile(
    state: tauri::State<'_, AppState>,
    project_id: String,
    name: String,
    dir: String,
    command: String,
    args: Vec<String>,
    readiness: Option<Readiness>,
    steps: Option<Vec<benchport_core::Step>>,
    env: Option<Environment>,
    secret_env: Option<Environment>,
) -> Result<RunProfile, String> {
    if let Some(check) = &readiness {
        check.validate()?;
    }
    let mut profile = RunProfile::new(Id::from_string(project_id), name, dir, command, args);
    profile.readiness = readiness;
    profile.env = env.unwrap_or_default();
    let secret_env = secret_env.unwrap_or_default();
    verify_environment(&profile.env)?;
    verify_environment(&secret_env)?;
    if secret_env.keys().any(|key| profile.env.contains_key(key)) {
        return Err("Define an environment variable only once.".into());
    }
    profile.steps = steps.unwrap_or_default();
    if profile.steps.len() > 20 {
        return Err("A profile can contain up to 20 preparation steps.".into());
    }
    for step in &mut profile.steps {
        preparation::verify_step(step)?;
        step.id = Id::new();
    }
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || {
        if secret_env.is_empty() {
            store
                .upsert_profile(&profile)
                .map_err(|error| error.to_string())?;
            return Ok(profile);
        }
        let entry = keyring_entry(&profile.id)?;
        let secret = serde_json::to_string(&secret_env).map_err(|error| error.to_string())?;
        entry
            .set_password(&secret)
            .map_err(|_| "Unlock the system credential store before saving secrets.".to_owned())?;
        let result = store
            .upsert_profile(&profile)
            .and_then(|()| store.mark_profile_secret(&profile.id));
        if let Err(error) = result {
            let _ = store.delete_profile(&profile.id);
            let _ = entry.delete_credential();
            return Err(error.to_string());
        }
        Ok(profile)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn delete_profile(state: tauri::State<'_, AppState>, id: String) -> Result<(), String> {
    let id = Id::from_string(id);
    state.store.purge(&id, false).map_err(|e| e.to_string())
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
fn update_group(state: tauri::State<'_, AppState>, group: Group) -> Result<(), String> {
    state
        .store
        .upsert_group(&group)
        .map_err(|error| error.to_string())
}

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

fn runtime_bins_for(
    store: &Store,
    directory: &str,
    profile: Option<&Id>,
) -> Result<Vec<String>, String> {
    let mut bins = match profile {
        Some(id) => store
            .profile_runtime_bins(id, directory)
            .map_err(|error| error.to_string())?,
        None => Vec::new(),
    };
    for path in store
        .runtime_bins(directory)
        .map_err(|error| error.to_string())?
    {
        if !bins.contains(&path) {
            bins.push(path);
        }
    }
    Ok(bins)
}

fn configured_runtime_env(
    store: &Store,
    directory: &str,
    env: Environment,
    profile: Option<&Id>,
) -> Result<Environment, String> {
    benchport_core::runtime_setup::environment(
        directory,
        env,
        &runtime_bins_for(store, directory, profile)?,
    )
}

#[tauri::command]
async fn inspect_runtime(
    state: tauri::State<'_, AppState>,
    dir: String,
    env: Option<Environment>,
    profile_id: Option<Id>,
) -> Result<benchport_core::runtime::RuntimeReport, String> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || {
        let env =
            configured_runtime_env(&store, &dir, env.unwrap_or_default(), profile_id.as_ref())?;
        benchport_core::runtime::inspect(&dir, &env)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn configure_runtime(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    dir: String,
    env: Option<Environment>,
    profile_id: Option<Id>,
) -> Result<benchport_core::runtime::RuntimeReport, String> {
    let store = Arc::clone(&state.store);
    let workspace = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("runtime-setup");
    tauri::async_runtime::spawn_blocking(move || {
        let current = runtime_bins_for(&store, &dir, profile_id.as_ref())?;
        let (bins, report) = benchport_core::runtime_setup::configure(
            &dir,
            &env.unwrap_or_default(),
            &workspace,
            &current,
        )?;
        if let Some(id) = profile_id {
            store.save_profile_runtime_bins(&id, &dir, &bins)
        } else {
            store.save_runtime_bins(&dir, &bins)
        }
        .map_err(|error| error.to_string())?;
        Ok(report)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn install_locked_packages(
    state: tauri::State<'_, AppState>,
    dir: String,
    env: Option<Environment>,
    profile_id: Option<Id>,
) -> Result<benchport_core::runtime::RuntimeReport, String> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || {
        let env =
            configured_runtime_env(&store, &dir, env.unwrap_or_default(), profile_id.as_ref())?;
        benchport_core::runtime_setup::install_locked_npm(&dir, &env)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn dependencies(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<benchport_core::Dependency>, String> {
    state
        .store
        .dependencies()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn set_dependencies(
    state: tauri::State<'_, AppState>,
    consumer: Id,
    providers: Vec<Id>,
) -> Result<(), String> {
    state
        .store
        .set_dependencies(consumer, providers)
        .map_err(|error| error.to_string())
}

#[derive(Serialize)]
struct OrderedProfile {
    profile: Id,
    waits_on: Vec<Id>,
}

#[tauri::command]
fn launch_order(
    state: tauri::State<'_, AppState>,
    profiles: Vec<Id>,
) -> Result<Vec<OrderedProfile>, String> {
    let plan = state
        .store
        .launch_order(&profiles)
        .map_err(|error| error.to_string())?;
    Ok(plan
        .into_iter()
        .map(|step| OrderedProfile {
            profile: step.profile,
            waits_on: step.waits_on,
        })
        .collect())
}

#[tauri::command]
fn list_sessions(state: tauri::State<'_, AppState>) -> Result<Vec<SavedSession>, String> {
    state.store.sessions().map_err(|error| error.to_string())
}

#[tauri::command]
fn save_session(
    state: tauri::State<'_, AppState>,
    name: String,
    profiles: Vec<Id>,
) -> Result<SavedSession, String> {
    state
        .store
        .save_session(name, profiles)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn delete_session(state: tauri::State<'_, AppState>, id: Id) -> Result<(), String> {
    state
        .store
        .delete_session(&id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn plan_recipe_runtime(
    state: tauri::State<'_, AppState>,
    dir: String,
    profile_id: Id,
    requirements: Vec<benchport_core::runtime_recipe::Requirement>,
) -> Result<benchport_core::runtime_recipe::SetupPlan, String> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || {
        let bins = runtime_bins_for(&store, &dir, Some(&profile_id))?;
        benchport_core::runtime_recipe::plan(&dir, &requirements, &bins)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn apply_recipe_runtime(
    state: tauri::State<'_, AppState>,
    dir: String,
    profile_id: Id,
    requirements: Vec<benchport_core::runtime_recipe::Requirement>,
    choices: BTreeMap<String, String>,
) -> Result<benchport_core::runtime_recipe::SetupPlan, String> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || {
        static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _installation = LOCK.lock().map_err(|error| error.to_string())?;
        let mut bins = runtime_bins_for(&store, &dir, Some(&profile_id))?;
        for requirement in &requirements {
            if !choices.contains_key(&requirement.id) {
                continue;
            }
            bins = benchport_core::runtime_recipe::apply(
                &dir,
                std::slice::from_ref(requirement),
                &choices,
                &bins,
            )?;
            store
                .save_profile_runtime_bins(&profile_id, &dir, &bins)
                .map_err(|error| error.to_string())?;
        }
        benchport_core::runtime_recipe::plan(&dir, &requirements, &bins)
    })
    .await
    .map_err(|error| error.to_string())?
}

const RECIPE_LIMIT: usize = 256 * 1024;

fn validate_recipe_size(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() > RECIPE_LIMIT {
        return Err("Select a recipe JSON file under 256 KiB.".into());
    }
    Ok(())
}

#[test]
fn exported_and_imported_recipes_share_a_size_limit() {
    assert!(validate_recipe_size(&vec![0; RECIPE_LIMIT]).is_ok());
    assert!(validate_recipe_size(&vec![0; RECIPE_LIMIT + 1]).is_err());
}

#[tauri::command]
fn inspect_recipe(path: String) -> Result<Recipe, String> {
    let path = Path::new(&path);
    use std::io::Read;
    let mut bytes = Vec::new();
    if !path.is_file() {
        return Err("Select a recipe JSON file under 256 KiB.".into());
    }
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    file.take(RECIPE_LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    validate_recipe_size(&bytes)?;
    let recipe: Recipe = serde_json::from_slice(&bytes).map_err(|error| error.to_string())?;
    recipe.validate()?;
    Ok(recipe)
}

#[tauri::command]
fn catalog_profiles(state: tauri::State<'_, AppState>) -> Result<Vec<RunProfile>, String> {
    state
        .store
        .catalog_profiles(None)
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn all_memberships(
    state: tauri::State<'_, AppState>,
) -> Result<BTreeMap<String, Vec<String>>, String> {
    state.store.all_memberships().map_err(|e| e.to_string())
}
#[tauri::command]
fn recipe_requirements(
    state: tauri::State<'_, AppState>,
    profile_id: Id,
) -> Result<Vec<benchport_core::runtime_recipe::Requirement>, String> {
    state
        .store
        .recipe_runtimes(&profile_id)
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn save_requirements(
    state: tauri::State<'_, AppState>,
    profile_id: Id,
    requirements: Vec<benchport_core::runtime_recipe::Requirement>,
) -> Result<(), String> {
    state
        .store
        .save_recipe_runtimes(&profile_id, &requirements)
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn recipe_project(
    state: tauri::State<'_, AppState>,
    folder: String,
) -> Result<Option<Project>, String> {
    let root = Path::new(&folder)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    for archived in [false, true] {
        for project in state
            .store
            .projects_by_archive(archived)
            .map_err(|e| e.to_string())?
        {
            if project.origin_kind == OriginKind::Folder
                && Path::new(&project.local_ref).canonicalize().ok().as_ref() == Some(&root)
            {
                if archived {
                    return Err("Restore this archived project before importing.".into());
                }
                return Ok(Some(project));
            }
        }
    }
    Ok(None)
}

#[derive(Serialize)]
struct ImportedRecipe {
    project: Project,
    profile: RunProfile,
}

#[tauri::command]
fn import_recipe_from_folder(
    state: tauri::State<'_, AppState>,
    recipe: Recipe,
    folder: String,
    update_id: Option<Id>,
    copy: Option<bool>,
) -> Result<ImportedRecipe, String> {
    recipe.validate()?;
    let folder = Path::new(&folder);
    validate_origin(folder, &OriginKind::Folder)?;
    let canonical = folder.canonicalize().map_err(|error| error.to_string())?;
    let projects = state
        .store
        .list_projects()
        .map_err(|error| error.to_string())?;
    let existing = projects.into_iter().find(|project| {
        project.origin_kind == OriginKind::Folder
            && Path::new(&project.local_ref).canonicalize().ok().as_ref() == Some(&canonical)
    });
    let is_new = existing.is_none();
    let project = existing.unwrap_or_else(|| {
        let name = folder
            .file_name()
            .unwrap_or(folder.as_os_str())
            .to_string_lossy();
        Project::new(OriginKind::Folder, folder.to_string_lossy(), name)
    });
    let runtimes = recipe.runtimes.clone();
    let mut profile = recipe.into_profile(project.id.clone(), project.local_ref.clone())?;
    let existing = state
        .store
        .list_profiles(&project.id)
        .map_err(|e| e.to_string())?;
    let same = |p: &&RunProfile| p.name.trim().eq_ignore_ascii_case(profile.name.trim());
    if let Some(id) = update_id {
        let prev = existing
            .iter()
            .filter(same)
            .find(|item| item.id == id)
            .ok_or("Profile changed. Review the import again.")?;
        profile.id = prev.id.clone();
        profile.env = prev.env.clone();
        profile.dir = prev.dir.clone();
        profile.revision = prev.revision + 1;
    } else if let Some(prev) = existing.iter().find(same) {
        if copy.unwrap_or(false) {
            let base = profile.name.clone();
            let mut n = 2;
            while existing
                .iter()
                .any(|p| p.name.eq_ignore_ascii_case(&profile.name))
            {
                profile.name = format!("{base} ({n})");
                n += 1;
            }
        } else {
            return Ok(ImportedRecipe {
                project,
                profile: prev.clone(),
            });
        }
    }
    if is_new {
        state
            .store
            .upsert_project(&project)
            .map_err(|error| error.to_string())?;
    }
    if let Err(error) = state.store.write_profile(&profile, Some(&runtimes)) {
        if is_new {
            let _ = state.store.delete_project(&project.id);
        }
        return Err(error.to_string());
    }
    Ok(ImportedRecipe { project, profile })
}

#[tauri::command]
fn export_recipe(
    state: tauri::State<'_, AppState>,
    project_id: String,
    profile_id: String,
    path: String,
) -> Result<(), String> {
    let mut profile = state
        .store
        .list_profiles(&Id::from_string(project_id))
        .map_err(|error| error.to_string())?
        .into_iter()
        .find(|item| item.id.as_str() == profile_id)
        .ok_or_else(|| "Profile no longer exists.".to_owned())?;
    profile
        .env
        .extend(load_profile_secret(&state.store, &profile.id)?);
    let mut recipe = Recipe::from_profile(&profile)?;
    recipe.runtimes = state
        .store
        .recipe_runtimes(&profile.id)
        .map_err(|error| error.to_string())?;
    if !recipe.runtimes.is_empty() {
        recipe.version = 2;
    }
    recipe.validate()?;
    let bytes = serde_json::to_vec_pretty(&recipe).map_err(|error| error.to_string())?;
    validate_recipe_size(&bytes)?;
    let path = Path::new(&path);
    let mut file = tempfile::NamedTempFile::new_in(path.parent().ok_or("Choose a file location.")?)
        .map_err(|e| e.to_string())?;
    std::io::Write::write_all(&mut file, &bytes).map_err(|e| e.to_string())?;
    file.persist_noclobber(path)
        .map(|_| ())
        .map_err(|e| e.error.to_string())
}

fn address_matches(input: &str, expected: std::net::IpAddr) -> bool {
    input
        .split('/')
        .next()
        .and_then(|value| value.parse::<std::net::IpAddr>().ok())
        == Some(expected)
}

#[tauri::command]
async fn grant_preview(
    state: tauri::State<'_, AppState>,
    options: preview::GrantOptions,
) -> Result<preview::GrantSummary, String> {
    if options.host.is_loopback()
        || options.host.is_unspecified()
        || options.host.is_multicast()
        || options.peer.is_loopback()
        || options.peer.is_unspecified()
        || options.peer.is_multicast()
        || options.host == options.peer
    {
        return Err("Choose distinct, observed host and peer VPN addresses.".into());
    }
    let provider = options.provider;
    let observed = tauri::async_runtime::spawn_blocking(move || vpn::inspect(provider))
        .await
        .map_err(|error| error.to_string())?;
    let network = observed.networks.iter().find(|network| {
        network.id == options.network_id
            && matches!(network.status.as_str(), "Connected" | "Running" | "OK")
            && network
                .addresses
                .iter()
                .any(|ip| address_matches(ip, options.host))
    });
    if network.is_none()
        || !observed.peers.iter().any(|peer| {
            peer.addresses
                .iter()
                .any(|ip| address_matches(ip, options.peer))
        })
    {
        return Err("The VPN client has not verified these addresses for private sharing.".into());
    }
    let front = run_readiness(state.clone(), options.front_run_id.to_string())
        .await?
        .filter(|status| status.ready)
        .ok_or_else(|| "The frontend run must be ready before sharing.".to_owned())?;
    let api = match &options.api_run_id {
        Some(id) => Some(
            run_readiness(state.clone(), id.to_string())
                .await?
                .filter(|status| status.ready)
                .ok_or_else(|| "The API run must be ready before sharing.".to_owned())?
                .port,
        ),
        None => None,
    };
    state
        .previews
        .grant(options, front.port, api, Arc::downgrade(&state.supervisor))
        .await
}

#[tauri::command]
fn list_previews(state: tauri::State<'_, AppState>) -> Vec<preview::GrantSummary> {
    state.previews.list()
}

#[tauri::command]
fn revoke_preview(state: tauri::State<'_, AppState>, id: Id) {
    state.previews.revoke(&id);
}

#[tauri::command]
async fn vpn_status(provider: vpn::Provider) -> Result<vpn::VpnStatus, String> {
    tauri::async_runtime::spawn_blocking(move || vpn::inspect(provider))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn change_vpn(provider: vpn::Provider, connect: bool, target: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || vpn::change(provider, connect, &target))
        .await
        .map_err(|error| error.to_string())?
}

fn tray_is_supported() -> bool {
    if cfg!(target_os = "linux") {
        return std::process::Command::new("gdbus")
            .args([
                "call",
                "--session",
                "--dest",
                "org.freedesktop.DBus",
                "--object-path",
                "/org/freedesktop/DBus",
                "--method",
                "org.freedesktop.DBus.NameHasOwner",
                "org.kde.StatusNotifierWatcher",
            ])
            .output()
            .is_ok_and(|output| output.status.success() && output.stdout.starts_with(b"(true,"));
    }
    cfg!(any(target_os = "macos", target_os = "windows"))
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

type TrayLabels = [tauri::menu::MenuItem<tauri::Wry>; 3];

fn labels(portuguese: bool) -> &'static BTreeMap<String, String> {
    use std::sync::LazyLock;
    static EN: LazyLock<BTreeMap<String, String>> = LazyLock::new(|| {
        serde_json::from_str(include_str!("../../src/locales/en.json"))
            .expect("bundled English catalog")
    });
    static PT: LazyLock<BTreeMap<String, String>> = LazyLock::new(|| {
        serde_json::from_str(include_str!("../../src/locales/pt-BR.json"))
            .expect("bundled Portuguese catalog")
    });
    if portuguese {
        &PT
    } else {
        &EN
    }
}

#[tauri::command]
fn set_language(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    language: String,
) -> Result<(), String> {
    let pt = language == "pt-BR";
    state.portuguese.store(pt, Ordering::Relaxed);
    if let Some(items) = app.try_state::<TrayLabels>() {
        for (item, key) in items
            .iter()
            .zip(["openTray", "favoriteSessions", "quitBenchport"])
        {
            item.set_text(&labels(pt)[key]).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn setup_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::TrayIconBuilder;
    let show = MenuItem::with_id(app, "show", &labels(false)["openTray"], true, None::<&str>)?;
    let quit = MenuItem::with_id(
        app,
        "quit",
        &labels(false)["quitBenchport"],
        true,
        None::<&str>,
    )?;
    let favorites = MenuItem::with_id(
        app,
        "favorites",
        &labels(false)["favoriteSessions"],
        true,
        None::<&str>,
    )?;
    let menu = Menu::with_items(app, &[&show, &favorites, &quit])?;
    let mut tray = TrayIconBuilder::with_id("benchport")
        .menu(&menu)
        .tooltip("Benchport");
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.on_menu_event(|app, event| match event.id().as_ref() {
        "show" => show_main_window(app),
        "favorites" => {
            show_main_window(app);
            let _ = app.emit_to("main", "benchport://favorites", ());
        }
        "quit" => request_quit(app.clone()),
        _ => (),
    })
    .build(app)?;
    app.manage([show, favorites, quit]);
    Ok(())
}

fn quit(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    for id in state.supervisor.active_ids() {
        if let Err(error) = state.supervisor.stop(&id) {
            state.confirming_quit.store(false, Ordering::Release);
            show_main_window(app);
            app.dialog()
                .message(format!("Could not confirm exit. {error}"))
                .show(|_| {});
            return;
        }
    }
    for (id, run) in state.tracked.lock().iter_mut() {
        if let Some(status) = state.supervisor.state(id) {
            if let Err(error) = archive_run(
                &state.history,
                &state.store,
                &state.supervisor,
                id,
                run,
                &status,
            ) {
                eprintln!("Benchport history: {error}");
            }
        }
    }
    app.exit(0);
}

fn request_quit(app: tauri::AppHandle) {
    let state = app.state::<AppState>();
    if state.confirming_quit.swap(true, Ordering::AcqRel) {
        return;
    }
    let strings = labels(state.portuguese.load(Ordering::Relaxed));
    let active = state.supervisor.active_ids();
    if active.is_empty() {
        quit(&app);
        return;
    }
    let tracked = state.tracked.lock();
    let runs: Vec<_> = active
        .iter()
        .map(|id| {
            tracked
                .get(id)
                .map(|run| format!("• {} · {}", run.context.project, run.context.profile))
                .unwrap_or_else(|| format!("• {}", strings["localExecution"]))
        })
        .collect();
    drop(tracked);
    let handle = app.clone();
    app.dialog()
        .message(format!("{}\n\n{}", strings["stopManaged"], runs.join("\n")))
        .title(&strings["quitBenchport"])
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            strings["quitBenchport"].clone(),
            strings["cancel"].clone(),
        ))
        .show(move |confirmed| {
            if confirmed {
                quit(&handle);
            } else {
                handle
                    .state::<AppState>()
                    .confirming_quit
                    .store(false, Ordering::Release);
            }
        });
}

#[tauri::command]
fn quit_benchport(app: tauri::AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || request_quit(handle));
}

fn main_only(
    handler: impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool,
) -> impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool {
    move |invoke| {
        if invoke.message.webview().label() != "main" {
            invoke.resolver.reject("Not available in a session window.");
            return true;
        }
        handler(invoke)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let handle = app.handle().clone();
            // Output sink: forward every chunk to the UI, tagged with its run.
            let sink: benchport_core::OutputSink =
                Arc::new(move |run_id: Id, event: OutputEvent| {
                    let _ = handle.emit_to(
                        "main",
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
            let Some(catalog_lock) = instance::acquire(&data_dir)? else {
                // The catalog owner received a focus request. Never start recovery here.
                std::process::exit(0);
            };
            let db_path = data_dir.join("benchport.db");
            let store = Arc::new(
                Store::open(&db_path.to_string_lossy()).expect("open benchport catalog database"),
            );

            let history = Arc::new(History::open(data_dir.join("spool"), &store)?);
            let tracked = Arc::new(Mutex::new(HashMap::<Id, TrackedRun>::new()));
            {
                let store = Arc::clone(&store);
                let history = Arc::clone(&history);
                let supervisor = Arc::downgrade(&supervisor);
                let focus_request = data_dir.join("request-focus");
                let handle = app.handle().clone();
                let tracked = Arc::clone(&tracked);
                std::thread::spawn(move || loop {
                    std::thread::sleep(Duration::from_millis(250));
                    let Some(supervisor) = supervisor.upgrade() else {
                        break;
                    };
                    if focus_request.exists() && std::fs::remove_file(&focus_request).is_ok() {
                        show_main_window(&handle);
                    }
                    let mut entries = tracked.lock();
                    entries.retain(|id, run| {
                        if run.closed && run.attempt.is_none() {
                            supervisor.forget_finished(id);
                            false
                        } else {
                            true
                        }
                    });
                    for (id, run) in entries.iter_mut() {
                        if run.attempt.is_none() {
                            continue;
                        }
                        let Some(status) = supervisor.state(id) else {
                            continue;
                        };
                        if matches!(status, ProcState::Starting | ProcState::Running) {
                            continue;
                        }
                        // Give the PTY reader a chance to deliver its trailing bytes after exit.
                        if run.observed_exit.get_or_insert_with(Instant::now).elapsed()
                            < Duration::from_millis(250)
                        {
                            continue;
                        }
                        if let Err(error) =
                            archive_run(&history, &store, &supervisor, id, run, &status)
                        {
                            eprintln!("Benchport history: {error}");
                        }
                    }
                });
            }
            let tray_available = tray_is_supported() && setup_tray(app.handle()).is_ok();
            app.manage(AppState {
                live: live::Registry::default(),
                _catalog_lock: catalog_lock,
                capture_context: AtomicBool::new(false),
                supervisor,
                store,
                history,
                previews: preview::Previews::default(),
                tracked,
                preparing: Arc::new(Mutex::new(HashMap::new())),
                confirming_quit: AtomicBool::new(false),
                tray_available,
                portuguese: AtomicBool::new(false),
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let app = window.app_handle();
                if app.state::<AppState>().tray_available && window.hide().is_ok() {
                    return;
                }
                request_quit(app.clone());
            }
        })
        .invoke_handler(main_only(tauri::generate_handler![
            detect_commands,
            start_run,
            stop_run,
            close_run,
            restart_run,
            send_input,
            resize_run,
            run_state,
            run_readiness,
            replay_output,
            sample_run,
            monitor_snapshot,
            list_attempts,
            history_options,
            app_version,
            set_language,
            attempt_output,
            list_projects,
            add_project,
            scan_project_root,
            open_installed_app,
            remove_project,
            open_local_url,
            preview_move,
            count_credentials,
            cleanup_credentials,
            list_archived,
            set_archived,
            cancel_preparation,
            locate_project,
            list_profiles,
            save_profile,
            prepare_profile,
            delete_profile,
            list_groups,
            create_group,
            delete_group,
            update_group,
            assign_project_to_group,
            remove_project_from_group,
            project_groups,
            quit_benchport,
            vpn_status,
            change_vpn,
            grant_preview,
            list_previews,
            revoke_preview,
            inspect_recipe,
            plan_recipe_runtime,
            apply_recipe_runtime,
            recipe_project,
            catalog_profiles,
            all_memberships,
            recipe_requirements,
            save_requirements,
            import_recipe_from_folder,
            export_recipe,
            inspect_runtime,
            configure_runtime,
            install_locked_packages,
            dependencies,
            set_dependencies,
            launch_order,
            list_sessions,
            work_sessions::session_checks,
            work_sessions::resolve_session_root,
            work_sessions::save_work_session,
            live::begin_session,
            live::open_session_item,
            live::session_resources,
            live::control_session_item,
            live::end_session,
            work_sessions::inspect_session_file,
            work_sessions::export_work_session,
            save_session,
            delete_session,
        ]))
        .run(tauri::generate_context!())
        .expect("error while running benchport");
}
