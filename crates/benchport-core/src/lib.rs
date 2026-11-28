//! Headless core for Benchport.
//!
//! This crate holds the parts of Benchport that do not depend on the desktop
//! shell (Tauri) or any GUI/system library, so they can be unit-tested on any
//! platform without a display server. The Tauri binary (`src-tauri`) wires
//! these modules to IPC, the window and the OS adapters.

pub mod compat;
pub mod domain;
pub mod id;
pub mod metrics;
pub mod persistence;
pub mod planner;
pub mod process;
pub mod supervisor;

pub use compat::CompatKey;
pub use domain::OriginKind;
pub use domain::{Dependency, Group, Project, RunProfile, Step, StepCondition};
pub use id::Id;
pub use metrics::{Sample, Sampler};
pub use persistence::{Store, StoreError};
pub use planner::{build_plan, PlanError, PlanStep, StepAction};
pub use process::{ManagedProcess, OutputEvent, ProcError, ProcState, SpawnSpec};
pub use supervisor::{OutputSink, Supervisor};
