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
pub const SCHEMA_VERSION: i64 = 12;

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
             CREATE TABLE IF NOT EXISTS archived_projects (
                 id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE
             );
             CREATE TABLE IF NOT EXISTS pending_secret_cleanup (id TEXT PRIMARY KEY);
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
             );
             CREATE TABLE IF NOT EXISTS attempt_context(
                id TEXT PRIMARY KEY REFERENCES attempts(id) ON DELETE CASCADE,
                private INTEGER NOT NULL, source TEXT, duration_ms INTEGER, session_name TEXT
             );",
        )?;
        // Older development catalogs may already contain attempt_context.
        let has_session:bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('attempt_context') WHERE name='session_name')", [], |row| row.get(0))?;
        if !has_session {
            tx.execute_batch("ALTER TABLE attempt_context ADD COLUMN session_name TEXT;")?;
        }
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
        crate::runtime_recipe::Requirement::validate_all(requirements).map_err(StoreError::Db)?;
        let json = serde_json::to_string(requirements)
            .map_err(|error| StoreError::Db(error.to_string()))?;
        self.conn.lock().execute(
            "INSERT OR REPLACE INTO recipe_runtimes(profile_id,requirements) VALUES(?1,?2)",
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

    pub fn archive(&self, id: &Id, archived: bool) -> Result<()> {
        let sql = if archived {
            "INSERT OR IGNORE INTO archived_projects VALUES(?1)"
        } else {
            "DELETE FROM archived_projects WHERE id=?1"
        };
        self.conn.lock().execute(sql, [id.as_str()])?;
        Ok(())
    }

    pub fn list_projects(&self) -> Result<Vec<Project>> {
        self.projects_by_archive(false)
    }

    pub fn projects_by_archive(&self, archived: bool) -> Result<Vec<Project>> {
        let conn = self.conn.lock();
        let mut stmt = conn
            .prepare("SELECT id, origin_kind, local_ref, name, icon FROM projects WHERE (id IN (SELECT id FROM archived_projects))=?1 ORDER BY name")?;
        let rows = stmt.query_map([archived], |row| {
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

    /// Commit catalog changes first. A failed keyring operation stays retryable across restarts.
    pub fn purge(&self, id: &Id, project: bool) -> Result<()> {
        use crate::sessions::SessionTarget;
        let sessions = self.sessions()?;
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        let ids = {
            let mut query = tx.prepare(if project {
                "SELECT id FROM run_profiles WHERE project_id=?1"
            } else {
                "SELECT id FROM run_profiles WHERE id=?1"
            })?;
            let rows = query.query_map([id.as_str()], |row| row.get::<_, String>(0))?;
            rows.collect::<std::result::Result<Vec<_>, _>>()?
        };
        for profile in &ids {
            tx.execute("INSERT OR IGNORE INTO pending_secret_cleanup SELECT profile_id FROM profile_secrets WHERE profile_id=?1",[profile])?;
        }
        for mut session in sessions {
            let mut dirty = false;
            for item in &mut session.items {
                match &mut item.target {
                    SessionTarget::RunProfile { value } if ids.contains(value) => value.clear(),
                    SessionTarget::InstalledApp { value } if project && value == id.as_str() => {
                        value.clear()
                    }
                    SessionTarget::File { app, value }
                        if project && app.as_deref() == Some(id.as_str()) =>
                    {
                        *app = None;
                        // Never silently substitute the system default for a lost association.
                        value.clear();
                    }
                    _ => continue,
                }
                dirty = true;
            }
            if dirty {
                let json = serde_json::to_string(&session.items)
                    .map_err(|e| StoreError::Db(e.to_string()))?;
                tx.execute("INSERT OR REPLACE INTO session_compositions(session_id,category,items) VALUES(?1,?2,?3)",params![session.id.as_str(),session.category,json])?;
            }
        }
        tx.execute(
            if project {
                "DELETE FROM projects WHERE id=?1"
            } else {
                "DELETE FROM run_profiles WHERE id=?1"
            },
            [id.as_str()],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn clean_secrets(&self, mut erase: impl FnMut(&Id) -> bool) -> Result<usize> {
        let pending = {
            let conn = self.conn.lock();
            let mut stmt = conn.prepare("SELECT id FROM pending_secret_cleanup")?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            rows.collect::<std::result::Result<Vec<_>, _>>()?
        };
        let mut left = 0;
        for key in pending {
            if erase(&Id::from_string(&key)) {
                self.conn
                    .lock()
                    .execute("DELETE FROM pending_secret_cleanup WHERE id=?1", [key])?;
            } else {
                left += 1
            }
        }
        Ok(left)
    }

    /// Resolve paths by component, preserving explicit external working directories.
    pub fn relocation(&self, id: &Id, new_ref: &str) -> Result<Vec<(RunProfile, String, String)>> {
        use std::path::{Component, Path};
        let project = self
            .list_projects()?
            .into_iter()
            .find(|p| &p.id == id)
            .ok_or_else(|| StoreError::Db("Project not found".into()))?;
        let old = Path::new(&project.local_ref);
        let new = Path::new(new_ref);
        let portable = project.origin_kind == OriginKind::Portable;
        let mut plan = Vec::new();
        for profile in self.list_profiles(id)? {
            let cwd = Path::new(&profile.dir);
            let dir = if portable && cwd == old.parent().unwrap_or(old) {
                new.parent().unwrap_or(new).to_owned()
            } else if !portable
                && cwd.starts_with(old)
                && !cwd.components().any(|c| c == Component::ParentDir)
            {
                let tail = cwd.strip_prefix(old).unwrap();
                if tail.as_os_str().is_empty() {
                    new.to_owned()
                } else {
                    new.join(tail)
                }
            } else {
                cwd.to_owned()
            };
            let cmd = if portable && Path::new(&profile.command) == old {
                new_ref.to_owned()
            } else {
                profile.command.clone()
            };
            plan.push((profile, dir.to_string_lossy().into_owned(), cmd));
        }
        Ok(plan)
    }

    pub fn repair_path(&self, id: &Id, new_ref: &str) -> Result<()> {
        let plan = self.relocation(id, new_ref)?;
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        tx.execute(
            "UPDATE projects SET local_ref=?2 WHERE id=?1",
            params![id.as_str(), new_ref],
        )?;
        for (profile, dir, cmd) in plan {
            if dir == profile.dir && cmd == profile.command {
                continue;
            }
            if tx.execute("UPDATE run_profiles SET dir=?2,command=?3,revision=revision+1 WHERE id=?1 AND revision=?4",params![profile.id.as_str(),dir,cmd,profile.revision])?!=1{
                return Err(StoreError::Db("Profile changed during relocation. Review paths again.".into()))
            }
            for sql in [
                "DELETE FROM profile_runtime_bins WHERE profile_id=?1",
                "DELETE FROM step_success WHERE profile_id=?1",
            ] {
                tx.execute(sql, [profile.id.as_str()])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// Insert or update a run profile keyed by its stable id (P04). Args and the
    /// environment map, preparation steps and readiness are stored as JSON.
    pub fn upsert_profile(&self, p: &RunProfile) -> Result<()> {
        self.write_profile(p, None)
    }
    pub fn write_profile(
        &self,
        p: &RunProfile,
        requirements: Option<&[crate::runtime_recipe::Requirement]>,
    ) -> Result<()> {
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
        if let Some(requirements) = requirements {
            crate::runtime_recipe::Requirement::validate_all(requirements)
                .map_err(StoreError::Db)?;
            let json =
                serde_json::to_string(requirements).map_err(|e| StoreError::Db(e.to_string()))?;
            tx.execute(
                "INSERT OR REPLACE INTO recipe_runtimes(profile_id,requirements) VALUES(?1,?2)",
                params![p.id.as_str(), json],
            )?;
            tx.execute(
                "DELETE FROM profile_runtime_bins WHERE profile_id=?1",
                [p.id.as_str()],
            )?;
            tx.execute(
                "DELETE FROM step_success WHERE profile_id=?1",
                [p.id.as_str()],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// List the profiles of a project, ordered by name (P04).
    pub fn all_memberships(&self) -> Result<BTreeMap<String, Vec<String>>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare("SELECT project_id,group_id FROM memberships")?;
        let mut result = BTreeMap::<String, Vec<String>>::new();
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            result.entry(row.get(0)?).or_default().push(row.get(1)?);
        }
        Ok(result)
    }
    pub fn list_profiles(&self, project_id: &Id) -> Result<Vec<RunProfile>> {
        self.catalog_profiles(Some(project_id))
    }
    pub fn catalog_profiles(&self, project_id: Option<&Id>) -> Result<Vec<RunProfile>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT p.id, p.project_id, p.name, p.revision, p.dir, p.command, p.args_json, p.env_json, o.steps_json, o.readiness_json
             FROM run_profiles p LEFT JOIN profile_options o ON o.profile_id = p.id WHERE p.project_id = ?1 OR (?1 IS NULL AND p.project_id NOT IN (SELECT id FROM archived_projects)) ORDER BY p.name",
        )?;
        let rows = stmt.query_map(params![project_id.map(Id::as_str)], |row| {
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

    /// Time only catalog reads and serialization, excluding fixture creation and IPC.
    #[test]
    fn bulk_catalog_scales_to_500() {
        use std::time::Instant;
        let db = Store::open_in_memory().unwrap();
        let mut previous = 0;
        for size in [10, 100, 500] {
            for i in previous..size {
                let dir = format!("/projects/{i}");
                let p = Project::new(OriginKind::Folder, &dir, format!("Project {i}"));
                db.upsert_project(&p).unwrap();
                db.upsert_profile(&RunProfile::new(p.id.clone(), "Dev", &dir, "node", vec![]))
                    .unwrap();
            }
            previous = size;
            let mut times = Vec::new();
            for _ in 0..21 {
                let start = Instant::now();
                let profiles = db.catalog_profiles(None).unwrap();
                let memberships = db.all_memberships().unwrap();
                assert_eq!(profiles.len(), size);
                std::hint::black_box(serde_json::to_vec(&(profiles, memberships)).unwrap());
                times.push(start.elapsed());
            }
            times.sort();
            eprintln!(
                "{size} profiles · median {:?} · p95 {:?}",
                times[10], times[19]
            );
        }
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
    fn relocate_profile_paths_and_keep_external_dirs() {
        let db = Store::open_in_memory().unwrap();
        let p = sample();
        db.upsert_project(&p).unwrap();
        for path in [
            "/home/dev/storefront",
            "/home/dev/storefront/api",
            "/home/dev/storefront2",
        ] {
            db.upsert_profile(&RunProfile::new(p.id.clone(), path, path, "npm", vec![]))
                .unwrap();
        }
        db.repair_path(&p.id, "/moved").unwrap();
        let profiles = db.list_profiles(&p.id).unwrap();
        for path in ["/moved", "/moved/api", "/home/dev/storefront2"] {
            assert!(profiles
                .iter()
                .any(|x| std::path::Path::new(&x.dir) == std::path::Path::new(path)));
        }
    }

    #[test]
    fn archive_restore_and_retry_vault_cleanup() {
        let db = Store::open_in_memory().unwrap();
        let p = sample();
        db.upsert_project(&p).unwrap();
        let profile = RunProfile::new(p.id.clone(), "dev", "/dev", "npm", vec![]);
        db.upsert_profile(&profile).unwrap();
        db.mark_profile_secret(&profile.id).unwrap();
        db.save_session("sample".into(), vec![profile.id.clone()])
            .unwrap();
        db.archive(&p.id, true).unwrap();
        assert!(db.list_projects().unwrap().is_empty());
        db.archive(&p.id, false).unwrap();
        assert_eq!(db.list_profiles(&p.id).unwrap().len(), 1);
        db.purge(&p.id, true).unwrap();
        assert_eq!(db.sessions().unwrap()[0].items[0].target.value(), "");
        assert_eq!(db.clean_secrets(|_| false).unwrap(), 1);
        assert_eq!(db.clean_secrets(|id| id == &profile.id).unwrap(), 0);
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
