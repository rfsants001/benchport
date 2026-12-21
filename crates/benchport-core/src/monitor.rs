//! Only expose process trees belonging to the catalog. Process names, arguments
//! and paths never leave the sampler. Matching on a basename is ambiguous.
use crate::{OriginKind, Project, Sample, Sampler};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
};

#[derive(Clone, Serialize)]
pub struct Reading {
    pid: u32,
    cpu: f32,
    bytes: u64,
}

#[derive(Default, Serialize)]
pub struct Tree {
    pub source: String,
    pub guest: Option<String>,
    pub roots: Vec<u32>,
    pub readings: Vec<Reading>,
}

#[derive(Default)]
pub(crate) struct Graph {
    children: HashMap<u32, Vec<u32>>,
    data: HashMap<u32, Reading>,
}

impl Graph {
    fn add(&mut self, pid: u32, parent: u32, bytes: u64, cpu: f32) {
        if pid == 0 || !cpu.is_finite() || cpu < 0.0 {
            return;
        }
        self.children.entry(parent).or_default().push(pid);
        self.data.insert(pid, Reading { pid, bytes, cpu });
    }
    pub(crate) fn guest(output: &str) -> Self {
        let mut graph = Self::default();
        for line in output.lines() {
            let mut fields = line.split_whitespace();
            let mut next = || fields.next().unwrap_or_default();
            if let (Ok(pid), Ok(parent), Ok(kib), Ok(cpu)) = (
                next().parse(),
                next().parse(),
                next().parse::<u64>(),
                next().parse(),
            ) {
                graph.add(pid, parent, kib.saturating_mul(1024), cpu);
            }
        }
        graph
    }
    pub(crate) fn host(sys: &sysinfo::System) -> Self {
        let mut graph = Self::default();
        for (pid, p) in sys.processes() {
            // The old parent PID may have been recycled (particularly on Windows).
            let parent = p
                .parent()
                .filter(|id| {
                    sys.process(*id)
                        .is_some_and(|a| a.start_time() <= p.start_time())
                })
                .map_or(0, |id| id.as_u32());
            graph.add(pid.as_u32(), parent, p.memory(), p.cpu_usage());
        }
        graph
    }
    pub(crate) fn collect(&self, roots: &[u32]) -> Vec<Reading> {
        let mut pending = roots.to_vec();
        let mut seen = HashSet::new();
        let mut readings = Vec::new();
        while let Some(id) = pending.pop() {
            if !seen.insert(id) {
                continue;
            }
            if let Some(row) = self.data.get(&id) {
                readings.push(row.clone());
                if let Some(kids) = self.children.get(&id) {
                    pending.extend_from_slice(kids)
                }
            }
        }
        readings
    }
    pub(crate) fn sample(&self, pid: u32) -> Sample {
        let mut sample = Sample::unavailable(pid);
        for row in self.collect(&[pid]) {
            sample.available = true;
            sample.cpu_percent += row.cpu;
            sample.mem_bytes = sample.mem_bytes.saturating_add(row.bytes);
        }
        sample
    }
}

#[cfg(windows)]
fn shortcut(path: &Path) -> Option<PathBuf> {
    use windows::{
        core::{Interface, HSTRING},
        Win32::{
            System::Com::*,
            UI::Shell::{IShellLinkW, ShellLink},
        },
    };
    // Read the registered link only. Never resolve interactively or execute it.
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { CoUninitialize() }
        }
    }
    // SAFETY: this worker initializes COM and releases both interfaces before
    // uninitializing it. The output buffer lives for the entire GetPath call.
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok().ok()?;
        let _guard = Apartment;
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
        let file: IPersistFile = link.cast().ok()?;
        file.Load(&HSTRING::from(path.as_os_str()), STGM_READ)
            .ok()?;
        let mut buf = vec![0u16; 32768];
        link.GetPath(&mut buf, std::ptr::null_mut(), 0).ok()?;
        let target =
            PathBuf::from(String::from_utf16(&buf[..buf.iter().position(|c| *c == 0)?]).ok()?);
        target.is_absolute().then_some(target)
    }
}

