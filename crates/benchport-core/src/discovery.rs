use serde::Serialize;
use std::collections::VecDeque;
use std::path::{Path, PathBuf};

const MAX_DEPTH: usize = 5;
const MAX_DIRECTORIES: usize = 600;
const MAX_CANDIDATES: usize = 120;
const MANIFESTS: &[&str] = &[
    "package.json",
    "Cargo.toml",
    "pyproject.toml",
    "go.mod",
    "pom.xml",
    "build.gradle",
    "build.gradle.kts",
    "requirements.txt",
];

#[derive(Serialize)]
pub struct Candidate {
    pub path: PathBuf,
    pub name: String,
    pub root: bool,
    pub manifests: Vec<&'static str>,
}

fn candidate(path: PathBuf, root: bool, manifests: Vec<&'static str>) -> Candidate {
    let name = path
        .file_name()
        .unwrap_or(path.as_os_str())
        .to_string_lossy()
        .into_owned();
    Candidate {
        path,
        name,
        root,
        manifests,
    }
}

/// Bounded, read-only manifest discovery. Does not run package managers or follow child links.
pub fn scan(root: &Path) -> Result<Vec<Candidate>, String> {
    if !root.is_dir() {
        return Err("Select an existing folder.".into());
    }
    let mut pending = VecDeque::from([(root.to_owned(), 0)]);
    let mut found = Vec::new();
    let mut visited = 0;
    while let Some((path, depth)) = pending.pop_front() {
        if visited >= MAX_DIRECTORIES || found.len() >= MAX_CANDIDATES {
            break;
        }
        visited += 1;
        let manifests: Vec<_> = MANIFESTS
            .iter()
            .copied()
            .filter(|manifest| path.join(manifest).is_file())
            .collect();
        if depth < MAX_DEPTH {
            let listing = match path.read_dir() {
                Ok(listing) => Some(listing),
                Err(error) if depth == 0 => return Err(error.to_string()),
                Err(_) => None,
            };
            if let Some(listing) = listing {
                let mut directories = Vec::new();
                for entry in listing.flatten() {
                    let name = entry.file_name();
                    let name = name.to_string_lossy();
                    if name.starts_with('.')
                        || [
                            "node_modules",
                            "target",
                            "vendor",
                            "dist",
                            "build",
                            "__pycache__",
                        ]
                        .contains(&name.as_ref())
                    {
                        continue;
                    }
                    if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                        directories.push(entry.path());
                    }
                }
                directories.sort_unstable();
                pending.extend(
                    directories
                        .into_iter()
                        .take(MAX_DIRECTORIES.saturating_sub(visited + pending.len()))
                        .map(|directory| (directory, depth + 1)),
                );
            }
        }
        if depth == 0 || !manifests.is_empty() {
            found.push(candidate(path, depth == 0, manifests));
        }
    }
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn scans_nested_manifests_and_ignores_dependencies() {
        let fixture = std::env::temp_dir().join(format!("benchport-scan-{}", crate::Id::new()));
        fs::create_dir_all(fixture.join("packages/storefront")).unwrap();
        fs::create_dir_all(fixture.join("node_modules/dependency")).unwrap();
        fs::write(
            fixture.join("packages/storefront/package.json"),
            br#"{"scripts":{"postinstall":"echo never run"}}"#,
        )
        .unwrap();
        fs::write(fixture.join("node_modules/dependency/package.json"), "{}").unwrap();
        let entries = scan(&fixture).unwrap();
        assert_eq!(entries.len(), 2);
        assert!(entries[0].root);
        assert_eq!(entries[1].name, "storefront");
        assert_eq!(entries[1].manifests, ["package.json"]);
        fs::remove_dir_all(fixture).unwrap();
    }
}
