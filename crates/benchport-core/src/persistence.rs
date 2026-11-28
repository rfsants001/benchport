//! Local persistence of the catalog (SDD §3.2, T08/P01/P13/P20).
//!
//! Configuration and metadata live in a single SQLite database with a versioned
//! schema. Writes that must stay consistent are wrapped in a transaction, and a
//! moved folder is repaired in place (`Locate folder`) without changing a
//! project's identity. Output retention (the append-only spool) is deliberately
//! a separate concern and not stored here.

use crate::domain::{OriginKind, Project};
use crate::id::Id;
use parking_lot::Mutex;
use rusqlite::{params, Connection};

/// Current logical schema version. Bump when adding a migration step.
pub const SCHEMA_VERSION: i64 = 1;

/// Errors from the local store.
#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("database error: {0}")]
    Db(String),
}

impl From<rusqlite::Error> for StoreError {
    fn from(e: rusqlite::Error) -> Self {
        StoreError::Db(e.to_string())
    }
}

type Result<T> = std::result::Result<T, StoreError>;

/// The local catalog store. Cheap to clone the handle via `Arc` in the shell.
pub struct Store {
    conn: Mutex<Connection>,
}

fn origin_to_str(kind: &OriginKind) -> &'static str {
    match kind {
        OriginKind::Folder => "folder",
        OriginKind::InstalledApp => "installed_app",
        OriginKind::Portable => "portable",
    }
}

fn origin_from_str(s: &str) -> OriginKind {
    match s {
        "installed_app" => OriginKind::InstalledApp,
        "portable" => OriginKind::Portable,
        _ => OriginKind::Folder,
    }
}

impl Store {
    /// Open (creating if needed) a database at `path` and run migrations.
    pub fn open(path: &str) -> Result<Self> {
        let conn = Connection::open(path)?;
        let store = Store {
            conn: Mutex::new(conn),
        };
        store.migrate()?;
        Ok(store)
    }

    /// An in-memory store for tests.
    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        let store = Store {
            conn: Mutex::new(conn),
        };
        store.migrate()?;
        Ok(store)
    }

    /// Create tables if missing and record the schema version. Idempotent, so
    /// an interrupted first run simply re-runs it on next open.
    fn migrate(&self) -> Result<()> {
        let conn = self.conn.lock();
        conn.execute_batch(
            "BEGIN;
             CREATE TABLE IF NOT EXISTS meta (
                 key   TEXT PRIMARY KEY,
                 value TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS projects (
                 id          TEXT PRIMARY KEY,
                 origin_kind TEXT NOT NULL,
                 local_ref   TEXT NOT NULL,
                 name        TEXT NOT NULL,
                 icon        TEXT
             );
             COMMIT;",
        )?;
        conn.execute(
            "INSERT INTO meta(key, value) VALUES('schema_version', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![SCHEMA_VERSION.to_string()],
        )?;
        Ok(())
    }

    pub fn schema_version(&self) -> Result<i64> {
        let conn = self.conn.lock();
        let v: String = conn.query_row(
            "SELECT value FROM meta WHERE key = 'schema_version'",
            [],
            |row| row.get(0),
        )?;
        Ok(v.parse().unwrap_or(0))
    }

    /// Insert or update a project. Identity (`id`) is the primary key, so a
    /// rename or path change updates the row without creating a duplicate (T01).
    pub fn upsert_project(&self, p: &Project) -> Result<()> {
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO projects(id, origin_kind, local_ref, name, icon)
             VALUES(?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(id) DO UPDATE SET
                 origin_kind = excluded.origin_kind,
                 local_ref   = excluded.local_ref,
                 name        = excluded.name,
                 icon        = excluded.icon",
            params![
                p.id.as_str(),
                origin_to_str(&p.origin_kind),
                p.local_ref,
                p.name,
                p.icon,
            ],
        )?;
        Ok(())
    }

    pub fn list_projects(&self) -> Result<Vec<Project>> {
        let conn = self.conn.lock();
        let mut stmt = conn
            .prepare("SELECT id, origin_kind, local_ref, name, icon FROM projects ORDER BY name")?;
        let rows = stmt.query_map([], |row| {
            let id: String = row.get(0)?;
            let origin: String = row.get(1)?;
            Ok(Project {
                id: Id::from_string(id),
                origin_kind: origin_from_str(&origin),
                local_ref: row.get(2)?,
                name: row.get(3)?,
                icon: row.get(4)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    /// Remove a project registration. The underlying files are untouched (A01).
    pub fn delete_project(&self, id: &Id) -> Result<()> {
        let conn = self.conn.lock();
        conn.execute("DELETE FROM projects WHERE id = ?1", params![id.as_str()])?;
        Ok(())
    }

    /// Repair a moved folder (`Locate folder`): change only `local_ref`,
    /// preserving identity, name and everything else (A01/P01).
    pub fn repair_path(&self, id: &Id, new_ref: &str) -> Result<()> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE projects SET local_ref = ?2 WHERE id = ?1",
            params![id.as_str(), new_ref],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Project {
        Project::new(OriginKind::Folder, "/home/dev/storefront", "Storefront")
    }

    #[test]
    fn migrate_sets_schema_version() {
        let store = Store::open_in_memory().unwrap();
        assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
    }

    #[test]
    fn upsert_and_list_roundtrip() {
        let store = Store::open_in_memory().unwrap();
        let p = sample();
        store.upsert_project(&p).unwrap();
        let listed = store.list_projects().unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, p.id);
        assert_eq!(listed[0].name, "Storefront");
        assert_eq!(listed[0].local_ref, "/home/dev/storefront");
    }

    #[test]
    fn upsert_same_id_updates_not_duplicates() {
        let store = Store::open_in_memory().unwrap();
        let mut p = sample();
        store.upsert_project(&p).unwrap();
        p.name = "Store".into();
        store.upsert_project(&p).unwrap();
        let listed = store.list_projects().unwrap();
        assert_eq!(listed.len(), 1, "same id must update, not duplicate");
        assert_eq!(listed[0].name, "Store");
    }

    #[test]
    fn repair_path_preserves_identity() {
        let store = Store::open_in_memory().unwrap();
        let p = sample();
        store.upsert_project(&p).unwrap();
        store
            .repair_path(&p.id, "/new/location/storefront")
            .unwrap();
        let listed = store.list_projects().unwrap();
        assert_eq!(
            listed[0].id, p.id,
            "Locate folder keeps the same project id"
        );
        assert_eq!(listed[0].name, "Storefront", "other fields are preserved");
        assert_eq!(listed[0].local_ref, "/new/location/storefront");
    }

    #[test]
    fn projects_persist_across_reopen() {
        let dir = std::env::temp_dir();
        let path = dir
            .join(format!("benchport-test-{}.db", uuid::Uuid::new_v4()))
            .to_string_lossy()
            .to_string();
        let p = sample();
        {
            let store = Store::open(&path).unwrap();
            store.upsert_project(&p).unwrap();
        }
        // Reopen a fresh connection to the same file.
        let store = Store::open(&path).unwrap();
        let listed = store.list_projects().unwrap();
        assert_eq!(listed.len(), 1, "catalog must survive a restart (P20)");
        assert_eq!(listed[0].id, p.id);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn delete_removes_only_the_target() {
        let store = Store::open_in_memory().unwrap();
        let a = sample();
        let b = Project::new(OriginKind::Portable, "/bin/tool", "Tool");
        store.upsert_project(&a).unwrap();
        store.upsert_project(&b).unwrap();
        store.delete_project(&a.id).unwrap();
        let listed = store.list_projects().unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, b.id);
    }
}
