use crate::runtime::{self, RuntimeReport};
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub fn environment(
    directory: &str,
    mut env: BTreeMap<String, String>,
    bins: &[String],
) -> Result<BTreeMap<String, String>, String> {
    if let Some(home) = bins
        .iter()
        .find_map(|value| value.strip_prefix("JAVA_HOME="))
    {
        env.insert("JAVA_HOME".into(), home.into());
    }
    if bins.is_empty() {
        return Ok(env);
    }
    if crate::wsl::Project::for_directory(directory).is_some() {
        let paths: Vec<_> = bins
            .iter()
            .filter(|path| path.starts_with('/'))
            .cloned()
            .collect();
        if !paths.is_empty() {
            env.insert(crate::wsl::RUNTIME_PATH.into(), paths.join(":"));
        }
        return Ok(env);
    }
    let key = env
        .keys()
        .find(|key| {
            if cfg!(windows) {
                key.eq_ignore_ascii_case("PATH")
            } else {
                *key == "PATH"
            }
        })
        .cloned()
        .unwrap_or_else(|| "PATH".into());
    let original = env
        .get(&key)
        .map(std::ffi::OsString::from)
        .or_else(|| std::env::var_os("PATH"))
        .unwrap_or_default();
    let paths = bins
        .iter()
        .map(PathBuf::from)
        .filter(|path| path.is_dir())
        .chain(std::env::split_paths(&original));
    let joined = std::env::join_paths(paths).map_err(|error| error.to_string())?;
    env.insert(
        key,
        joined
            .into_string()
            .map_err(|_| "The runtime PATH contains a non-Unicode directory.".to_owned())?,
    );
    Ok(env)
}

pub(crate) fn find_mise() -> Option<PathBuf> {
    let name = if cfg!(windows) { "mise.exe" } else { "mise" };
    let path = std::env::var_os("PATH").unwrap_or_default();
    let candidate = std::env::split_paths(&path)
        .filter(|path| path.is_absolute())
        .map(|path| path.join(name))
        .find(|path| path.is_file());
    candidate.or_else(|| {
        let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })?;
        let path = PathBuf::from(home).join(".local").join("bin").join(name);
        path.is_file().then_some(path)
    })
}

pub fn manager_available() -> bool {
    find_mise().is_some()
}

pub(crate) fn run(mut command: Command, label: &str, seconds: u64) -> Result<String, String> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| error.to_string())?;
    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Could not read the version manager.".to_string())?;
    let reader = std::thread::spawn(move || {
        let mut data = Vec::new();
        Read::by_ref(&mut stdout)
            .take(64 * 1024)
            .read_to_end(&mut data)?;
        std::io::copy(&mut stdout, &mut std::io::sink())?;
        Ok::<_, std::io::Error>(data)
    });
    let start = Instant::now();
    loop {
        match child.try_wait().map_err(|error| error.to_string())? {
            Some(status) if status.success() => {
                while !reader.is_finished() {
                    if start.elapsed() >= Duration::from_secs(seconds) {
                        return Err("The setup command did not finish writing.".into());
                    }
                    std::thread::sleep(Duration::from_millis(25));
                }
                let bytes = reader
                    .join()
                    .map_err(|_| "Could not read setup output.".to_owned())?
                    .map_err(|error| error.to_string())?;
                return String::from_utf8(bytes).map_err(|error| error.to_string());
            }
            Some(status) => {
                return Err(format!(
                "{label} failed ({status}). Run the same command in a terminal for diagnostics."
            ))
            }
            None if start.elapsed() >= Duration::from_secs(seconds) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("{label} timed out."));
            }
            _ => std::thread::sleep(Duration::from_millis(75)),
        }
    }
}

fn mise(executable: &Path, work_dir: &Path, args: &[&str], seconds: u64) -> Result<String, String> {
    let mut command = Command::new(executable);
    command
        .args(args)
        .current_dir(work_dir)
        .env("MISE_NO_CONFIG", "1")
        .env("MISE_NO_HOOKS", "1")
        .env("MISE_YES", "1");
    run(command, &format!("mise {}", args.join(" ")), seconds)
}

