//! The supervisor owns every process Benchport starts (SDD §4.2).
//!
//! It serializes start/stop/restart per target, hands each process a shared
//! output sink (so the shell can forward chunks to the UI tagged with the run
//! id), and keeps ownership so a restart replaces the process under a stable
//! target id while the terminal tab stays put.

use crate::id::Id;
use crate::metrics::{Sample, Sampler};
use crate::process::{ManagedProcess, OutputEvent, ProcError, ProcState, SpawnSpec};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::Arc;

/// Callback invoked for every output chunk, tagged with the run it came from.
pub type OutputSink = Arc<dyn Fn(Id, OutputEvent) + Send + Sync>;

struct Entry {
    process: ManagedProcess,
    spec: SpawnSpec,
}

/// Supervises all managed processes on the host.
pub struct Supervisor {
    entries: Mutex<HashMap<Id, Entry>>,
    sink: OutputSink,
    max_events: usize,
    sampler: Mutex<Sampler>,
}

impl Supervisor {
    pub fn new(sink: OutputSink, max_events: usize) -> Self {
        Supervisor {
            entries: Mutex::new(HashMap::new()),
            sink,
            max_events,
            sampler: Mutex::new(Sampler::new()),
        }
    }

    /// Sample CPU/memory for a run's process tree (T07/P06/P12). Returns `None`
    /// if the run id is unknown; an existing run with no observable process
    /// yields a sample marked unavailable.
    pub fn sample(&self, run_id: &Id) -> Option<Sample> {
        let (pid, guest, linux) = {
            let entries = self.entries.lock();
            let entry = entries.get(run_id)?;
            if !matches!(
                entry.process.state(),
                ProcState::Starting | ProcState::Running
            ) {
                return None;
            }
            (
                entry.process.pid(),
                crate::wsl::Project::for_directory(&entry.spec.cwd),
                entry.process.linux_pid(),
            )
        };
        if let Some(project) = guest {
            return crate::metrics::linux_tree(&project, linux?);
        }
        pid.map(|pid| self.sampler.lock().sample_tree(pid))
    }

    /// Start a process and return its run id.
    pub fn start(&self, spec: SpawnSpec) -> Result<Id, ProcError> {
        let run_id = Id::new();
        let process = self.spawn_entry(run_id.clone(), spec.clone())?;
        self.entries
            .lock()
            .insert(run_id.clone(), Entry { process, spec });
        Ok(run_id)
    }

    fn spawn_entry(&self, run_id: Id, spec: SpawnSpec) -> Result<ManagedProcess, ProcError> {
        let sink = Arc::clone(&self.sink);
        let id_for_cb = run_id.clone();
        ManagedProcess::spawn(spec, self.max_events, move |ev| {
            (sink)(id_for_cb.clone(), ev);
        })
    }

    /// Stop a run we own. Safe if the id is unknown or already stopped (T04).
    pub fn stop(&self, run_id: &Id) -> Result<(), ProcError> {
        let mut entries = self.entries.lock();
        if let Some(entry) = entries.get_mut(run_id) {
            entry.process.stop()?;
        }
        Ok(())
    }

    /// Restart the run under the same target id: stop the old process and spawn
    /// a fresh one with the same spec. Returns Ok even if the id was unknown.
    pub fn restart(&self, run_id: &Id) -> Result<(), ProcError> {
        let spec = {
            let mut entries = self.entries.lock();
            match entries.get_mut(run_id) {
                Some(entry) => {
                    entry.process.stop()?;
                    entry.spec.clone()
                }
                None => return Ok(()),
            }
        };
        let process = self.spawn_entry(run_id.clone(), spec.clone())?;
        self.entries
            .lock()
            .insert(run_id.clone(), Entry { process, spec });
        Ok(())
    }

    pub fn write_input(&self, run_id: &Id, data: &[u8]) -> Result<(), ProcError> {
        let mut entries = self.entries.lock();
        match entries.get_mut(run_id) {
            Some(entry) => entry.process.write_input(data),
            None => Err(ProcError::Io("unknown run".into())),
        }
    }

    pub fn resize(&self, run_id: &Id, rows: u16, cols: u16) -> Result<(), ProcError> {
        let entries = self.entries.lock();
        match entries.get(run_id) {
            Some(entry) => entry.process.resize(rows, cols),
            None => Err(ProcError::Io("unknown run".into())),
        }
    }

    pub fn state(&self, run_id: &Id) -> Option<ProcState> {
        self.entries.lock().get(run_id).map(|e| e.process.state())
    }

