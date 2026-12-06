//! Local persistence of the catalog (SDD §3.2, T08/P01/P13/P20).
//!
//! Configuration and metadata live in a single SQLite database with a versioned
//! schema. Writes that must stay consistent are wrapped in a transaction, and a
//! moved folder is repaired in place (`Locate folder`) without changing a
//! project's identity. Output retention (the append-only spool) is deliberately
//! a separate concern and not stored here.

use crate::domain::{Group, OriginKind, Project, RunProfile};
use crate::id::Id;
use parking_lot::Mutex;
use rusqlite::{params, Connection};
use std::collections::BTreeMap;

/// Current logical schema version. Bump when adding a migration step.
pub const SCHEMA_VERSION: i64 = 11;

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
        conn.pragma_update(None, "foreign_keys", true)?;
        let store = Store {
            conn: Mutex::new(conn),
        };
        store.migrate()?;
        Ok(store)
    }

    /// An in-memory store for tests.
    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        conn.pragma_update(None, "foreign_keys", true)?;
        let store = Store {
            conn: Mutex::new(conn),
        };
        store.migrate()?;
        Ok(store)
    }

    /// Create tables if missing and record the schema version. Idempotent, so
    /// an interrupted first run simply re-runs it on next open.
    fn migrate(&self) -> Result<()> {
        use rusqlite::OptionalExtension;
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
        )?;
        let version = tx
            .query_row(
                "SELECT value FROM meta WHERE key = 'schema_version'",
                [],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        if let Some(version) = version {
            let version = version
                .parse::<i64>()
                .map_err(|_| StoreError::Db("Catalog schema version is invalid.".into()))?;
            if version > SCHEMA_VERSION {
                return Err(StoreError::Db(format!(
                    "Catalog requires a newer Benchport version (schema {version})."
                )));
            }
        }
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS projects (
                 id          TEXT PRIMARY KEY,
                 origin_kind TEXT NOT NULL,
                 local_ref   TEXT NOT NULL,
                 name        TEXT NOT NULL,
                 icon        TEXT
             );
             CREATE TABLE IF NOT EXISTS run_profiles (
                 id         TEXT PRIMARY KEY,
                 project_id TEXT NOT NULL,
                 name       TEXT NOT NULL,
                 revision   INTEGER NOT NULL,
                 dir        TEXT NOT NULL,
                 command    TEXT NOT NULL,
                 args_json  TEXT NOT NULL,
                 env_json   TEXT NOT NULL,
                 FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
             );
             CREATE TABLE IF NOT EXISTS groups (
                 id    TEXT PRIMARY KEY,
                 name  TEXT NOT NULL,
                 color TEXT
             );
             CREATE TABLE IF NOT EXISTS memberships (
                 project_id TEXT NOT NULL,
                 group_id   TEXT NOT NULL,
                 PRIMARY KEY (project_id, group_id),
                 FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
                 FOREIGN KEY(group_id)   REFERENCES groups(id)   ON DELETE CASCADE
             );
             CREATE TABLE IF NOT EXISTS configured_runtimes (
                 directory TEXT PRIMARY KEY,
                 bins_json TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS profile_runtime_bins (
                 profile_id TEXT PRIMARY KEY REFERENCES run_profiles(id) ON DELETE CASCADE,
                 directory TEXT NOT NULL,
                 bins_json TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS recipe_runtimes (
                 profile_id TEXT PRIMARY KEY REFERENCES run_profiles(id) ON DELETE CASCADE,
                 requirements TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS profile_options (
                 profile_id TEXT PRIMARY KEY REFERENCES run_profiles(id) ON DELETE CASCADE,
                 steps_json TEXT NOT NULL,
                 readiness_json TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS profile_secrets (
                 profile_id TEXT PRIMARY KEY REFERENCES run_profiles(id) ON DELETE CASCADE
             );
             CREATE TABLE IF NOT EXISTS profile_dependencies (
                 consumer TEXT NOT NULL REFERENCES run_profiles(id) ON DELETE CASCADE,
                 provider TEXT NOT NULL REFERENCES run_profiles(id) ON DELETE CASCADE,
                 PRIMARY KEY (consumer, provider)
             );
             CREATE TABLE IF NOT EXISTS saved_sessions (
                 id TEXT PRIMARY KEY,
                 name TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS session_profiles (
                 session_id TEXT NOT NULL REFERENCES saved_sessions(id) ON DELETE CASCADE,
                 profile_id TEXT NOT NULL REFERENCES run_profiles(id) ON DELETE CASCADE,
                 PRIMARY KEY (session_id, profile_id)
             );
             CREATE TABLE IF NOT EXISTS session_compositions (
                 session_id TEXT PRIMARY KEY REFERENCES saved_sessions(id) ON DELETE CASCADE,
                 category TEXT NOT NULL,
                 items TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS group_options (
                 group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
                 description TEXT NOT NULL,
                 icon TEXT NOT NULL,
                 parent TEXT REFERENCES groups(id) ON DELETE SET NULL,
                 pinned INTEGER NOT NULL,
                 position INTEGER NOT NULL,
                 favorite_session TEXT REFERENCES saved_sessions(id) ON DELETE SET NULL
             );
             CREATE TABLE IF NOT EXISTS step_success (
                 profile_id TEXT NOT NULL REFERENCES run_profiles(id) ON DELETE CASCADE,
                 step_id TEXT NOT NULL,
                 signature TEXT NOT NULL,
                 PRIMARY KEY (profile_id, step_id)
             );
             CREATE TABLE IF NOT EXISTS attempts (
                 id          TEXT PRIMARY KEY,
                 project_id  TEXT NOT NULL,
                 project     TEXT NOT NULL,
                 profile     TEXT NOT NULL,
                 command     TEXT NOT NULL,
                 directory   TEXT NOT NULL,
                 started_ms  INTEGER NOT NULL,
                 status      TEXT NOT NULL,
                 exit_code   INTEGER,
                 truncated   INTEGER NOT NULL DEFAULT 0
             );",
        )?;
        tx.execute(
            "INSERT INTO meta(key, value) VALUES('schema_version', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![SCHEMA_VERSION.to_string()],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn profile_runtime_bins(&self, profile: &Id, directory: &str) -> Result<Vec<String>> {
        use rusqlite::OptionalExtension;
        let data: Option<String> = self
            .conn
            .lock()
            .query_row(
                "SELECT bins_json FROM profile_runtime_bins WHERE profile_id=?1 AND directory=?2",
                params![profile.as_str(), directory],
                |row| row.get(0),
            )
            .optional()?;
        data.map(|value| {
            serde_json::from_str(&value).map_err(|error| StoreError::Db(error.to_string()))
        })
        .unwrap_or_else(|| Ok(Vec::new()))
    }

    pub fn save_profile_runtime_bins(
        &self,
        profile: &Id,
        directory: &str,
        bins: &[String],
    ) -> Result<()> {
        let json =
            serde_json::to_string(bins).map_err(|error| StoreError::Db(error.to_string()))?;
        self.conn.lock().execute(
            "INSERT INTO profile_runtime_bins(profile_id,directory,bins_json) VALUES(?1,?2,?3)
             ON CONFLICT(profile_id) DO UPDATE SET directory=excluded.directory,bins_json=excluded.bins_json",
            params![profile.as_str(), directory, json],
        )?;
        Ok(())
    }

    pub fn recipe_runtimes(&self, profile: &Id) -> Result<Vec<crate::runtime_recipe::Requirement>> {
        use rusqlite::OptionalExtension;
        let data: Option<String> = self
            .conn
            .lock()
            .query_row(
                "SELECT requirements FROM recipe_runtimes WHERE profile_id=?1",
                [profile.as_str()],
                |row| row.get(0),
            )
            .optional()?;
        data.map(|value| {
            serde_json::from_str(&value).map_err(|error| StoreError::Db(error.to_string()))
        })
        .unwrap_or_else(|| Ok(Vec::new()))
    }

    pub fn save_recipe_runtimes(
        &self,
        profile: &Id,
        requirements: &[crate::runtime_recipe::Requirement],
    ) -> Result<()> {
        if requirements.is_empty() {
            return Ok(());
        }
        let json = serde_json::to_string(requirements)
            .map_err(|error| StoreError::Db(error.to_string()))?;
        self.conn.lock().execute(
            "INSERT INTO recipe_runtimes(profile_id,requirements) VALUES(?1,?2)",
            params![profile.as_str(), json],
        )?;
        Ok(())
    }

    pub fn runtime_bins(&self, directory: &str) -> Result<Vec<String>> {
        use rusqlite::OptionalExtension;
        let value: Option<String> = self
            .conn
            .lock()
            .query_row(
                "SELECT bins_json FROM configured_runtimes WHERE directory=?1",
                [directory],
                |row| row.get(0),
            )
            .optional()?;
        value
            .map(|value| {
                serde_json::from_str(&value).map_err(|error| StoreError::Db(error.to_string()))
            })
            .unwrap_or_else(|| Ok(Vec::new()))
    }

    pub fn save_runtime_bins(&self, directory: &str, bins: &[String]) -> Result<()> {
        let value =
            serde_json::to_string(bins).map_err(|error| StoreError::Db(error.to_string()))?;
        self.conn.lock().execute(
            "INSERT INTO configured_runtimes(directory,bins_json) VALUES(?1,?2)
             ON CONFLICT(directory) DO UPDATE SET bins_json=excluded.bins_json",
            params![directory, value],
        )?;
        Ok(())
    }

    pub(crate) fn history_conn(&self) -> parking_lot::MutexGuard<'_, Connection> {
        self.conn.lock()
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

    /// Insert or update a run profile keyed by its stable id (P04). Args and the
    /// environment map, preparation steps and readiness are stored as JSON.
    pub fn upsert_profile(&self, p: &RunProfile) -> Result<()> {
        let args_json =
            serde_json::to_string(&p.args).map_err(|e| StoreError::Db(e.to_string()))?;
        let env_json = serde_json::to_string(&p.env).map_err(|e| StoreError::Db(e.to_string()))?;
        let steps = serde_json::to_string(&p.steps).map_err(|e| StoreError::Db(e.to_string()))?;
        let readiness =
            serde_json::to_string(&p.readiness).map_err(|e| StoreError::Db(e.to_string()))?;
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO run_profiles(id, project_id, name, revision, dir, command, args_json, env_json)
             VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET
                 name = excluded.name, revision = excluded.revision, dir = excluded.dir,
                 command = excluded.command, args_json = excluded.args_json, env_json = excluded.env_json",
            params![
                p.id.as_str(),
                p.project_id.as_str(),
                p.name,
                p.revision,
                p.dir,
                p.command,
                args_json,
                env_json,
            ],
        )?;
        tx.execute(
            "INSERT INTO profile_options(profile_id, steps_json, readiness_json) VALUES(?1, ?2, ?3)
             ON CONFLICT(profile_id) DO UPDATE SET steps_json = excluded.steps_json, readiness_json = excluded.readiness_json",
            params![p.id.as_str(), steps, readiness],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// List the profiles of a project, ordered by name (P04).
    pub fn list_profiles(&self, project_id: &Id) -> Result<Vec<RunProfile>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT p.id, p.project_id, p.name, p.revision, p.dir, p.command, p.args_json, p.env_json, o.steps_json, o.readiness_json
             FROM run_profiles p LEFT JOIN profile_options o ON o.profile_id = p.id WHERE p.project_id = ?1 ORDER BY p.name",
        )?;
        let rows = stmt.query_map(params![project_id.as_str()], |row| {
            let args_json: String = row.get(6)?;
            let env_json: String = row.get(7)?;
            let args: Vec<String> = serde_json::from_str(&args_json).unwrap_or_default();
            let env: BTreeMap<String, String> = serde_json::from_str(&env_json).unwrap_or_default();
            Ok(RunProfile {
                id: Id::from_string(row.get::<_, String>(0)?),
                project_id: Id::from_string(row.get::<_, String>(1)?),
                name: row.get(2)?,
                revision: row.get(3)?,
                dir: row.get(4)?,
                command: row.get(5)?,
                args,
                env,
                steps: row
                    .get::<_, Option<String>>(8)?
                    .and_then(|value| serde_json::from_str(&value).ok())
                    .unwrap_or_default(),
                readiness: row
                    .get::<_, Option<String>>(9)?
                    .and_then(|value| serde_json::from_str(&value).ok())
                    .flatten(),
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn mark_profile_secret(&self, profile: &Id) -> Result<()> {
        self.conn.lock().execute(
            "INSERT OR IGNORE INTO profile_secrets(profile_id) VALUES(?1)",
            [profile.as_str()],
        )?;
        Ok(())
    }

    pub fn profile_has_secrets(&self, profile: &Id) -> Result<bool> {
        Ok(self.conn.lock().query_row(
            "SELECT EXISTS(SELECT 1 FROM profile_secrets WHERE profile_id = ?1)",
            [profile.as_str()],
            |row| row.get(0),
        )?)
    }

    pub fn delete_profile(&self, id: &Id) -> Result<()> {
        let conn = self.conn.lock();
        conn.execute(
            "DELETE FROM run_profiles WHERE id = ?1",
            params![id.as_str()],
        )?;
        Ok(())
    }

    /// Insert or update a group (P03).
    pub fn upsert_group(&self, g: &Group) -> Result<()> {
        use rusqlite::OptionalExtension;
        if g.name.trim().is_empty() {
            return Err(StoreError::Db("Name the group.".to_owned()));
        }
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        let mut ancestor = g.parent.clone();
        let mut visited = std::collections::BTreeSet::new();
        while let Some(id) = ancestor {
            if id == g.id || !visited.insert(id.clone()) {
                return Err(StoreError::Db("A group cannot contain itself.".to_owned()));
            }
            ancestor = tx
                .query_row(
                    "SELECT parent FROM group_options WHERE group_id = ?1",
                    [id.as_str()],
                    |row| row.get::<_, Option<String>>(0),
                )
                .optional()?
                .flatten()
                .map(Id::from_string);
        }
        tx.execute(
            "INSERT INTO groups(id, name, color) VALUES(?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, color = excluded.color",
            params![g.id.as_str(), g.name, g.color],
        )?;
        tx.execute(
            "INSERT INTO group_options(group_id, description, icon, parent, pinned, position, favorite_session)
             VALUES(?1,?2,?3,?4,?5,?6,?7)
             ON CONFLICT(group_id) DO UPDATE SET description = excluded.description, icon = excluded.icon,
                parent = excluded.parent, pinned = excluded.pinned, position = excluded.position, favorite_session = excluded.favorite_session",
            params![g.id.as_str(), g.description, g.icon, g.parent.as_ref().map(Id::as_str), g.pinned,
                g.position, g.favorite_session.as_ref().map(Id::as_str)],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn list_groups(&self) -> Result<Vec<Group>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT g.id, g.name, g.color, o.description, o.icon, o.parent, o.pinned, o.position, o.favorite_session
             FROM groups g LEFT JOIN group_options o ON o.group_id = g.id
             ORDER BY coalesce(o.pinned, 0) DESC, coalesce(o.position, 0), g.name"
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Group {
                id: Id::from_string(row.get::<_, String>(0)?),
                name: row.get(1)?,
                color: row.get(2)?,
                description: row.get::<_, Option<String>>(3)?.unwrap_or_default(),
                icon: row.get::<_, Option<String>>(4)?.unwrap_or_default(),
                parent: row.get::<_, Option<String>>(5)?.map(Id::from_string),
                pinned: row.get::<_, Option<bool>>(6)?.unwrap_or_default(),
                position: row.get::<_, Option<i64>>(7)?.unwrap_or_default(),
                favorite_session: row.get::<_, Option<String>>(8)?.map(Id::from_string),
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Delete a group. Projects and their state are untouched; only the
    /// association rows are removed via cascade (P03: deleting a group keeps
    /// its projects).
    pub fn delete_group(&self, id: &Id) -> Result<()> {
        let conn = self.conn.lock();
        conn.execute("DELETE FROM groups WHERE id = ?1", params![id.as_str()])?;
        Ok(())
    }

    /// Add a project to a group. The association is unique (A03); adding twice
    /// is a safe no-op.
    pub fn assign_to_group(&self, project_id: &Id, group_id: &Id) -> Result<()> {
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO memberships(project_id, group_id) VALUES(?1, ?2)
             ON CONFLICT(project_id, group_id) DO NOTHING",
            params![project_id.as_str(), group_id.as_str()],
        )?;
        Ok(())
    }

    pub fn remove_from_group(&self, project_id: &Id, group_id: &Id) -> Result<()> {
        let conn = self.conn.lock();
        conn.execute(
            "DELETE FROM memberships WHERE project_id = ?1 AND group_id = ?2",
            params![project_id.as_str(), group_id.as_str()],
        )?;
        Ok(())
    }

    /// The ids of a project's groups.
    pub fn groups_of_project(&self, project_id: &Id) -> Result<Vec<Id>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare("SELECT group_id FROM memberships WHERE project_id = ?1")?;
        let rows = stmt.query_map(params![project_id.as_str()], |row| {
            Ok(Id::from_string(row.get::<_, String>(0)?))
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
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

    #[test]
    fn profiles_roundtrip_args_and_env() {
        let store = Store::open_in_memory().unwrap();
        let p = sample();
        store.upsert_project(&p).unwrap();
        let mut prof = RunProfile::new(
            p.id.clone(),
            "Develop",
            "/home/dev/storefront",
            "npm",
            vec!["run".into(), "dev".into()],
        );
        prof.env.insert("NODE_ENV".into(), "development".into());
        store.upsert_profile(&prof).unwrap();

        let listed = store.list_profiles(&p.id).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].name, "Develop");
        assert_eq!(listed[0].args, vec!["run".to_string(), "dev".to_string()]);
        assert_eq!(listed[0].env.get("NODE_ENV").unwrap(), "development");
    }

    #[test]
    fn profiles_are_scoped_to_their_project() {
        let store = Store::open_in_memory().unwrap();
        let a = sample();
        let b = Project::new(OriginKind::Folder, "/home/dev/api", "Orders API");
        store.upsert_project(&a).unwrap();
        store.upsert_project(&b).unwrap();
        store
            .upsert_profile(&RunProfile::new(a.id.clone(), "Dev", "/a", "npm", vec![]))
            .unwrap();
        store
            .upsert_profile(&RunProfile::new(b.id.clone(), "Serve", "/b", "uv", vec![]))
            .unwrap();
        assert_eq!(store.list_profiles(&a.id).unwrap().len(), 1);
        assert_eq!(store.list_profiles(&b.id).unwrap()[0].name, "Serve");
    }

    #[test]
    fn deleting_a_project_cascades_to_its_profiles() {
        let store = Store::open_in_memory().unwrap();
        let p = sample();
        store.upsert_project(&p).unwrap();
        store
            .upsert_profile(&RunProfile::new(p.id.clone(), "Dev", "/a", "npm", vec![]))
            .unwrap();
        store.delete_project(&p.id).unwrap();
        assert_eq!(
            store.list_profiles(&p.id).unwrap().len(),
            0,
            "profiles are removed with their project"
        );
    }

    #[test]
    fn membership_is_unique_and_many_to_many() {
        let store = Store::open_in_memory().unwrap();
        let p = sample();
        store.upsert_project(&p).unwrap();
        let g1 = Group::new("Aurora Store", Some("#903d24".into()));
        let g2 = Group::new("Tools", None);
        store.upsert_group(&g1).unwrap();
        store.upsert_group(&g2).unwrap();

        store.assign_to_group(&p.id, &g1.id).unwrap();
        store.assign_to_group(&p.id, &g1.id).unwrap(); // duplicate is a no-op
        store.assign_to_group(&p.id, &g2.id).unwrap();

        let mut groups = store.groups_of_project(&p.id).unwrap();
        groups.sort();
        let mut expected = vec![g1.id.clone(), g2.id.clone()];
        expected.sort();
        assert_eq!(groups, expected, "a project can be in two groups, uniquely");
    }

    #[test]
    fn deleting_a_group_keeps_its_projects() {
        let store = Store::open_in_memory().unwrap();
        let p = sample();
        store.upsert_project(&p).unwrap();
        let g = Group::new("Aurora Store", None);
        store.upsert_group(&g).unwrap();
        store.assign_to_group(&p.id, &g.id).unwrap();

        store.delete_group(&g.id).unwrap();

        assert_eq!(store.list_groups().unwrap().len(), 0);
        assert_eq!(
            store.list_projects().unwrap().len(),
            1,
            "deleting a group must preserve its projects (A03)"
        );
        assert_eq!(store.groups_of_project(&p.id).unwrap().len(), 0);
    }
}
