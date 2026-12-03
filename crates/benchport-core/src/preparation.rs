use crate::{
    Id, ProcState, RunProfile, SpawnSpec, Step, StepCondition, Store, StoreError, Supervisor,
};
use rusqlite::{params, OptionalExtension};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::Read;
use std::path::{Component, Path};
use std::time::{Duration, Instant};

pub fn verify_step(step: &Step) -> Result<(), String> {
    if step.command.trim().is_empty() {
        return Err("Each preparation step needs an executable.".into());
    }
    if step.condition == StepCondition::FileChanged && step.files.is_empty() {
        return Err("A file-change step needs at least one input path.".into());
    }
    for file in &step.files {
        let path = Path::new(file);
        if file.is_empty()
            || !path
                .components()
                .all(|part| matches!(part, Component::Normal(_) | Component::CurDir))
        {
            return Err("Preparation inputs must be relative to the profile folder.".into());
        }
    }
    Ok(())
}

fn fingerprint(step: &Step, directory: &str) -> Result<String, String> {
    let root = Path::new(directory)
        .canonicalize()
        .map_err(|error| error.to_string())?;
    let mut hasher = DefaultHasher::new();
    step.command.hash(&mut hasher);
    step.args.hash(&mut hasher);
    for name in &step.files {
        name.hash(&mut hasher);
        let path = root.join(name);
        let resolved = match path.canonicalize() {
            Ok(path) => path,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                false.hash(&mut hasher);
                continue;
            }
            Err(error) => return Err(error.to_string()),
        };
        if !resolved.starts_with(&root) || !resolved.is_file() {
            return Err(format!(
                "Preparation input is not a file in the profile folder: {name}"
            ));
        }
        true.hash(&mut hasher);
        let mut file = std::fs::File::open(resolved).map_err(|error| error.to_string())?;
        let mut contents = [0; 8192];
        let mut read = 0;
        loop {
            let bytes = file
                .read(&mut contents)
                .map_err(|error| error.to_string())?;
            if bytes == 0 {
                break;
            }
            read += bytes;
            if read > 128 * 1024 * 1024 {
                return Err(format!("Preparation input exceeds 128 MiB: {name}"));
            }
            hasher.write(&contents[..bytes]);
        }
    }
    Ok(format!("{:016x}", hasher.finish()))
}

#[derive(Debug, PartialEq, Eq)]
pub enum StepDecision {
    Run { signature: String },
    Skip,
}

pub fn decide(
    profile: &RunProfile,
    step: &Step,
    store: &Store,
    previous: bool,
    skip_optional: bool,
) -> Result<StepDecision, String> {
    verify_step(step)?;
    if !step.required && skip_optional {
        return Ok(StepDecision::Skip);
    }
    let signature = if step.condition == StepCondition::FileChanged {
        fingerprint(step, &profile.dir)?
    } else {
        profile.revision.to_string()
    };
    let cached =
        cached_signature(store, &profile.id, &step.id).map_err(|error| error.to_string())?;
    let should_run = match step.condition {
        StepCondition::Always => true,
        StepCondition::PreviousSucceeded => previous,
        StepCondition::FirstRun | StepCondition::FileChanged => {
            cached.as_deref() != Some(&signature)
        }
    };
    Ok(if should_run {
        StepDecision::Run { signature }
    } else {
        StepDecision::Skip
    })
}

fn cached_signature(store: &Store, profile: &Id, step: &Id) -> Result<Option<String>, StoreError> {
    Ok(store
        .history_conn()
        .query_row(
            "SELECT signature FROM step_success WHERE profile_id = ?1 AND step_id = ?2",
            params![profile.as_str(), step.as_str()],
            |row| row.get(0),
        )
        .optional()?)
}

pub fn invalidate(store: &Store, profile: &Id, step: &Id) -> Result<(), StoreError> {
    store.history_conn().execute(
        "DELETE FROM step_success WHERE profile_id = ?1 AND step_id = ?2",
        params![profile.as_str(), step.as_str()],
    )?;
    Ok(())
}

pub fn record_success(
    store: &Store,
    profile: &Id,
    step: &Id,
    signature: &str,
) -> Result<(), StoreError> {
    store.history_conn().execute(
        "INSERT INTO step_success(profile_id, step_id, signature) VALUES(?1, ?2, ?3)
         ON CONFLICT(profile_id, step_id) DO UPDATE SET signature = excluded.signature",
        params![profile.as_str(), step.as_str(), signature],
    )?;
    Ok(())
}

pub fn run_step(
    supervisor: &Supervisor,
    profile: &RunProfile,
    step: &Step,
) -> Result<(ProcState, String, bool), String> {
    let id = supervisor
        .start(SpawnSpec {
            command: step.command.clone(),
            args: step.args.clone(),
            cwd: profile.dir.clone(),
            env: profile.env.clone(),
            rows: 28,
            cols: 100,
        })
        .map_err(|error| error.to_string())?;
    let started = Instant::now();
    let state = loop {
        if let Some(state) = supervisor.state(&id) {
            if !matches!(state, ProcState::Starting | ProcState::Running) {
                break state;
            }
        }
        if started.elapsed() > Duration::from_secs(900) {
            let _ = supervisor.stop(&id);
            break ProcState::Failed { code: None };
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    std::thread::sleep(Duration::from_millis(75));
    let (events, gap) = supervisor.replay_from(&id, 0).unwrap_or_default();
    supervisor.forget_finished(&id);
    Ok((
        state,
        events.into_iter().map(|event| event.text).collect(),
        gap,
    ))
}
