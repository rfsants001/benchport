use crate::{runtime::command_output, runtime_setup, wsl};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
    process::Command,
    time::Duration,
};

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Requirement {
    pub id: String,
    pub version: String,
    /// Explicit installation target for ranges or vendor-specific Java builds.
    pub install: Option<String>,
}

const PROBE: &str = r#"
case "$1" in
  nvm) [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ] ;;
  sdkman) [ -s "${SDKMAN_DIR:-$HOME/.sdkman}/bin/sdkman-init.sh" ] ;;
  *) command -v "$1" >/dev/null ;;
esac
"#;

fn numeric(value: &str) -> Option<Vec<u32>> {
    let value = value.trim_start_matches('v');
    let digits = value.split_once('-').map_or(value, |(digits, _)| digits);
    if digits.is_empty() || digits.split('.').count() > 3 {
        return None;
    }
    digits.split('.').map(|part| part.parse().ok()).collect()
}

fn pin(value: &str) -> bool {
    value.as_bytes().first().is_some_and(u8::is_ascii_digit)
        && value.len() <= 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'+'))
        && numeric(value.split('+').next().unwrap_or_default()).is_some()
}

fn clauses(value: &str) -> impl Iterator<Item = (&str, &str)> {
    value
        .split(|ch: char| ch.is_whitespace() || ch == ',')
        .filter(|part| !part.is_empty())
        .map(|part| {
            [">=", "<=", ">", "<", "="]
                .into_iter()
                .find_map(|op| part.strip_prefix(op).map(|version| (op, version)))
                .unwrap_or(("", part))
        })
}

fn satisfies(version: &[u32], requirement: &str) -> bool {
    clauses(requirement).all(|(op, target)| {
        let Some(target) = numeric(target) else {
            return false;
        };
        let triple = |version: &[u32]| {
            [
                version.first().copied().unwrap_or(0),
                version.get(1).copied().unwrap_or(0),
                version.get(2).copied().unwrap_or(0),
            ]
        };
        match op {
            ">=" => triple(version) >= triple(&target),
            "<=" => triple(version) <= triple(&target),
            ">" => triple(version) > triple(&target),
            "<" => triple(version) < triple(&target),
            "=" => triple(version) == triple(&target),
            _ => version.starts_with(&target),
        }
    })
}

impl Requirement {
    pub fn validate_all(requirements: &[Self]) -> Result<(), String> {
        let mut seen = BTreeSet::new();
        for req in requirements {
            if !["node", "python", "java"].contains(&req.id.as_str())
                || !seen.insert(&req.id)
                || req.version.is_empty()
                || req.version.len() > 80
                || clauses(&req.version).count() == 0
                || !clauses(&req.version)
                    .all(|(_, value)| numeric(value).is_some() && !value.contains('-'))
                || req.install.as_deref().is_some_and(|value| {
                    !pin(value)
                        || !numeric(value.split('+').next().unwrap_or_default())
                            .is_some_and(|version| satisfies(&version, &req.version))
                })
            {
                return Err("Use unique Node, Java or Python requirements with numeric versions or comparator ranges and a compatible optional install target.".into());
            }
        }
        Ok(())
    }
}

#[derive(Serialize)]
pub struct RuntimeAction {
    pub id: String,
    pub requirement: String,
    pub available: Option<String>,
    pub reuse: bool,
    pub managers: Vec<String>,
    pub install: Option<String>,
}

#[derive(Serialize)]
pub struct SetupPlan {
    pub host: String,
    pub actions: Vec<RuntimeAction>,
}

fn capture(command: Command, seconds: u64) -> Option<String> {
    #[cfg(windows)]
    let mut command = command;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command_output(command, Duration::from_secs(seconds))
}

fn shell(directory: &str, script: &str, args: &[&str], env: &BTreeMap<String, String>) -> Command {
    let mut parameters = vec!["-c", script, "benchport"];
    parameters.extend_from_slice(args);
    if let Some(distro) = wsl::Project::for_directory(directory) {
        return distro.command("/bin/bash", &parameters, env);
    }
    let mut proc = Command::new("/bin/bash");
    proc.args(&parameters).current_dir(directory).envs(env);
    proc
}

