//! Domain entities (see docs/v1/04-dominio-contratos.md and SDD §3).
//!
//! Field names are conceptual; the invariants matter more than the exact
//! representation. Only a [`Dependency`] imposes waiting — group membership and
//! session inclusion express organization and intent, not ordering.

use crate::id::Id;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// How a project's origin was registered (P01).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OriginKind {
    /// A project folder on disk.
    Folder,
    /// An installed application resolved by the OS.
    InstalledApp,
    /// A portable executable pointed at directly.
    Portable,
}

/// A catalog entry. Identity survives renames and folder moves (T01).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Project {
    pub id: Id,
    pub origin_kind: OriginKind,
    /// Local path or app/executable reference. Repaired via `Locate folder`
    /// without changing `id`.
    pub local_ref: String,
    pub name: String,
    pub icon: Option<String>,
}

/// A group organizes the library (P03). Membership is many-to-many and does not
/// affect a project's state — the same project in two groups has one state.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Group {
    pub id: Id,
    pub name: String,
    /// Optional accent color for the group (hex).
    pub color: Option<String>,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub parent: Option<Id>,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub position: i64,
    #[serde(default)]
    pub favorite_session: Option<Id>,
}

impl Group {
    pub fn new(name: impl Into<String>, color: Option<String>) -> Self {
        Group {
            id: Id::new(),
            name: name.into(),
            color,
            description: String::new(),
            icon: String::new(),
            parent: None,
            pinned: false,
            position: 0,
            favorite_session: None,
        }
    }
}

/// A way to run a project. A project may have several profiles (Develop, Test,
/// Preview build) in the same folder (P04).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RunProfile {
    pub id: Id,
    pub project_id: Id,
    /// Human name, e.g. "Develop", "Test", "Preview build".
    pub name: String,
    /// Monotonic revision; the launched attempt keeps the revision it used.
    pub revision: u32,
    /// Working directory resolved on the host.
    pub dir: String,
    /// Executable or command.
    pub command: String,
    pub args: Vec<String>,
    /// Environment overrides for this profile (values may be marked secret and
    /// are redacted in snapshots/comparisons — see SDD §7).
    pub env: BTreeMap<String, String>,
    /// Ordered preparation/build/start steps.
    pub steps: Vec<Step>,
    #[serde(default)]
    pub readiness: Option<crate::Readiness>,
}

/// When a step runs (P05).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StepCondition {
    /// Every run.
    Always,
    /// Only the first time this profile runs.
    FirstRun,
    /// When a watched file or lockfile changed.
    FileChanged,
    /// Only if the previous step succeeded.
    PreviousSucceeded,
}

/// A single step with stable id, position and whether it is required (P05).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Step {
    pub id: Id,
    pub position: u32,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub files: Vec<String>,
    pub condition: StepCondition,
    pub required: bool,
}

/// A consumer→provider edge: the provider must satisfy `condition` first (P08).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Dependency {
    pub consumer_profile: Id,
    pub provider_profile: Id,
    /// e.g. health check, port open, successful exit.
    pub condition: String,
}

impl Project {
    pub fn new(
        origin_kind: OriginKind,
        local_ref: impl Into<String>,
        name: impl Into<String>,
    ) -> Self {
        Project {
            id: Id::new(),
            origin_kind,
            local_ref: local_ref.into(),
            name: name.into(),
            icon: None,
        }
    }
}

impl RunProfile {
    /// Create a profile with no extra steps and revision 1.
    pub fn new(
        project_id: Id,
        name: impl Into<String>,
        dir: impl Into<String>,
        command: impl Into<String>,
        args: Vec<String>,
    ) -> Self {
        RunProfile {
            id: Id::new(),
            project_id,
            name: name.into(),
            revision: 1,
            dir: dir.into(),
            command: command.into(),
            args,
            env: BTreeMap::new(),
            steps: Vec::new(),
            readiness: None,
        }
    }
}