    /// Replay output after a cursor; second element flags a dropped-events gap.
    pub fn replay_from(&self, run_id: &Id, cursor: u64) -> Option<(Vec<OutputEvent>, bool)> {
        self.entries
            .lock()
            .get(run_id)
            .map(|e| e.process.replay_from(cursor))
    }

    pub fn forget_finished(&self, id: &Id) {
        let mut entries = self.entries.lock();
        if entries.get(id).is_some_and(|entry| {
            !matches!(
                entry.process.state(),
                ProcState::Starting | ProcState::Running
            )
        }) {
            entries.remove(id);
        }
    }

    /// Snapshot ownership under lock, then query the OS without blocking stop/restart.
    pub fn monitor(&self, projects: &[crate::Project]) -> Vec<crate::monitor::Tree> {
        self.monitor_with_roots(projects, Vec::new())
    }

    /// Extra roots must come from live native handles, never from a frontend PID.
    pub fn monitor_with_roots(
        &self,
        projects: &[crate::Project],
        mut native: Vec<(String, Vec<u32>)>,
    ) -> Vec<crate::monitor::Tree> {
        let mut guests = HashMap::<String, Vec<(String, u32)>>::new();
        {
            let entries = self.entries.lock();
            for (id, entry) in entries.iter() {
                if !matches!(entry.process.state(), ProcState::Running) {
                    continue;
                }
                let source = format!("run:{id}");
                if let Some(guest) = crate::wsl::Project::for_directory(&entry.spec.cwd) {
                    if let Some(pid) = entry.process.linux_pid() {
                        guests.entry(guest.distro).or_default().push((source, pid))
                    }
                } else if let Some(pid) = entry.process.pid() {
                    native.push((source, vec![pid]))
                }
            }
        }
        let targets = crate::monitor::targets(projects);
        let mut result = self.sampler.lock().snapshot(native, targets);
        for (distro, items) in guests {
            let project = crate::wsl::Project {
                distro: distro.clone(),
                directory: String::new(),
            };
            let graph = crate::metrics::guest_graph(&project).unwrap_or_default();
            for (source, pid) in items {
                result.push(crate::monitor::Tree {
                    source,
                    guest: Some(distro.clone()),
                    roots: vec![pid],
                    readings: graph.collect(&[pid]),
                });
            }
        }
        result
    }

    pub fn active_ids(&self) -> Vec<Id> {
        self.entries
            .lock()
            .iter()
            .filter(|(_, entry)| {
                matches!(
                    entry.process.state(),
                    ProcState::Starting | ProcState::Running
                )
            })
            .map(|(id, _)| id.clone())
            .collect()
    }

    /// Number of tracked runs (used by tray "N active" and tests).
    pub fn len(&self) -> usize {
        self.entries.lock().len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    use std::sync::mpsc;
    use std::time::Duration;

    fn sink_to(tx: mpsc::Sender<(Id, OutputEvent)>) -> OutputSink {
        Arc::new(move |id, ev| {
            let _ = tx.send((id, ev));
        })
    }

    /// Build a spec that runs `unix` under `sh -c` or `win` under `cmd /C`.
    fn shell_spec(unix: &str, win: &str) -> SpawnSpec {
        let (command, args) = if cfg!(windows) {
            ("cmd".to_string(), vec!["/C".to_string(), win.to_string()])
        } else {
            ("sh".to_string(), vec!["-c".to_string(), unix.to_string()])
        };
        SpawnSpec {
            command,
            args,
            cwd: std::env::temp_dir().to_string_lossy().to_string(),
            env: BTreeMap::new(),
            rows: 24,
            cols: 80,
        }
    }

    fn echo(text: &str) -> SpawnSpec {
        shell_spec(&format!("echo {text}"), &format!("echo {text}"))
    }

    fn long_running() -> SpawnSpec {
        shell_spec("sleep 30", "ping -n 31 127.0.0.1 >NUL")
    }

    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "Measures process-wide descriptors. Run alone with --test-threads=1."]
    fn release_100_panels() {
        use crate::history::{Attempt, History};
        use crate::persistence::Store;
        use std::{fs, time::Instant};
        let db = Store::open_in_memory().unwrap();
        let dir = std::env::temp_dir().join(Id::new().to_string());
        let history = History::open(dir.clone(), &db).unwrap();
        let sup = Supervisor::new(Arc::new(|_, _| {}), 100);
        let active = sup.start(long_running()).unwrap();
        let descriptors = || fs::read_dir("/proc/self/fd").unwrap().count();
        let before = descriptors();
        for _ in 0..100 {
            let attempt = Attempt::new(
                "p".into(),
                "Panel".into(),
                "Smoke".into(),
                "echo",
                "/tmp",
                &[],
            );
            history.start(&db, &attempt).unwrap();
            let id = sup.start(echo("done")).unwrap();
            let deadline = Instant::now() + Duration::from_secs(3);
            while matches!(
                sup.state(&id),
                Some(ProcState::Running | ProcState::Starting)
            ) {
                assert!(Instant::now() < deadline);
                std::thread::sleep(Duration::from_millis(5));
            }
            let status = sup.state(&id).unwrap();
            assert_eq!(status, ProcState::Completed { code: 0 });
            let (events, gap) = sup.replay_from(&id, 0).unwrap();
            history
                .finish(
                    &db,
                    &attempt.id,
                    &status,
                    events.into_iter().map(|ev| ev.text).collect(),
                    gap,
                    &[],
                )
                .unwrap();
            sup.forget_finished(&id);
            assert_eq!(sup.len(), 1);
        }
        assert_eq!(sup.state(&active), Some(ProcState::Running));
        let items = history.list(&db).unwrap();
        assert_eq!(items.len(), 100);
        assert!(history.output(&db, items[0].id.as_str()).unwrap().is_some());
        let deadline = Instant::now() + Duration::from_secs(2);
        while descriptors() > before && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        eprintln!(
            "FDs {before} → {} · {} history entries",
            descriptors(),
            items.len()
        );
        assert!(descriptors() <= before);
        sup.stop(&active).unwrap();
        sup.forget_finished(&active);
        assert!(sup.is_empty());
        drop(history);
        fs::remove_dir_all(dir).unwrap();
    }

