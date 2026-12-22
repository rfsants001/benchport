//! A launch keeps the original definition even if the saved session changes.
//! Handles and window labels never come from the renderer.
use super::{
    work_sessions::{find_session, open_external, web_url},
    AppState,
};
use benchport_core::{
    sessions::{SavedSession, SessionTarget},
    Id,
};
use parking_lot::Mutex;
use serde::Serialize;
use std::{collections::HashMap, sync::Arc};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};

#[cfg(windows)]
#[path = "live_windows.rs"]
mod windows;

#[derive(Clone, Default)]
pub(super) struct Registry(Arc<Mutex<HashMap<Id, Launch>>>);

struct Launch {
    snapshot: SavedSession,
    resources: HashMap<Id, Resource>,
}

enum Resource {
    Link(String),
    #[cfg(windows)]
    App(windows::Instance),
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    launch_id: Id,
    item_id: Id,
    kind: &'static str,
    source: Option<String>,
}

impl Resource {
    fn root(&self) -> Option<(String, u32)> {
        match self {
            #[cfg(windows)]
            Self::App(instance) => instance.root(),
            Self::Link(_) => None,
        }
    }
    fn kind(&mut self, app: &AppHandle) -> &'static str {
        match self {
            Self::Link(label) => {
                if app.get_webview_window(label).is_some() {
                    "link"
                } else {
                    "closed"
                }
            }
            #[cfg(windows)]
            Self::App(instance) => instance.kind(),
        }
    }
}

impl Registry {
    pub(super) fn roots(&self) -> Vec<(String, Vec<u32>)> {
        self.0
            .lock()
            .values()
            .flat_map(|s| s.resources.values())
            .filter_map(Resource::root)
            .map(|(name, pid)| (name, vec![pid]))
            .collect()
    }

    pub(super) fn contains(&self, source: &str, roots: &[u32]) -> bool {
        self.0
            .lock()
            .values()
            .flat_map(|s| s.resources.values())
            .filter_map(Resource::root)
            .any(|(key, pid)| key == source && roots == [pid])
    }
}

#[tauri::command]
pub fn begin_session(state: State<'_, AppState>, session_id: Id) -> Result<Id, String> {
    let snapshot = find_session(&state, &session_id)?;
    let id = Id::new();
    state.live.0.lock().insert(
        id.clone(),
        Launch {
            snapshot,
            resources: HashMap::new(),
        },
    );
    Ok(id)
}

fn allowed(url: &tauri::Url) -> bool {
    web_url(url.as_str()).is_ok()
        && !matches!(url.host_str(), Some("tauri.localhost" | "ipc.localhost"))
}

fn managed_link(app: &AppHandle, value: &str) -> Result<Resource, String> {
    let url = web_url(value)?;
    if !allowed(&url) {
        return Err("Invalid session link.".into());
    }
    let label = format!("session-link-{}", Id::new());
    WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url))
        .title("Benchport")
        .inner_size(1080., 760.)
        .incognito(true)
        .on_navigation(allowed)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(Resource::Link(label))
}

#[tauri::command]
pub async fn open_session_item(
    app: AppHandle,
    state: State<'_, AppState>,
    launch_id: Id,
    item_id: Id,
) -> Result<Status, String> {
    let item = {
        let mut launches = state.live.0.lock();
        let entry = launches
            .get_mut(&launch_id)
            .ok_or("Session is no longer active.")?;
        if let Some(previous) = entry.resources.get_mut(&item_id) {
            if !matches!(previous.kind(&app), "closed" | "external") {
                return Err("Close this item before reopening it.".into());
            }
        }
        entry.resources.remove(&item_id);
        entry
            .snapshot
            .items
            .iter()
            .find(|i| i.id == item_id)
            .cloned()
            .ok_or("Session item no longer exists.")?
    };
    if item.target.value().is_empty() {
        return Err("Choose a local resource for this item.".into());
    }
    let owned = match &item.target {
        SessionTarget::Url {
            value,
            managed: true,
        } => Some(managed_link(&app, value)?),
        #[cfg(windows)]
        SessionTarget::InstalledApp { value } => {
            windows::open(&state, value, None)?.map(Resource::App)
        }
        #[cfg(windows)]
        SessionTarget::File {
            value,
            app: Some(id),
        } => windows::open(&state, id, Some(value))?.map(Resource::App),
        _ => {
            open_external(state.clone(), item)?;
            None
        }
    };
    let mut status = Status {
        launch_id: launch_id.clone(),
        item_id: item_id.clone(),
        kind: "external",
        source: None,
    };
    if let Some(mut owned) = owned {
        status.kind = owned.kind(&app);
        status.source = owned.root().map(|(source, _)| source);
        state
            .live
            .0
            .lock()
            .get_mut(&launch_id)
            .ok_or("Session is no longer active.")?
            .resources
            .insert(item_id, owned);
    }
    Ok(status)
}

#[tauri::command]
pub async fn session_resources(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<Status>, String> {
    let mut out = Vec::new();
    for (launch_id, entry) in state.live.0.lock().iter_mut() {
        for (item_id, resource) in &mut entry.resources {
            out.push(Status {
                launch_id: launch_id.clone(),
                item_id: item_id.clone(),
                kind: resource.kind(&app),
                source: resource.root().map(|(k, _)| k),
            });
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn control_session_item(
    app: AppHandle,
    state: State<'_, AppState>,
    launch_id: Id,
    item_id: Id,
    action: String,
) -> Result<(), String> {
    let label = {
        let mut launches = state.live.0.lock();
        let entry = launches
            .get_mut(&launch_id)
            .ok_or("Session is no longer active.")?;
        if action == "detach" {
            entry.resources.remove(&item_id);
            return Ok(());
        }
        match entry
            .resources
            .get_mut(&item_id)
            .ok_or("Session item no longer exists.")?
        {
            Resource::Link(label) => label.clone(),
            #[cfg(windows)]
            Resource::App(instance) => return instance.control(&action),
        }
    };
    if let Some(window) = app.get_webview_window(&label) {
        match action.as_str() {
            "focus" => {
                let _ = window.unminimize();
                window.set_focus()
            }
            "close" => window.close(),
            _ => return Err("Unsupported action.".into()),
        }
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn end_session(state: State<'_, AppState>, launch_id: Id) {
    // Dropping a reference never terminates a process or closes an external document.
    state.live.0.lock().remove(&launch_id);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn isolated_links_are_web_only() {
        for url in ["https://example.org/", "http://localhost:5173"] {
            assert!(allowed(&tauri::Url::parse(url).unwrap()));
        }
        for url in [
            "https://user:pass@example.org",
            "file:///home",
            "tauri://localhost",
            "http://tauri.localhost/",
            "http://ipc.localhost/",
        ] {
            assert!(!allowed(&tauri::Url::parse(url).unwrap()));
        }
    }

    #[test]
    fn old_links_remain_external_and_managed_links_round_trip() {
        let old = serde_json::json!({"kind":"url","value":"https://example.org/"});
        let target: SessionTarget = serde_json::from_value(old.clone()).unwrap();
        assert!(matches!(&target, SessionTarget::Url { managed: false, .. }));
        assert_eq!(serde_json::to_value(target).unwrap(), old);
        let mut managed = old;
        managed["managed"] = true.into();
        let target: SessionTarget = serde_json::from_value(managed.clone()).unwrap();
        assert!(matches!(&target, SessionTarget::Url { managed: true, .. }));
        assert_eq!(serde_json::to_value(target).unwrap(), managed);
    }
}
