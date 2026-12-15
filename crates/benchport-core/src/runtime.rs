use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Serialize)]
pub struct ManifestVersion {
    pub version: String,
    pub source: String,
}
#[derive(Serialize)]
pub struct Tool {
    pub key: String,
    pub status: String,
    pub setup_version: Option<String>,
    pub name: String,
    pub executable: Option<String>,
    pub version: Option<String>,
    pub required: Option<String>,
}
#[derive(Serialize)]
pub struct RuntimeReport {
    pub project: Option<ManifestVersion>,
    pub tools: Vec<Tool>,
    pub technologies: Vec<Technology>,
    pub setup_available: bool,
    pub locked_npm: bool,
}

#[derive(Serialize)]
pub struct Technology {
    pub name: String,
    pub required: String,
    pub installed: Option<String>,
    pub locked: Option<String>,
    pub needs_install: bool,
}

fn pin(value: &str) -> Option<&str> {
    let value = value
        .trim()
        .trim_start_matches('=')
        .trim()
        .trim_start_matches('v');
    let parts: Vec<_> = value.split('.').collect();
    (parts.len() <= 3
        && parts
            .iter()
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit())))
    .then_some(value)
}

fn matches_pin(version: &str, wanted: &str) -> bool {
    version
        .split_whitespace()
        .find_map(pin)
        .is_some_and(|version| {
            version == wanted
                || version
                    .strip_prefix(wanted)
                    .is_some_and(|rest| rest.starts_with('.'))
        })
}

fn small_file(root: &Path, filename: &str) -> Option<String> {
    let mut file = std::fs::File::open(root.join(filename))
        .ok()?
        .take(128 * 1024);
    let mut data = String::new();
    file.read_to_string(&mut data).ok()?;
    Some(data)
}

fn simple_toml_field(data: &str, scope: &str, key: &str) -> Option<String> {
    let mut matches_scope = false;
    for line in data.lines().map(str::trim) {
        if line.starts_with('[') {
            matches_scope = line == scope;
        }
        if !matches_scope {
            continue;
        }
        if let Some((name, right)) = line.split_once('=') {
            if name.trim() != key {
                continue;
            }
            let right = right.trim();
            let quote = right.chars().next()?;
            if quote != '"' && quote != '\'' {
                return None;
            }
            return right[1..].split(quote).next().map(str::to_owned);
        }
    }
    None
}

fn path_entry(root: &Path, dir: PathBuf) -> PathBuf {
    if dir.is_absolute() {
        dir
    } else {
        root.join(dir)
    }
}

fn tool_path(root: &Path, name: &str, environment: &BTreeMap<String, String>) -> Option<PathBuf> {
    let paths = environment
        .iter()
        .find(|(key, _)| {
            if cfg!(windows) {
                key.eq_ignore_ascii_case("PATH")
            } else {
                *key == "PATH"
            }
        })
        .map(|(_, value)| std::ffi::OsString::from(value))
        .or_else(|| std::env::var_os("PATH"))?;
    for path in std::env::split_paths(&paths) {
        let mut executable = path_entry(root, path).join(name);
        if cfg!(windows) {
            executable.set_extension("exe");
        }
        if !executable.is_file() {
            continue;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if !executable
                .metadata()
                .ok()
                .is_some_and(|meta| meta.permissions().mode() & 0o111 != 0)
            {
                continue;
            }
        }
        return Some(executable);
    }
    None
}

pub(crate) fn command_output(command: Command, timeout: Duration) -> Option<String> {
    bounded_output(command, timeout, 4096)
}
pub(crate) fn bounded_output(
    mut command: Command,
    timeout: Duration,
    limit: u64,
) -> Option<String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut process = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .ok()?;
    let read = |stream: Box<dyn Read + Send>| {
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            stream.take(limit).read_to_end(&mut bytes).ok()?;
            String::from_utf8(bytes).ok()
        })
    };
    let stdout = read(Box::new(process.stdout.take()?));
    let stderr = read(Box::new(process.stderr.take()?));
    let deadline = Instant::now() + timeout;
    loop {
        match process.try_wait() {
            Ok(Some(exit)) if exit.success() => break,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = process.kill();
                let _ = process.wait();
                return None;
            }
        }
    }
    while !(stdout.is_finished() && stderr.is_finished()) {
        if Instant::now() >= deadline {
            return None;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let stdout = stdout.join().ok().flatten().unwrap_or_default();
    let stderr = stderr.join().ok().flatten().unwrap_or_default();
    Some(format!("{stdout}\n{stderr}"))
}

fn first_line(output: &str) -> Option<String> {
    let mut lines = output
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty());
    lines.next().map(str::to_owned)
}

fn version(
    path: &Path,
    cwd: &Path,
    args: &[&str],
    environment: &BTreeMap<String, String>,
) -> Option<String> {
    let mut command = Command::new(path);
    command.args(args).current_dir(cwd).envs(environment);
    command_output(command, Duration::from_secs(2))
        .as_deref()
        .and_then(first_line)
}