    // Output-tagging is asserted on Unix. On Windows (ConPTY) output-text
    // capture is pending a hands-on experiment (SDD §6); the Windows variant
    // below asserts the run is started and tracked.
    #[cfg(unix)]
    #[test]
    fn start_tags_output_with_the_run_id() {
        let (tx, rx) = mpsc::channel();
        let sup = Supervisor::new(sink_to(tx), 1000);
        let id = sup.start(echo("tagged")).unwrap();

        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        let mut matched = false;
        while std::time::Instant::now() < deadline {
            if let Ok((rid, ev)) = rx.recv_timeout(Duration::from_millis(100)) {
                if rid == id && ev.text.contains("tagged") {
                    matched = true;
                    break;
                }
            }
        }
        assert!(matched, "output must be tagged with the originating run id");
    }

    #[cfg(windows)]
    #[test]
    fn start_returns_a_tracked_run() {
        let (tx, _rx) = mpsc::channel();
        let sup = Supervisor::new(sink_to(tx), 1000);
        let id = sup.start(echo("tagged")).unwrap();
        assert!(sup.state(&id).is_some(), "a started run must be tracked");
    }

    #[test]
    fn stop_is_safe_on_unknown_and_shared_targets() {
        let (tx, _rx) = mpsc::channel();
        let sup = Supervisor::new(sink_to(tx), 100);
        // Unknown id is a safe no-op.
        sup.stop(&Id::new()).unwrap();
        // Stopping one run does not touch another (A09 shared service spirit).
        let a = sup.start(long_running()).unwrap();
        let b = sup.start(long_running()).unwrap();
        std::thread::sleep(Duration::from_millis(150));
        sup.stop(&a).unwrap();
        assert_eq!(sup.state(&a), Some(ProcState::Stopped));
        assert_eq!(
            sup.state(&b),
            Some(ProcState::Running),
            "stopping A must leave B running"
        );
        sup.stop(&b).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn sample_reports_memory_for_a_running_process() {
        let (tx, _rx) = mpsc::channel();
        let sup = Supervisor::new(sink_to(tx), 100);
        let id = sup.start(long_running()).unwrap();
        std::thread::sleep(Duration::from_millis(150));
        let sample = sup.sample(&id).expect("known run yields a sample");
        assert!(sample.available, "a live process must be observable");
        assert!(sample.mem_bytes > 0, "a live process reports memory");
        // Unknown run id yields no sample at all.
        assert!(sup.sample(&Id::new()).is_none());
        sup.stop(&id).unwrap();
    }

    #[test]
    fn restart_keeps_the_target_id() {
        let (tx, _rx) = mpsc::channel();
        let sup = Supervisor::new(sink_to(tx), 100);
        let id = sup.start(long_running()).unwrap();
        std::thread::sleep(Duration::from_millis(100));
        sup.restart(&id).unwrap();
        // Same id still tracked and running after restart.
        assert_eq!(sup.state(&id), Some(ProcState::Running));
        sup.stop(&id).unwrap();
    }
}
