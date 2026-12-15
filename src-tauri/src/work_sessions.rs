use benchport_core::sessions::{validate_composition, SavedSession, SessionItem, SessionTarget};
use benchport_core::Id;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::{io::Read, path::Path};
use tauri_plugin_opener::OpenerExt;

const LIMIT: u64 = 256 * 1024;

fn web_url(raw: &str) -> Result<tauri::Url, String> {
    let url = tauri::Url::parse(raw).map_err(|_| "Enter a valid web URL.".to_owned())?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Use an HTTP or HTTPS URL without embedded credentials.".into());
    }
    Ok(url)
}

#[tauri::command]
pub fn save_work_session(
    state: tauri::State<'_, super::AppState>,
    id: Option<Id>,
    name: String,
    category: String,
    items: Vec<SessionItem>,
) -> Result<SavedSession, String> {
    for item in &items {
        if let SessionTarget::Url { value } = &item.target {
            web_url(value)?;
        }
    }
    state
        .store
        .save_composition(id, name, category, items)
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn open_session_item(
    app: tauri::AppHandle,
    state: tauri::State<'_, super::AppState>,
    session_id: Id,
    item_id: Id,
) -> Result<(), String> {
    let session = find_session(&state, &session_id)?;
    let item = session
        .items
        .into_iter()
        .find(|item| item.id == item_id)
        .ok_or("Session item no longer exists.")?;
    if item.target.value().is_empty() {
        return Err("Choose a local resource for this item.".into());
    }
    match item.target {
        SessionTarget::InstalledApp { value } => super::open_installed_app(app, state, value),
        SessionTarget::File {
            value,
            app: preferred,
        } => {
            if !Path::new(&value).is_file() {
                return Err("File not found. Locate it and retry.".into());
            }
            if let Some(preferred) = preferred {
                let entry = state.store.list_projects().map_err(|e| e.to_string())?.into_iter()
                    .find(|entry| entry.id.as_str() == preferred && entry.origin_kind == benchport_core::OriginKind::InstalledApp)
                    .ok_or("Preferred application not found. Choose another app or use the system default.")?;
                super::validate_origin(Path::new(&entry.local_ref), &entry.origin_kind)?;
                #[cfg(target_os = "linux")]
                let mut command = {
                    let mut command = std::process::Command::new("gio");
                    command.args(["launch", &entry.local_ref]);
                    command
                };
                #[cfg(target_os = "macos")]
                let mut command = {
                    let mut command = std::process::Command::new("open");
                    command.args(["-a", &entry.local_ref]);
                    command
                };
                #[cfg(windows)]
                if !Path::new(&entry.local_ref)
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
                {
                    return Err("Select an application executable to pass a file. You can also use the system default.".into());
                }
                #[cfg(not(any(target_os = "linux", target_os = "macos")))]
                let mut command = std::process::Command::new(&entry.local_ref);
                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    command.creation_flags(0x08000000);
                }
                command
                    .arg(&value)
                    .spawn()
                    .map_err(|e| format!("Could not open with the selected app: {e}"))?;
                Ok(())
            } else {
                app.opener()
                    .open_path(value, None::<&str>)
                    .map_err(|e| e.to_string())
            }
        }
        SessionTarget::Folder { value } => {
            if !Path::new(&value).is_dir() {
                return Err("Folder not found. Locate it and retry.".into());
            }
            app.opener()
                .open_path(value, None::<&str>)
                .map_err(|e| e.to_string())
        }
        SessionTarget::Url { value } => app
            .opener()
            .open_url(web_url(&value)?.to_string(), None::<&str>)
            .map_err(|e| e.to_string()),
        SessionTarget::RunProfile { .. } => {
            Err("Start this item through the run supervisor.".into())
        }
    }
}