fn executable(
    directory: &str,
    name: &str,
    args: &[&str],
    env: &BTreeMap<String, String>,
) -> Command {
    if let Some(distro) = wsl::Project::for_directory(directory) {
        return distro.command(name, args, env);
    }
    let mut proc = Command::new(name);
    proc.args(args).current_dir(directory).envs(env);
    // On Windows CreateProcess searches the caller PATH. Resolve configured
    // executables explicitly when a project has a different PATH.
    if let Some(path) = env
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case("PATH"))
        .map(|(_, value)| value)
    {
        if let Some(binary) = std::env::split_paths(path)
            .map(|dir| {
                dir.join(if cfg!(windows) {
                    format!("{name}.exe")
                } else {
                    name.into()
                })
            })
            .find(|candidate| candidate.is_file())
        {
            let mut pinned = Command::new(binary);
            pinned.args(args).current_dir(directory).envs(env);
            return pinned;
        }
    }
    proc
}

fn observed(
    directory: &str,
    id: &str,
    env: &BTreeMap<String, String>,
) -> Option<(Vec<u32>, String)> {
    let unix = !cfg!(windows) || wsl::Project::for_directory(directory).is_some();
    let (name, flag) = match id {
        "node" => ("node", "--version"),
        "java" => ("java", "-version"),
        _ if unix => ("python3", "--version"),
        _ => ("python", "--version"),
    };
    let output = capture(executable(directory, name, &[flag], env), 12)?;
    for line in output.lines().map(str::trim) {
        let candidate = match id {
            "node" if line.starts_with('v') => Some(line),
            "java" if line.starts_with("java ") || line.starts_with("openjdk ") => {
                line.split('"').nth(1)
            }
            "python" => line.strip_prefix("Python "),
            _ => None,
        };
        if let Some(version) = candidate {
            if let Some(parts) = numeric(version.split('+').next().unwrap_or_default()) {
                return Some((parts, version.to_owned()));
            }
        }
    }
    None
}

pub fn plan(
    directory: &str,
    requirements: &[Requirement],
    bins: &[String],
) -> Result<SetupPlan, String> {
    Requirement::validate_all(requirements)?;
    if !Path::new(directory).is_dir() {
        return Err("Choose an existing project folder.".into());
    }
    let distro = wsl::Project::for_directory(directory);
    let unix = !cfg!(windows) || distro.is_some();
    let env = runtime_setup::environment(directory, BTreeMap::new(), bins)?;
    let mut actions = Vec::new();
    for requirement in requirements {
        let current = observed(directory, &requirement.id, &env);
        let reuse = current
            .as_ref()
            .is_some_and(|(version, _)| satisfies(version, &requirement.version));
        let candidates: &[&str] = match requirement.id.as_str() {
            "node" => &["fnm", "nvm", "mise"],
            "java" => &["sdkman", "mise"],
            _ => &["mise"],
        };
        let mut managers = Vec::new();
        if !reuse {
            for manager in candidates {
                let found = match *manager {
                    "mise" if distro.is_none() => runtime_setup::manager_available(),
                    "fnm" | "mise" => {
                        capture(executable(directory, manager, &["--version"], &env), 12).is_some()
                    }
                    _ if unix => capture(shell(directory, PROBE, &[manager], &env), 12).is_some(),
                    _ => false,
                };
                if found {
                    managers.push((*manager).to_owned());
                }
            }
        }
        actions.push(RuntimeAction {
            id: requirement.id.clone(),
            requirement: requirement.version.clone(),
            available: current.map(|(_, version)| version),
            reuse,
            managers,
            install: requirement
                .install
                .clone()
                .or_else(|| pin(&requirement.version).then(|| requirement.version.clone())),
        });
    }
    Ok(SetupPlan {
        host: distro
            .map(|distro| format!("WSL · {}", distro.distro))
            .unwrap_or_else(|| std::env::consts::OS.into()),
        actions,
    })
}