pub fn install_locked_npm(
    directory: &str,
    env: &BTreeMap<String, String>,
) -> Result<RuntimeReport, String> {
    let root = Path::new(directory);
    let report = runtime::inspect(directory, env)?;
    if !report.locked_npm {
        return Err(
            "This folder needs an npm package-lock.json for automatic package installation.".into(),
        );
    }
    if !report
        .technologies
        .iter()
        .any(|technology| technology.needs_install)
    {
        return Ok(report);
    }
    if let Some(project) = crate::wsl::Project::for_directory(directory) {
        let npm = runtime::wsl_tool(&project, "npm", env)
            .ok_or_else(|| "npm is unavailable in WSL. Configure Node.js first.".to_owned())?;
        let command = project.command(
            &npm,
            &["ci", "--ignore-scripts", "--no-audit", "--no-fund"],
            env,
        );
        run(command, "npm ci --ignore-scripts (WSL)", 600)?;
        return runtime::inspect(directory, env);
    }
    let key = env.keys().find(|key| {
        if cfg!(windows) {
            key.eq_ignore_ascii_case("PATH")
        } else {
            *key == "PATH"
        }
    });
    let path = key
        .and_then(|key| env.get(key))
        .map(std::ffi::OsString::from)
        .or_else(|| std::env::var_os("PATH"))
        .unwrap_or_default();
    let name = if cfg!(windows) { "npm.cmd" } else { "npm" };
    let npm = std::env::split_paths(&path)
        .filter(|entry| entry.is_absolute())
        .map(|entry| entry.join(name))
        .find(|candidate| candidate.is_file())
        .ok_or_else(|| "npm is unavailable. Configure Node.js first.".to_owned())?;
    let mut command = Command::new(npm);
    command
        .args(["ci", "--ignore-scripts", "--no-audit", "--no-fund"])
        .current_dir(root)
        .envs(env);
    run(command, "npm ci --ignore-scripts", 600)?;
    runtime::inspect(directory, env)
}

pub fn configure(
    directory: &str,
    env: &BTreeMap<String, String>,
    work_dir: &Path,
    current: &[String],
) -> Result<(Vec<String>, RuntimeReport), String> {
    let applied = environment(directory, env.clone(), current)?;
    let report = runtime::inspect(directory, &applied)?;
    let actionable: Vec<_> = report
        .tools
        .iter()
        .filter(|tool| tool.setup_version.is_some())
        .collect();
    if actionable.is_empty() {
        return Ok((current.to_vec(), report));
    }
    if let Some(project) = crate::wsl::Project::for_directory(directory) {
        let executable = runtime::wsl_tool(&project, "mise", &applied).ok_or_else(|| {
            "Install mise in the project's WSL distribution, then retry setup.".to_owned()
        })?;
        let mut setup_env = applied.clone();
        for (key, value) in [
            ("MISE_NO_CONFIG", "1"),
            ("MISE_NO_HOOKS", "1"),
            ("MISE_YES", "1"),
        ] {
            setup_env.insert(key.into(), value.into());
        }
        let mut bins = Vec::new();
        for tool in actionable {
            let target = format!(
                "{}@{}",
                tool.key,
                tool.setup_version.as_deref().unwrap_or_default()
            );
            let home = crate::wsl::Project {
                distro: project.distro.clone(),
                directory: "/".into(),
            };
            let command = home.command(&executable, &["install", &target], &setup_env);
            run(command, "mise install (WSL)", 600)?;
            let command = home.command(
                crate::wsl::SHELL,
                &[
                    "-c",
                    r#"path=$("$@") || exit $?; printf 'benchport-mise:%s\n' "$path""#,
                    "benchport",
                    &executable,
                    "where",
                    &target,
                ],
                &setup_env,
            );
            let output = run(command, "mise where (WSL)", 15)?;
            let path = output
                .lines()
                .find_map(|line| line.strip_prefix("benchport-mise:"))
                .filter(|path| path.starts_with('/') && !path.contains(':'))
                .ok_or_else(|| format!("mise did not locate {target} in WSL."))?;
            bins.extend([format!("{path}/bin"), path.to_owned()]);
        }
        for dir in current.iter().filter(|dir| dir.starts_with('/')) {
            if !bins.contains(dir) {
                bins.push(dir.clone());
            }
        }
        let refreshed = runtime::inspect(directory, &environment(directory, env.clone(), &bins)?)?;
        return Ok((bins, refreshed));
    }
    let executable = find_mise().ok_or_else(|| {
        "Install mise for this host and make it available on PATH, then retry setup.".to_owned()
    })?;
    std::fs::create_dir_all(work_dir).map_err(|error| error.to_string())?;
    let mut bins = Vec::new();
    for tool in actionable {
        let target = format!(
            "{}@{}",
            tool.key,
            tool.setup_version.as_deref().unwrap_or_default()
        );
        mise(&executable, work_dir, &["install", &target], 600)?;
        let output = mise(&executable, work_dir, &["where", &target], 15)?;
        let path = PathBuf::from(output.trim());
        if !path.is_absolute() || !path.is_dir() {
            return Err(format!("mise did not locate {target}."));
        }
        for dir in [path.join("bin"), path.join("Scripts"), path] {
            if dir.is_dir() {
                bins.push(
                    dir.into_os_string()
                        .into_string()
                        .map_err(|_| "A runtime directory is not Unicode.".to_owned())?,
                );
            }
        }
    }
    for dir in current {
        if !bins.contains(dir) {
            bins.push(dir.clone());
        }
    }
    let refreshed = runtime::inspect(directory, &environment(directory, env.clone(), &bins)?)?;
    Ok((bins, refreshed))
}
