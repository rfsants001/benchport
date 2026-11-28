//! Per-process resource sampling (SDD §2.3, T07/P06/P12).
//!
//! Samples CPU and memory for a managed process **tree** (the spawned process
//! plus its descendants) so a dev server that forks workers is accounted for.
//! A sample is marked `available: false` when the process is gone, so the UI
//! can tell "no data" apart from a real zero.

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use sysinfo::{Pid, ProcessesToUpdate, System};

/// One resource reading for a process tree.
#[derive(Clone, Debug, Serialize)]
pub struct Sample {
    pub pid: Option<u32>,
    /// Summed CPU usage across the tree, in percent (may exceed 100 on multiple
    /// cores). Document the base when displaying (T07).
    pub cpu_percent: f32,
    /// Summed resident memory across the tree, in bytes.
    pub mem_bytes: u64,
    /// False when the tree could not be observed (missing, not zero).
    pub available: bool,
}

impl Sample {
    fn unavailable(pid: u32) -> Self {
        Sample {
            pid: Some(pid),
            cpu_percent: 0.0,
            mem_bytes: 0,
            available: false,
        }
    }
}

/// Holds a persistent `System` so CPU deltas are meaningful across samples.
pub struct Sampler {
    sys: System,
}

impl Default for Sampler {
    fn default() -> Self {
        Self::new()
    }
}

impl Sampler {
    pub fn new() -> Self {
        Sampler { sys: System::new() }
    }

    /// Sample the tree rooted at `root_pid`. Call repeatedly (≈1 Hz) on the same
    /// `Sampler` for accurate CPU; the first reading after a process starts may
    /// report 0% CPU by construction.
    pub fn sample_tree(&mut self, root_pid: u32) -> Sample {
        self.sys.refresh_processes(ProcessesToUpdate::All, true);
        let root = Pid::from_u32(root_pid);
        if self.sys.process(root).is_none() {
            return Sample::unavailable(root_pid);
        }

        // Map each process to its direct children so we can walk the subtree.
        let mut children: HashMap<Pid, Vec<Pid>> = HashMap::new();
        for (pid, proc_) in self.sys.processes() {
            if let Some(parent) = proc_.parent() {
                children.entry(parent).or_default().push(*pid);
            }
        }

        let mut stack = vec![root];
        let mut seen: HashSet<Pid> = HashSet::new();
        let mut cpu = 0.0f32;
        let mut mem = 0u64;
        while let Some(pid) = stack.pop() {
            if !seen.insert(pid) {
                continue;
            }
            if let Some(p) = self.sys.process(pid) {
                cpu += p.cpu_usage();
                mem += p.memory();
            }
            if let Some(ch) = children.get(&pid) {
                stack.extend(ch.iter().copied());
            }
        }

        Sample {
            pid: Some(root_pid),
            cpu_percent: cpu,
            mem_bytes: mem,
            available: true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn current_process_tree_has_memory() {
        let mut sampler = Sampler::new();
        let pid = std::process::id();
        let s = sampler.sample_tree(pid);
        assert!(s.available, "the running test process must be observable");
        assert!(s.mem_bytes > 0, "a live process reports non-zero memory");
        assert!(s.cpu_percent >= 0.0);
    }

    #[test]
    fn missing_pid_is_unavailable_not_zero() {
        let mut sampler = Sampler::new();
        // A pid that is extremely unlikely to exist.
        let s = sampler.sample_tree(4_294_967_000);
        assert!(
            !s.available,
            "a missing process is 'unavailable', distinct from zero"
        );
    }
}