pub fn apply(
    directory: &str,
    requirements: &[Requirement],
    choices: &BTreeMap<String, String>,
    current: &[String],
) -> Result<Vec<String>, String> {
    let reviewed = plan(directory, requirements, current)?;
    let mut bins = current.to_vec();
    for action in reviewed.actions.into_iter().filter(|action| !action.reuse) {
        let Some(manager) = choices
            .get(&action.id)
            .filter(|manager| action.managers.contains(manager))
        else {
            continue;
        };
        let version = action
            .install
            .as_deref()
            .ok_or_else(|| format!("Pin an install version for {} first.", action.id))?;
        let mut env = runtime_setup::environment(directory, BTreeMap::new(), &bins)?;
        let target = format!("{}@{version}", action.id);
        let root = match manager.as_str() {
            "mise" => {
                for (key, value) in [
                    ("MISE_NO_CONFIG", "1"),
                    ("MISE_NO_HOOKS", "1"),
                    ("MISE_YES", "1"),
                ] {
                    env.insert(key.into(), value.into());
                }
                let command = |action: &str| {
                    if let Some(path) = runtime_setup::find_mise()
                        .filter(|_| wsl::Project::for_directory(directory).is_none())
                    {
                        let mut command = Command::new(path);
                        command.args([action, &target]).envs(&env);
                        command
                    } else {
                        executable(directory, "mise", &[action, &target], &env)
                    }
                };
                runtime_setup::run(command("install"), "mise install", 600)?;
                runtime_setup::run(command("where"), "mise where", 30)?
                    .lines()
                    .last()
                    .unwrap_or_default()
                    .to_owned()
            }
            "fnm" => {
                runtime_setup::run(
                    executable(directory, "fnm", &["install", version], &env),
                    "fnm install",
                    600,
                )?;
                runtime_setup::run(
                    executable(
                        directory,
                        "fnm",
                        &["exec", "--using", version, "node", "-p", "process.execPath"],
                        &env,
                    ),
                    "fnm exec",
                    30,
                )?
                .lines()
                .last()
                .unwrap_or_default()
                .to_owned()
            }
            "nvm" => {
                let script = r#"
. "${NVM_DIR:-$HOME/.nvm}/nvm.sh" --no-use || exit
if ! nvm which "$1" >/dev/null 2>&1; then
  [ -s "${NVM_DIR:-$HOME/.nvm}/alias/default" ] || exit 64
  nvm install --no-use "$1" >&2 || exit
fi
nvm which "$1"
"#;
                runtime_setup::run(
                    shell(directory, script, &[version], &env),
                    "nvm (requires an existing default for installations)",
                    600,
                )?
                .lines()
                .last()
                .unwrap_or_default()
                .to_owned()
            }
            "sdkman" => {
                let script = r#"
export SDKMAN_DIR="${SDKMAN_DIR:-$HOME/.sdkman}"
source "$SDKMAN_DIR/bin/sdkman-init.sh" || exit
if [ ! -x "$SDKMAN_DIR/candidates/java/$1/bin/java" ]; then
  [ -e "$SDKMAN_DIR/candidates/java/current" ] || exit 64
  sdkman_auto_answer=false
  printf 'n\n' | sdk install java "$1" >&2 || exit
fi
sdk home java "$1"
"#;
                runtime_setup::run(
                    shell(directory, script, &[version], &env),
                    "SDKMAN (requires an existing default for installations)",
                    600,
                )?
                .lines()
                .last()
                .unwrap_or_default()
                .to_owned()
            }
            _ => continue,
        };
        let wsl = wsl::Project::for_directory(directory).is_some();
        if root.is_empty() || !(Path::new(&root).is_absolute() || (wsl && root.starts_with('/'))) {
            return Err(format!("{manager} did not return a runtime path."));
        }
        let paths = if matches!(manager.as_str(), "fnm" | "nvm") {
            vec![root
                .rsplit_once(['/', '\\'])
                .ok_or("Could not resolve the Node bin directory.")?
                .0
                .to_owned()]
        } else if wsl {
            vec![format!("{root}/bin"), root.clone()]
        } else {
            [
                Path::new(&root).join("bin"),
                Path::new(&root).join("Scripts"),
                root.clone().into(),
            ]
            .into_iter()
            .filter(|path| path.is_dir())
            .map(|path| path.to_string_lossy().into_owned())
            .collect()
        };
        for path in paths.into_iter().rev() {
            bins.retain(|old| *old != path);
            bins.insert(0, path);
        }
        if action.id == "java" {
            bins.retain(|path| !path.starts_with("JAVA_HOME="));
            bins.push(format!("JAVA_HOME={root}"));
        }
        let env = runtime_setup::environment(directory, BTreeMap::new(), &bins)?;
        if !observed(directory, &action.id, &env)
            .is_some_and(|(version, _)| satisfies(&version, &action.requirement))
        {
            return Err(format!(
                "Installed {} did not match {} in the project environment.",
                action.id, action.requirement
            ));
        }
    }
    Ok(bins)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_ranges_and_rejects_invalid_targets() {
        assert!(satisfies(&[24, 22, 3], ">=24 <25"));
        assert!(!satisfies(&[25, 0, 0], ">=24 <25"));
        let mut requirement = Requirement {
            id: "node".into(),
            version: ">=24 <25".into(),
            install: Some("24.22.3".into()),
        };
        assert!(Requirement::validate_all(&[requirement.clone()]).is_ok());
        requirement.install = Some("25.0.0".into());
        assert!(Requirement::validate_all(&[requirement.clone()]).is_err());
        requirement.install = Some("24;echo".into());
        assert!(Requirement::validate_all(&[requirement]).is_err());
    }
}