#[cfg(target_os = "linux")]
fn desktop(path: &Path) -> Option<PathBuf> {
    use std::io::Read;
    let mut data = String::new();
    std::fs::File::open(path)
        .ok()?
        .take(131072)
        .read_to_string(&mut data)
        .ok()?;
    let exec = data
        .split("[Desktop Entry]")
        .nth(1)?
        .split("\n[")
        .next()?
        .lines()
        .find_map(|l| l.strip_prefix("Exec="))?;
    let bin = if let Some(q) = exec.strip_prefix('"') {
        q.split_once('"')?.0
    } else {
        exec.split_whitespace().next()?
    };
    // Wrappers can represent many different applications.
    if matches!(
        Path::new(bin).file_name()?.to_str()?,
        "env"
            | "flatpak"
            | "snap"
            | "sh"
            | "bash"
            | "xdg-open"
            | "python"
            | "python3"
            | "java"
            | "node"
            | "electron"
    ) {
        return None;
    }
    if Path::new(bin).is_absolute() {
        return Some(bin.into());
    }
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|d| d.join(bin))
        .find(|p| p.is_file())
}

fn executable(project: &Project) -> Option<PathBuf> {
    let path = Path::new(&project.local_ref);
    if project.origin_kind == OriginKind::Folder || !path.is_absolute() {
        return None;
    }
    if project.origin_kind == OriginKind::InstalledApp {
        #[cfg(windows)]
        if path
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case("lnk"))
        {
            return shortcut(path);
        }
        #[cfg(target_os = "linux")]
        return desktop(path);
        #[cfg(target_os = "macos")]
        return Some(path.join("Contents/MacOS"));
    }
    Some(path.to_owned())
}

fn key(path: &Path) -> PathBuf {
    #[cfg(windows)]
    return PathBuf::from(
        path.to_string_lossy()
            .trim_start_matches(r"\\?\")
            .to_lowercase(),
    );
    #[cfg(not(windows))]
    path.to_owned()
}

pub(crate) fn targets(projects: &[Project]) -> Vec<(String, PathBuf)> {
    projects
        .iter()
        .filter_map(|p| {
            let path = executable(p)?;
            #[cfg(not(windows))]
            let path = path.canonicalize().ok()?;
            Some((format!("app:{}", p.id), key(&path)))
        })
        .collect()
}

impl Sampler {
    pub(crate) fn snapshot(
        &mut self,
        mut roots: Vec<(String, Vec<u32>)>,
        targets: Vec<(String, PathBuf)>,
    ) -> Vec<Tree> {
        self.refresh();
        let graph = Graph::host(&self.sys);
        let mut by_path = HashMap::<PathBuf, Vec<u32>>::new();
        for (pid, proc) in self.sys.processes() {
            if let Some(path) = proc.exe() {
                by_path.entry(key(path)).or_default().push(pid.as_u32());
                #[cfg(target_os = "macos")]
                if let Some(dir) = path.parent() {
                    by_path.entry(key(dir)).or_default().push(pid.as_u32());
                }
            }
        }
        for (source, path) in targets {
            roots.push((source, by_path.get(&path).cloned().unwrap_or_default()));
        }
        roots
            .into_iter()
            .map(|(source, roots)| Tree {
                readings: graph.collect(&roots),
                source,
                roots,
                guest: None,
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn overlap_cycles_missing_and_malformed_rows() {
        let g = Graph::guest("1 3 1 50\n2 1 2 80\n3 2 3 100\nbad row\n4 0 200 80\n5 1 1 NaN");
        assert_eq!(g.collect(&[1, 2, 1]).len(), 3);
        assert_eq!(g.sample(1).mem_bytes, 6144);
        assert_eq!(g.sample(1).cpu_percent, 230.0);
        assert!(!g.sample(777).available);
    }
    #[test]
    fn executable_identity_matches_only_registered_paths() {
        let me = std::env::current_exe().unwrap();
        let mut sampler = Sampler::new();
        let rows = sampler.snapshot(
            vec![],
            vec![
                ("own".into(), key(&me)),
                (
                    "other".into(),
                    key(&me.with_file_name("nonexistent-benchport-app")),
                ),
            ],
        );
        assert!(rows[0].roots.contains(&std::process::id()));
        assert!(rows[1].readings.is_empty());
    }
}