fn find_session(state: &super::AppState, id: &Id) -> Result<SavedSession, String> {
    state
        .store
        .sessions()
        .map_err(|e| e.to_string())?
        .into_iter()
        .find(|session| &session.id == id)
        .ok_or_else(|| "Session no longer exists.".into())
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PortableSession {
    kind: String,
    version: u32,
    name: String,
    category: String,
    items: Vec<SessionItem>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    hints: BTreeMap<String, Hint>,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Hint {
    relative: Option<String>,
    app: Option<String>,
    profile: Option<String>,
}

impl PortableSession {
    fn validate(&mut self) -> Result<(), String> {
        if self.kind != "benchport.session" || !matches!(self.version, 1 | 2) {
            return Err("Unsupported Benchport session format.".into());
        }
        validate_composition(&self.name, &self.category, &self.items)?;
        for item in &mut self.items {
            match &mut item.target {
                SessionTarget::Url { value } => {
                    let mut url = web_url(value)?;
                    url.set_query(None);
                    url.set_fragment(None);
                    *value = url.to_string();
                }
                target => target.unbound(),
            }
        }
        Ok(())
    }
}

#[tauri::command]
pub fn inspect_session_file(path: String) -> Result<PortableSession, String> {
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    if !file.metadata().map_err(|e| e.to_string())?.is_file() {
        return Err("Choose a session JSON file.".into());
    }
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > LIMIT {
        return Err("Choose a session JSON file below 256 KiB.".into());
    }
    let mut doc: PortableSession = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    doc.validate()?;
    Ok(doc)
}

#[tauri::command]
pub fn export_work_session(
    state: tauri::State<'_, super::AppState>,
    id: Id,
    path: String,
    include_links: bool,
    root: Option<String>,
) -> Result<(), String> {
    let session = find_session(&state, &id)?;
    let mut items = session.items;
    if !include_links {
        items.retain(|item| !matches!(item.target, SessionTarget::Url { .. }));
    }
    let mut hints = BTreeMap::new();
    if let Some(base) = root {
        let root = Path::new(&base).canonicalize().map_err(|e| e.to_string())?;
        let apps = state.store.list_projects().map_err(|e| e.to_string())?;
        let profiles = state
            .store
            .catalog_profiles(None)
            .map_err(|e| e.to_string())?;
        for item in &items {
            let mut hint = Hint::default();
            if matches!(
                item.target,
                SessionTarget::File { .. } | SessionTarget::Folder { .. }
            ) && !item.target.value().is_empty()
            {
                hint.relative =
                    Path::new(item.target.value())
                        .canonicalize()
                        .ok()
                        .and_then(|path| {
                            path.strip_prefix(&root)
                                .ok()
                                .map(|rel| rel.to_string_lossy().replace('\\', "/"))
                        });
            }
            let app = match &item.target {
                SessionTarget::InstalledApp { value } => Some(value),
                SessionTarget::File { app, .. } => app.as_ref(),
                _ => None,
            };
            hint.app = apps
                .iter()
                .find(|p| Some(p.id.as_str()) == app.map(String::as_str))
                .map(|p| p.name.clone());
            if let SessionTarget::RunProfile { value } = &item.target {
                hint.profile = profiles
                    .iter()
                    .find(|p| p.id.as_str() == value)
                    .map(|p| p.name.clone());
            }
            if hint.relative.is_some() || hint.app.is_some() || hint.profile.is_some() {
                hints.insert(item.id.to_string(), hint);
            }
        }
    }
    let mut doc = PortableSession {
        kind: "benchport.session".into(),
        version: if hints.is_empty() { 1 } else { 2 },
        hints,
        name: session.name,
        category: session.category,
        items,
    };
    doc.validate()?;
    let bytes = serde_json::to_vec_pretty(&doc).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > LIMIT {
        return Err("The session exceeds the portable file size limit.".into());
    }
    let path = Path::new(&path);
    let parent = path.parent().ok_or("Choose a file location.")?;
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    use std::io::Write;
    file.write_all(&bytes).map_err(|e| e.to_string())?;
    file.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn resolve_session_root(
    root: String,
    paths: BTreeMap<String, String>,
) -> Result<BTreeMap<String, String>, String> {
    let base = Path::new(&root).canonicalize().map_err(|e| e.to_string())?;
    if !base.is_dir() || paths.len() > 100 {
        return Err("Choose a folder and at most 100 items.".into());
    }
    let mut result = BTreeMap::new();
    for (id, relative) in paths {
        if Path::new(&relative)
            .components()
            .any(|c| !matches!(c, std::path::Component::Normal(_)))
        {
            continue;
        }
        if let Ok(path) = base.join(relative).canonicalize() {
            if path.starts_with(&base) {
                result.insert(id, path.to_string_lossy().into_owned());
            }
        }
    }
    Ok(result)
}

#[tauri::command]
pub async fn session_checks(
    state: tauri::State<'_, super::AppState>,
    id: Id,
) -> Result<BTreeMap<String, String>, String> {
    let session = find_session(&state, &id)?;
    let apps = state.store.list_projects().map_err(|e| e.to_string())?;
    let profiles = state
        .store
        .catalog_profiles(None)
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let app_ok = |id: &str| {
            apps.iter().any(|app| {
                app.id.as_str() == id
                    && app.origin_kind == benchport_core::OriginKind::InstalledApp
                    && super::validate_origin(Path::new(&app.local_ref), &app.origin_kind).is_ok()
            })
        };
        let mut missing = BTreeMap::new();
        for item in &session.items {
            let ready = match &item.target {
                SessionTarget::InstalledApp { value } => app_ok(value),
                SessionTarget::File { value, app } => {
                    Path::new(value).is_file() && app.as_deref().is_none_or(app_ok)
                }
                SessionTarget::Folder { value } => Path::new(value).is_dir(),
                SessionTarget::Url { value } => web_url(value).is_ok(),
                SessionTarget::RunProfile { value } => profiles
                    .iter()
                    .any(|p| p.id.as_str() == value && Path::new(&p.dir).is_dir()),
            };
            if !ready {
                missing.insert(
                    item.id.to_string(),
                    "Locate resource or update its binding".to_owned(),
                );
            }
        }
        for item in &session.items {
            if let Some(provider) = &item.waits_for {
                let check = session
                    .items
                    .iter()
                    .find(|i| &i.id == provider)
                    .and_then(|i| profiles.iter().find(|p| p.id.as_str() == i.target.value()))
                    .and_then(|p| p.readiness.as_ref());
                if check.is_none() || missing.contains_key(provider.as_str()) {
                    missing.insert(item.id.to_string(), "Check provider and readiness".into());
                }
            }
        }
        missing
    })
    .await
    .map_err(|e| e.to_string())
}

#[test]
fn portable_paths_cannot_leave_selected_root() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join("media")).unwrap();
    let paths = BTreeMap::from([("ok".into(), "media".into()), ("no".into(), "..".into())]);
    let resolved = resolve_session_root(dir.path().to_string_lossy().into_owned(), paths).unwrap();
    assert!(resolved.contains_key("ok"));
    assert_eq!(resolved.len(), 1);
}
