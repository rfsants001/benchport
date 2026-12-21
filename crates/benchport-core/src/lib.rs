//! Headless core for Benchport.
//!
//! This crate holds the parts of Benchport that do not depend on the desktop
//! shell (Tauri) or any GUI/system library, so they can be unit-tested on any
//! platform without a display server. The Tauri binary (`src-tauri`) wires
//! these modules to IPC, the window and the OS adapters.

pub mod compat;
pub mod discovery;
pub mod domain;
pub mod history;
pub mod id;
pub mod metrics;
pub mod monitor;
pub mod persistence;
pub mod planner;
pub mod preparation;
pub mod process;
pub mod readiness;
pub mod recipe;
pub mod runtime;
pub mod runtime_recipe;
pub mod runtime_setup;
pub mod sessions;
pub mod supervisor;

pub use compat::CompatKey;
pub use domain::OriginKind;
pub use domain::{Dependency, Group, Project, RunProfile, Step, StepCondition};
pub use history::{Attempt, History};
pub use id::Id;
pub use metrics::{Sample, Sampler};
pub use persistence::{Store, StoreError};
pub use planner::{build_plan, PlanError, PlanStep, StepAction};
pub use process::{ManagedProcess, OutputEvent, ProcError, ProcState, SpawnSpec};
pub use readiness::Readiness;
pub use supervisor::{OutputSink, Supervisor};

pub mod wsl;
