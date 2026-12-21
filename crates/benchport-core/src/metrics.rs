//! Per-process resource sampling (SDD §2.3, T07/P06/P12).
//!
//! Samples CPU and memory for a managed process **tree** (the spawned process
//! plus its descendants) so a dev server that forks workers is accounted for.
//! A sample is marked `available: false` when the process is gone, so the UI
//! can tell "no data" apart from a real zero.

use serde::Serialize;
use sysinfo::{ProcessesToUpdate, System};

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
    pub(crate) fn unavailable(pid: u32) -> Self {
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
    pub(crate) sys: System,
    refreshed: Option<std::time::Instant>,
}

impl Default for Sampler {
    fn default() -> Self {
        Self::new()
    }
}

impl Sampler {
    pub fn new() -> Self {
        Sampler {
            sys: System::new(),
            refreshed: None,
        }
    }

    /// Sample the tree rooted at `root_pid`. Call repeatedly (≈1 Hz) on the same
    /// `Sampler` for accurate CPU; the first reading after a process starts may
    /// report 0% CPU by construction.
    pub(crate) fn refresh(&mut self) {
        if self
            .refreshed
            .is_none_or(|at| at.elapsed() >= std::time::Duration::from_millis(250))
        {
            self.sys.refresh_processes(ProcessesToUpdate::All, true);
            self.refreshed = Some(std::time::Instant::now());
        }
    }

    pub fn sample_tree(&mut self, root_pid: u32) -> Sample {
        self.refresh();
        crate::monitor::Graph::host(&self.sys).sample(root_pid)
    }
}

/// procps reports CPU averaged over each guest process lifetime.
pub fn linux_tree(project: &crate::wsl::Project, pid: u32) -> Option<Sample> {
    let sample = guest_graph(project)?.sample(pid);
    sample.available.then_some(sample)
}

pub(crate) fn guest_graph(project: &crate::wsl::Project) -> Option<crate::monitor::Graph> {
    let mut cmd = std::process::Command::new(project.executable());
    cmd.args([
        "--distribution",
        &project.distro,
        "--exec",
        "/usr/bin/env",
        "LC_ALL=C",
        "ps",
        "-e",
        "-o",
        "pid=,ppid=,rss=,pcpu=",
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let output =
        crate::runtime::bounded_output(cmd, std::time::Duration::from_secs(3), 1024 * 1024)?;
    Some(crate::monitor::Graph::guest(&output))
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
    fn sums_linux_children_without_including_windows_or_siblings() {
        let ps = "21 1 100 1.5\n22 21 90 3.0\n23 1 125 2.1";
        let graph = crate::monitor::Graph::guest(ps);
        let sample = graph.sample(21);
        assert_eq!(sample.mem_bytes, 190 * 1024);
        assert_eq!(sample.cpu_percent, 4.5);
        assert!(!graph.sample(99).available);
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
