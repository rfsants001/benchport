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
    pub name: String,
    pub executable: Option<String>,
    pub version: Option<String>,
    pub required: Option<String>,
}
#[derive(Serialize)]
pub struct RuntimeReport {
    pub project: Option<ManifestVersion>,
    pub tools: Vec<Tool>,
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

fn version(
    path: &Path,
    cwd: &Path,
    args: &[&str],
    environment: &BTreeMap<String, String>,
) -> Option<String> {
    let mut process = Command::new(path)
        .args(args)
        .current_dir(cwd)
        .envs(environment)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .ok()?;
    let read = |stream: Box<dyn Read + Send>| {
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            stream.take(4096).read_to_end(&mut bytes).ok()?;
            String::from_utf8(bytes).ok()
        })
    };
    let stdout = read(Box::new(process.stdout.take()?));
    let stderr = read(Box::new(process.stderr.take()?));
    let deadline = Instant::now() + Duration::from_secs(2);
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
    let stdout = stdout.join().ok().flatten().unwrap_or_default();
    let stderr = stderr.join().ok().flatten().unwrap_or_default();
    stdout
        .lines()
        .chain(stderr.lines())
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(str::to_owned)
}

pub fn inspect(cwd: &str, environment: &BTreeMap<String, String>) -> Result<RuntimeReport, String> {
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
    let requested = [
        (
            "Node.js",
            "node",
            "--version",
            node.is_some(),
            node.as_ref()
                .and_then(|m| m["engines"]["node"].as_str().map(str::to_owned)),
        ),
        (
            "Python",
            if cfg!(windows) { "python" } else { "python3" },
            "--version",
            python.is_some() || path.join("requirements.txt").is_file(),
            python
                .as_ref()
                .and_then(|data| simple_toml_field(data, "[project]", "requires-python")),
        ),
        (
            "uv",
            "uv",
            "--version",
            python.is_some(),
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
            let path_to_tool = tool_path(path, command, environment);
            let version = path_to_tool
                .as_deref()
                .and_then(|executable| version(executable, path, &[flag], environment));
            Tool {
                name: name.into(),
                executable: path_to_tool.map(|file| file.to_string_lossy().into_owned()),
                version,
                required,
            }
        })
        .collect();
    Ok(RuntimeReport { project, tools })
}
