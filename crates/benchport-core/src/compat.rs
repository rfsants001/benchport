//! Run compatibility key (SDD §4.2, T04/P08).
//!
//! Two start intents that resolve to the **same** key may share a single
//! running process (one API serving two sessions). Divergent keys must never be
//! reused silently — the UI surfaces the difference and asks for a local choice.
//!
//! The key is built from the *effective* resolution (cwd, command, args, port,
//! and the environment with secret values redacted) so two profiles that differ
//! only by a secret value still collide safely, and two that differ by a real
//! argument do not.

use crate::id::Id;
use std::collections::BTreeMap;

/// A stable, comparable fingerprint of a resolved run.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct CompatKey {
    project: String,
    cwd: String,
    command: String,
    args: Vec<String>,
    port: Option<u16>,
    /// Environment with secret values redacted to a constant marker.
    redacted_env: BTreeMap<String, String>,
}

const REDACTED: &str = "<redacted>";

impl CompatKey {
    /// Build a key from the effective, resolved run spec.
    ///
    /// `secret_keys` lists env variable names whose values are sensitive; their
    /// values are replaced by a constant so the comparison never depends on (or
    /// leaks) a secret.
    pub fn new(
        project: &Id,
        cwd: &str,
        command: &str,
        args: &[String],
        port: Option<u16>,
        env: &BTreeMap<String, String>,
        secret_keys: &[String],
    ) -> Self {
        let redacted_env = env
            .iter()
            .map(|(k, v)| {
                let value = if secret_keys.iter().any(|s| s == k) {
                    REDACTED.to_string()
                } else {
                    v.clone()
                };
                (k.clone(), value)
            })
            .collect();

        CompatKey {
            project: project.as_str().to_string(),
            cwd: cwd.to_string(),
            command: command.to_string(),
            args: args.to_vec(),
            port,
            redacted_env,
        }
    }

    /// Whether another resolution can share the same running process.
    pub fn is_compatible_with(&self, other: &CompatKey) -> bool {
        self == other
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn same_resolution_is_compatible() {
        let p = Id::new();
        let a = CompatKey::new(
            &p,
            "/app",
            "npm",
            &["run".into(), "dev".into()],
            Some(5173),
            &env(&[("NODE_ENV", "development")]),
            &[],
        );
        let b = CompatKey::new(
            &p,
            "/app",
            "npm",
            &["run".into(), "dev".into()],
            Some(5173),
            &env(&[("NODE_ENV", "development")]),
            &[],
        );
        assert!(
            a.is_compatible_with(&b),
            "identical resolutions must share a process (A08 shared API)"
        );
    }

    #[test]
    fn different_args_are_incompatible() {
        let p = Id::new();
        let a = CompatKey::new(
            &p,
            "/app",
            "npm",
            &["run".into(), "dev".into()],
            Some(5173),
            &env(&[]),
            &[],
        );
        let b = CompatKey::new(
            &p,
            "/app",
            "npm",
            &["run".into(), "start".into()],
            Some(5173),
            &env(&[]),
            &[],
        );
        assert!(
            !a.is_compatible_with(&b),
            "a different command must not reuse a process silently"
        );
    }

    #[test]
    fn secret_value_does_not_affect_compatibility() {
        let p = Id::new();
        let secrets = vec!["TOKEN".to_string()];
        let a = CompatKey::new(
            &p,
            "/app",
            "api",
            &[],
            Some(8000),
            &env(&[("TOKEN", "aaa")]),
            &secrets,
        );
        let b = CompatKey::new(
            &p,
            "/app",
            "api",
            &[],
            Some(8000),
            &env(&[("TOKEN", "bbb")]),
            &secrets,
        );
        assert!(
            a.is_compatible_with(&b),
            "two runs differing only by a secret value are still the same service"
        );
    }

    #[test]
    fn different_project_is_incompatible() {
        let a = CompatKey::new(&Id::new(), "/app", "api", &[], Some(8000), &env(&[]), &[]);
        let b = CompatKey::new(&Id::new(), "/app", "api", &[], Some(8000), &env(&[]), &[]);
        assert!(!a.is_compatible_with(&b));
    }
}
