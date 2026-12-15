use std::{collections::BTreeMap, path::PathBuf, process::Command};

pub const RUNTIME_PATH: &str = "BENCHPORT_WSL_RUNTIME_PATH";
pub const SHELL: &str = "/bin/sh";

pub struct Project {
    pub distro: String,
    pub directory: String,
}

impl Project {
    pub fn for_directory(directory: &str) -> Option<Self> {
        #[cfg(windows)]
        return parse(directory);
        #[cfg(not(windows))]
        {
            let _ = directory;
            None
        }
    }

    pub fn executable(&self) -> PathBuf {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
        PathBuf::from(root).join("System32").join("wsl.exe")
    }

    pub fn arguments(&self, command: &str, args: &[String]) -> Vec<String> {
        self.launch_arguments(command, args, false)
    }
    pub fn launch_arguments(&self, command: &str, args: &[String], managed: bool) -> Vec<String> {
        let bootstrap = r#"script=$1
shift
PATH=$HOME/.local/bin:$HOME/.cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export PATH
case "$SHELL" in
    /bin/bash|/usr/bin/bash|/bin/zsh|/usr/bin/zsh) exec "$SHELL" -ic "$script" benchport "$@" ;;
    *) exec /bin/sh -c "$script" benchport "$@" ;;
esac"#;
        // Keep the executable and project arguments separate from shell code.
        let linux = r#"if [ -n "$BENCHPORT_WSL_PROFILE_PATH" ]; then
    PATH=$BENCHPORT_WSL_PROFILE_PATH
fi
if [ -n "$BENCHPORT_WSL_RUNTIME_PATH" ]; then
    PATH=$BENCHPORT_WSL_RUNTIME_PATH:$PATH
fi
export PATH
unset BENCHPORT_WSL_PROFILE_PATH BENCHPORT_WSL_RUNTIME_PATH
exec "$@""#;
        [
            "--distribution".into(),
            self.distro.clone(),
            "--cd".into(),
            self.directory.clone(),
            "--exec".into(),
            SHELL.into(),
            "-c".into(),
            bootstrap.into(),
            "benchport".into(),
            if managed {
                format!("printf '[Benchport Linux PID %s]\\n' \"$$\"\n{linux}")
            } else {
                linux.into()
            },
            command.into(),
        ]
        .into_iter()
        .chain(args.iter().cloned())
        .collect()
    }

    pub fn environment(&self, env: &BTreeMap<String, String>) -> BTreeMap<String, String> {
        let mut forwarded = BTreeMap::new();
        for (key, value) in env {
            if key.eq_ignore_ascii_case("PATH") {
                forwarded.insert("BENCHPORT_WSL_PROFILE_PATH".into(), value.clone());
            } else if !key.eq_ignore_ascii_case("WSLENV")
                && !key.eq_ignore_ascii_case("BENCHPORT_WSL_PROFILE_PATH")
            {
                forwarded.insert(key.clone(), value.clone());
            }
        }
        let wslenv = forwarded
            .keys()
            .map(|key| format!("{key}/u"))
            .collect::<Vec<_>>()
            .join(":");
        forwarded.insert("WSLENV".into(), wslenv);
        forwarded
    }

    pub fn command(&self, command: &str, args: &[&str], env: &BTreeMap<String, String>) -> Command {
        let mut child = Command::new(self.executable());
        child
            .args(self.arguments(
                command,
                &args.iter().map(|arg| (*arg).into()).collect::<Vec<_>>(),
            ))
            .envs(self.environment(env));
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            child.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        child
    }
}