pub(crate) fn wsl_tool(
    project: &crate::wsl::Project,
    tool: &str,
    environment: &BTreeMap<String, String>,
) -> Option<String> {
    let command = project.command(crate::wsl::SHELL, &[
        "-c", r#"if path=$(command -v "$1") && [ -x "$path" ]; then printf 'benchport-tool:%s\n' "$path"; fi"#,
        "benchport", tool,
    ], environment);
    command_output(command, Duration::from_secs(8))?
        .lines()
        .find_map(|line| line.strip_prefix("benchport-tool:"))
        .filter(|path| path.starts_with('/'))
        .map(str::to_owned)
}

fn wsl_version(
    project: &crate::wsl::Project,
    executable: &str,
    flag: &str,
    environment: &BTreeMap<String, String>,
) -> Option<String> {
    let command = project.command(
        crate::wsl::SHELL,
        &[
            "-c",
            r#"printf 'benchport-version:\n'; exec "$@""#,
            "benchport",
            executable,
            flag,
        ],
        environment,
    );
    let output = command_output(command, Duration::from_secs(8))?;
    let (_, version) = output.split_once("benchport-version:")?;
    first_line(version)
}

pub fn inspect(cwd: &str, environment: &BTreeMap<String, String>) -> Result<RuntimeReport, String> {
    let wsl = crate::wsl::Project::for_directory(cwd);
    let path = Path::new(cwd);
    if !path.is_dir() {
        return Err("The profile working directory is unavailable.".into());
    }
    let node: Option<Value> =
        small_file(path, "package.json").and_then(|data| serde_json::from_str(&data).ok());
    let python = small_file(path, "pyproject.toml");
    let rust = small_file(path, "Cargo.toml");
    let pom = small_file(path, "pom.xml");
    let project = [
        node.as_ref()
            .and_then(|manifest| manifest["version"].as_str().map(str::to_owned))
            .map(|version| ManifestVersion {
                version,
                source: "package.json".into(),
            }),
        python
            .as_ref()
            .and_then(|data| simple_toml_field(data, "[project]", "version"))
            .map(|version| ManifestVersion {
                version,
                source: "pyproject.toml".into(),
            }),
        rust.as_ref()
            .and_then(|data| simple_toml_field(data, "[package]", "version"))
            .map(|version| ManifestVersion {
                version,
                source: "Cargo.toml".into(),
            }),
    ]
    .into_iter()
    .flatten()
    .next();
    let node_pin = [".node-version", ".nvmrc"]
        .iter()
        .find_map(|file| small_file(path, file).and_then(|value| pin(&value).map(str::to_owned)));
    let python_pin =
        small_file(path, ".python-version").and_then(|value| pin(&value).map(str::to_owned));
    let npm_lock: Option<Value> = std::fs::File::open(path.join("package-lock.json"))
        .ok()
        .and_then(|file| serde_json::from_reader(file.take(8 * 1024 * 1024)).ok());
    let technologies = node
        .as_ref()
        .map(|manifest| {
            let packages = [
                "react",
                "@angular/core",
                "vue",
                "svelte",
                "next",
                "vite",
                "typescript",
                "express",
                "fastify",
            ];
            packages
                .into_iter()
                .filter_map(|name| {
                    let required = manifest["dependencies"][name]
                        .as_str()
                        .or_else(|| manifest["devDependencies"][name].as_str())?;
                    let package = format!("node_modules/{name}/package.json");
                    let installed = small_file(path, &package)
                        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
                        .and_then(|value| value["version"].as_str().map(str::to_owned));
                    let lock_key = format!("node_modules/{name}");
                    let locked = npm_lock
                        .as_ref()
                        .and_then(|file| {
                            file["packages"][&lock_key]["version"]
                                .as_str()
                                .or_else(|| file["dependencies"][name]["version"].as_str())
                        })
                        .map(str::to_owned);
                    let needs_install = installed.is_none()
                        || locked
                            .as_ref()
                            .is_some_and(|value| Some(value) != installed.as_ref());
                    Some(Technology {
                        name: name.into(),
                        required: required.into(),
                        installed,
                        locked,
                        needs_install,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let requested = [
        (
            "Node.js",
            "node",
            "--version",
            node.is_some() || node_pin.is_some(),
            node_pin.or_else(|| {
                node.as_ref()
                    .and_then(|m| m["engines"]["node"].as_str().map(str::to_owned))
            }),
        ),
        (
            "Python",
            if cfg!(windows) && wsl.is_none() {
                "python"
            } else {
                "python3"
            },
            "--version",
            python.is_some() || python_pin.is_some() || path.join("requirements.txt").is_file(),
            python_pin.or_else(|| {
                python
                    .as_ref()
                    .and_then(|data| simple_toml_field(data, "[project]", "requires-python"))
            }),
        ),
        (
            "uv",
            "uv",
            "--version",
            path.join("uv.lock").is_file()
                || python
                    .as_ref()
                    .is_some_and(|data| data.contains("[tool.uv]")),
            python
                .as_ref()
                .and_then(|data| simple_toml_field(data, "[tool.uv]", "required-version")),
        ),
        (
            "Java",
            "java",
            "-version",
            pom.is_some()
                || path.join("build.gradle").is_file()
                || path.join("build.gradle.kts").is_file(),
            None,
        ),
        (
            "Rust",
            "rustc",
            "--version",
            rust.is_some(),
            rust.as_ref()
                .and_then(|data| simple_toml_field(data, "[package]", "rust-version")),
        ),
    ];
    let tools = requested
        .into_iter()
        .filter(|(_, _, _, present, _)| *present)
        .map(|(name, command, flag, _, required)| {
            let (executable, version) = if let Some(project) = &wsl {
                let executable = wsl_tool(project, command, environment);
                let version = executable
                    .as_deref()
                    .and_then(|executable| wsl_version(project, executable, flag, environment));
                (executable, version)
            } else {
                let executable = tool_path(path, command, environment);
                let found = executable
                    .as_deref()
                    .and_then(|executable| version(executable, path, &[flag], environment));
                (
                    executable.map(|file| file.to_string_lossy().into_owned()),
                    found,
                )
            };
            let key = match name {
                "Node.js" => "node",
                "Python" => "python",
                "uv" => "uv",
                "Java" => "java",
                _ => "rust",
            };
            let exact = required.as_deref().and_then(pin);
            let status = match (&executable, &version, exact, &required) {
                (None, _, _, _) => "Missing",
                (_, None, _, _) => "Version unavailable",
                (_, Some(found), Some(wanted), _) if !matches_pin(found, wanted) => {
                    "Version mismatch"
                }
                (_, _, None, Some(_)) => "Requirement needs review",
                _ => "Available",
            };
            let setup_version = if matches!(status, "Missing" | "Version mismatch")
                && matches!(key, "node" | "python" | "uv")
            {
                exact.map(str::to_owned).or_else(|| {
                    required.is_none().then(|| {
                        match key {
                            "node" => "lts",
                            "python" => "3",
                            _ => "latest",
                        }
                        .to_owned()
                    })
                })
            } else {
                None
            };
            Tool {
                key: key.into(),
                status: status.into(),
                setup_version,
                name: name.into(),
                executable,
                version,
                required,
            }
        })
        .collect();
    Ok(RuntimeReport {
        locked_npm: node.as_ref().is_some_and(|manifest| {
            manifest["packageManager"]
                .as_str()
                .is_none_or(|manager| manager.starts_with("npm@"))
        }) && path.join("package-lock.json").is_file(),
        project,
        tools,
        technologies,
        setup_available: match &wsl {
            Some(project) => wsl_tool(project, "mise", environment).is_some(),
            None => crate::runtime_setup::manager_available(),
        },
    })
}

/// Opt-in, read-only metadata for comparing attempts. Avoid changing the selected Git branch.
pub fn execution_context(
    dir: &str,
    command: &str,
    env: &BTreeMap<String, String>,
) -> Option<String> {
    let root = Path::new(dir);
    let wsl = crate::wsl::Project::for_directory(dir);
    let mut parts = Vec::new();
    if let Some(repo) = root.ancestors().find(|path| path.join(".git").exists()) {
        let args = ["log", "-1", "--no-show-signature", "--pretty=%h %D"];
        let git = if let Some(project) = &wsl {
            project.command("git", &args, &BTreeMap::new())
        } else {
            let mut cmd = Command::new("git");
            cmd.current_dir(repo).args(args);
            cmd
        };
        if let Some(line) = command_output(git, Duration::from_secs(2))
            .as_deref()
            .and_then(first_line)
        {
            parts.push(line.chars().take(120).collect::<String>());
        }
    }
    let tool = match command {
        "npm" | "pnpm" | "yarn" | "node" => Some("node"),
        "python" | "python3" | "java" | "cargo" | "rustc" => Some(command),
        _ => None,
    };
    if let Some(tool) = tool {
        let flag = if tool == "java" {
            "-version"
        } else {
            "--version"
        };
        let found = if let Some(project) = &wsl {
            wsl_tool(project, tool, env).and_then(|path| wsl_version(project, &path, flag, env))
        } else {
            tool_path(root, tool, env).and_then(|path| version(&path, root, &[flag], env))
        };
        if let Some(value) = found {
            parts.push(format!(
                "{tool} {}",
                value.chars().take(80).collect::<String>()
            ))
        }
    }
    (!parts.is_empty()).then(|| parts.join(" · "))
}