#[cfg(any(test, windows))]
fn parse(directory: &str) -> Option<Project> {
    let path = directory.replace('/', "\\");
    let path = path
        .strip_prefix(r"\\?\UNC\")
        .or_else(|| path.strip_prefix(r"\\"))?;
    let mut parts = path.splitn(3, '\\');
    let host = parts.next()?;
    if !host.eq_ignore_ascii_case("wsl.localhost") && !host.eq_ignore_ascii_case("wsl$") {
        return None;
    }
    let distro = parts.next()?.to_owned();
    if distro.is_empty() {
        return None;
    }
    let directory = format!("/{}", parts.next().unwrap_or_default().replace('\\', "/"));
    Some(Project { distro, directory })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_wsl_shares_and_preserves_arguments() {
        for directory in [
            r"\\wsl.localhost\Ubuntu\home\meu projeto",
            r"\\wsl$\Ubuntu\home\meu projeto",
            r"\\?\UNC\wsl.localhost\Ubuntu\home\meu projeto",
        ] {
            let project = parse(directory).unwrap();
            assert_eq!(project.distro, "Ubuntu");
            assert_eq!(project.directory, "/home/meu projeto");
            let args = ["".to_owned(), "a b; $HOME \"ç\"".to_owned()];
            let invocation = project.arguments("python3", &args);
            assert_eq!(&invocation[10..], ["python3", "", "a b; $HOME \"ç\""]);
        }
        assert!(parse(r"C:\projects\app").is_none());
        assert!(parse(r"\\server\Ubuntu\app").is_none());
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "requires an installed WSL distribution with procps"]
    fn samples_wsl_guest() {
        use crate::process::{ManagedProcess, SpawnSpec};
        let cwd = std::env::var("BENCHPORT_WSL_TEST_DIR").unwrap();
        let distro = Project::for_directory(&cwd).unwrap();
        let mut process = ManagedProcess::spawn(
            SpawnSpec {
                cwd,
                command: "python3".into(),
                args: vec!["-c".into(), "import time; time.sleep(12)".into()],
                env: BTreeMap::new(),
                rows: 25,
                cols: 80,
            },
            100,
            |_| {},
        )
        .unwrap();
        for _ in 0..80 {
            if process.linux_pid().is_some() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        let sample = process
            .linux_pid()
            .and_then(|pid| crate::metrics::linux_tree(&distro, pid));
        process.stop().unwrap();
        assert!(sample.is_some_and(|s| s.available && s.mem_bytes > 0));
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "requires a WSL fixture with package.json, requirements.txt, Node and Python"]
    fn windows_runs_wsl_project() {
        use crate::process::{ManagedProcess, ProcState, SpawnSpec};
        use std::time::{Duration, Instant};

        let cwd = std::env::var("BENCHPORT_WSL_TEST_DIR").unwrap();
        let env = BTreeMap::from([("BENCHPORT_TEST_VALUE".into(), "um valor".into())]);
        let report = crate::runtime::inspect(&cwd, &env).unwrap();
        for key in ["node", "python"] {
            let tool = report.tools.iter().find(|tool| tool.key == key).unwrap();
            eprintln!("{key}: {:?} {:?}", tool.executable, tool.version);
            assert!(tool
                .executable
                .as_ref()
                .is_some_and(|path| path.starts_with('/')));
            assert!(tool.version.is_some());
        }
        let args = [
            "-c", "import os, sys; print(sys.platform, os.getcwd(), repr(sys.argv[1:]), os.environ.get('BENCHPORT_TEST_VALUE'))",
            "", "a b; $HOME",
        ].into_iter().map(str::to_owned).collect();
        let mut process = ManagedProcess::spawn(
            SpawnSpec {
                command: "python3".into(),
                args,
                cwd,
                env,
                rows: 28,
                cols: 100,
            },
            200,
            |_| {},
        )
        .unwrap();
        let deadline = Instant::now() + Duration::from_secs(15);
        while matches!(process.state(), ProcState::Running) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(50));
        }
        let output: String = process
            .replay_from(0)
            .0
            .into_iter()
            .map(|event| event.text)
            .collect();
        eprintln!("pid {:?}, output: {output:?}", process.pid());
        let state = process.state();
        if state == ProcState::Running {
            process.stop().unwrap();
        }
        assert_eq!(state, ProcState::Completed { code: 0 });
        assert!(output.contains("linux /") && output.contains("['', 'a b; $HOME'] um valor"));
    }
}
