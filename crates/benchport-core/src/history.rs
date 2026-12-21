use crate::{Id, ProcState, Store, StoreError};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const OUTPUT_BYTES: usize = 512 * 1024;
const RETAIN_ATTEMPTS: i64 = 100;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Attempt {
    pub id: Id,
    pub project_id: String,
    pub project: String,
    pub profile: String,
    pub command: String,
    pub directory: String,
    pub started_ms: i64,
    pub status: String,
    pub exit_code: Option<i32>,
    pub truncated: bool,
    pub source: Option<String>,
    pub duration_ms: Option<i64>,
    pub private: bool,
    pub session_name: Option<String>,
}

impl Attempt {
    pub fn new(
        project_id: String,
        project: String,
        profile: String,
        command: &str,
        directory: &str,
        secrets: &[String],
    ) -> Self {
        Self {
            id: Id::new(),
            project_id,
            project,
            profile,
            command: redact(command.to_owned(), secrets),
            directory: redact(directory.to_owned(), secrets),
            started_ms: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis()
                .try_into()
                .unwrap_or(i64::MAX),
            status: "running".into(),
            exit_code: None,
            truncated: false,
            source: None,
            duration_ms: None,
            private: false,
            session_name: None,
        }
    }
}

fn redact(mut text: String, secrets: &[String]) -> String {
    let mut values: Vec<&str> = secrets
        .iter()
        .map(String::as_str)
        .filter(|s| !s.is_empty())
        .collect();
    values.sort_by_key(|secret| std::cmp::Reverse(secret.len()));
    for secret in values {
        text = text.replace(secret, "[redacted]");
    }
    text
}

pub struct History {
    directory: PathBuf,
    private: std::sync::atomic::AtomicBool,
    retention: std::sync::atomic::AtomicI64,
}

impl History {
    pub fn open(directory: PathBuf, store: &Store) -> Result<Self, StoreError> {
        fs::create_dir_all(&directory).map_err(io_error)?;
        store.history_conn().execute(
            "UPDATE attempts SET status = 'interrupted' WHERE status = 'running'",
            [],
        )?;
        Ok(Self {
            directory,
            private: false.into(),
            retention: RETAIN_ATTEMPTS.into(),
        })
    }

    pub fn options(&self, private: bool, retain: i64) {
        self.private
            .store(private, std::sync::atomic::Ordering::Release);
        self.retention
            .store(retain.clamp(10, 500), std::sync::atomic::Ordering::Release)
    }

    pub fn start(&self, store: &Store, attempt: &Attempt) -> Result<(), StoreError> {
        let mut conn = store.history_conn();
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO attempts(id, project_id, project, profile, command, directory, started_ms, status)
             VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![attempt.id.as_str(), attempt.project_id, attempt.project, attempt.profile, attempt.command, attempt.directory, attempt.started_ms, attempt.status],
        )?;
        let private = self.private.load(std::sync::atomic::Ordering::Acquire);
        tx.execute(
            "INSERT INTO attempt_context(id,private,source,session_name) VALUES(?1,?2,?3,?4)",
            params![
                attempt.id.as_str(),
                private,
                attempt.source,
                attempt.session_name
            ],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn finish(
        &self,
        store: &Store,
        id: &Id,
        state: &ProcState,
        output: String,
        gap: bool,
        secrets: &[String],
    ) -> Result<(), StoreError> {
        let (status, code) = match state {
            ProcState::Completed { code } => ("completed", Some(*code)),
            ProcState::Failed { code } => ("failed", *code),
            ProcState::Stopped => ("stopped", None),
            _ => return Ok(()),
        };
        let private: bool = store.history_conn().query_row(
            "SELECT EXISTS(SELECT 1 FROM attempt_context WHERE id=?1 AND private)",
            [id.as_str()],
            |r| r.get(0),
        )?;
        let output = if private {
            String::new()
        } else {
            redact(output, secrets)
        };
        let mut start = output.len().saturating_sub(OUTPUT_BYTES);
        while !output.is_char_boundary(start) {
            start += 1;
        }
        let truncated = gap || start > 0;
        // Metadata changes only after the spool is durable. A failed write can be retried.
        let filename = self.directory.join(format!("{id}.log"));
        let temporary = self.directory.join(format!("{id}.part"));
        let mut file = fs::File::create(&temporary).map_err(io_error)?;
        file.write_all(&output.as_bytes()[start..])
            .map_err(io_error)?;
        file.sync_all().map_err(io_error)?;
        drop(file);
        // A previous attempt can already have written the spool if SQLite failed.
        if filename.exists() {
            fs::remove_file(&filename).map_err(io_error)?;
        }
        fs::rename(&temporary, &filename).map_err(io_error)?;
        let connection = store.history_conn();
        connection.execute(
            "UPDATE attempts SET status = ?2, exit_code = ?3, truncated = ?4 WHERE id = ?1",
            params![id.as_str(), status, code, truncated],
        )?;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis()
            .try_into()
            .unwrap_or(i64::MAX);
        connection.execute("UPDATE attempt_context SET duration_ms=MAX(0, ?2-(SELECT started_ms FROM attempts WHERE id=?1)) WHERE id=?1",params![id.as_str(),now])?;
        let mut old = connection.prepare(
            "SELECT id FROM attempts WHERE status <> 'running' ORDER BY started_ms DESC, rowid DESC LIMIT -1 OFFSET ?1",
        )?;
        let expired = old
            .query_map(
                [self.retention.load(std::sync::atomic::Ordering::Acquire)],
                |row| row.get::<_, String>(0),
            )?
            .collect::<Result<Vec<_>, _>>()?;
        for id in expired {
            connection.execute("DELETE FROM attempts WHERE id = ?1", [&id])?;
            let _ = fs::remove_file(self.directory.join(format!("{id}.log")));
        }
        Ok(())
    }

    pub fn list(&self, store: &Store) -> Result<Vec<Attempt>, StoreError> {
        let connection = store.history_conn();
        let mut query = connection.prepare(
            "SELECT a.id, project_id, project, profile, command, directory, started_ms, status, exit_code, truncated, c.source, c.duration_ms, COALESCE(c.private,0), c.session_name
             FROM attempts a LEFT JOIN attempt_context c ON a.id=c.id ORDER BY started_ms DESC, a.rowid DESC LIMIT ?1",
        )?;
        let attempts = query.query_map(
            [self.retention.load(std::sync::atomic::Ordering::Acquire)],
            |row| {
                Ok(Attempt {
                    id: Id::from_string(row.get::<_, String>(0)?),
                    project_id: row.get(1)?,
                    project: row.get(2)?,
                    profile: row.get(3)?,
                    command: row.get(4)?,
                    directory: row.get(5)?,
                    started_ms: row.get(6)?,
                    status: row.get(7)?,
                    exit_code: row.get(8)?,
                    truncated: row.get(9)?,
                    source: row.get(10)?,
                    duration_ms: row.get(11)?,
                    private: row.get(12)?,
                    session_name: row.get(13)?,
                })
            },
        )?;
        Ok(attempts.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn output(&self, store: &Store, id: &str) -> Result<Option<String>, StoreError> {
        let valid: bool = store.history_conn().query_row(
            "SELECT EXISTS(SELECT 1 FROM attempts WHERE id = ?1 AND status NOT IN ('running','interrupted'))",
            [id], |row| row.get(0),
        )?;
        if !valid {
            return Ok(None);
        }
        // Only generated IDs are ever written to the table.
        if id.contains(['/', '\\']) {
            return Ok(None);
        }
        read_spool(&self.directory.join(format!("{id}.log")))
    }
}

fn read_spool(path: &Path) -> Result<Option<String>, StoreError> {
    match fs::read_to_string(path) {
        Ok(output) => Ok(Some(output)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(io_error(error)),
    }
}

fn io_error(error: std::io::Error) -> StoreError {
    StoreError::Db(error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_run_does_not_store_output() {
        let db = Store::open_in_memory().unwrap();
        let root = std::env::temp_dir().join(Id::new().to_string());
        let h = History::open(root.clone(), &db).unwrap();
        let attempt = Attempt::new(
            "p".into(),
            "Project".into(),
            "dev".into(),
            "test",
            "/demo",
            &[],
        );
        h.options(true, 10);
        h.start(&db, &attempt).unwrap();
        h.options(false, 10);
        h.finish(
            &db,
            &attempt.id,
            &ProcState::Completed { code: 0 },
            "private log".into(),
            false,
            &[],
        )
        .unwrap();
        assert!(h.list(&db).unwrap()[0].private);
        assert_eq!(h.output(&db, attempt.id.as_str()).unwrap().unwrap(), "");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn completed_attempt_and_redacted_output_survive_reopen() {
        let dir = std::env::temp_dir().join(format!("benchport-test-{}", Id::new()));
        fs::create_dir_all(&dir).unwrap();
        let db = dir.join("test.db");
        let store = Store::open(db.to_str().unwrap()).unwrap();
        let history = History::open(dir.join("spool"), &store).unwrap();
        let secrets = ["token123".to_owned()];
        let mut attempt = Attempt::new(
            "p".into(),
            "Project".into(),
            "Test".into(),
            "runner",
            "/work/token123",
            &secrets,
        );
        attempt.session_name = Some("Daily work".into());
        history.start(&store, &attempt).unwrap();
        assert!(history
            .output(&store, attempt.id.as_str())
            .unwrap()
            .is_none());
        history
            .finish(
                &store,
                &attempt.id,
                &ProcState::Completed { code: 0 },
                "token123 done".into(),
                false,
                &secrets,
            )
            .unwrap();
        let interrupted = Attempt::new(
            "p".into(),
            "Project".into(),
            "Test".into(),
            "runner",
            "/work",
            &[],
        );
        history.start(&store, &interrupted).unwrap();
        drop(store);

        let store = Store::open(db.to_str().unwrap()).unwrap();
        let history = History::open(dir.join("spool"), &store).unwrap();
        let attempts = history.list(&store).unwrap();
        assert_eq!(attempts[0].status, "interrupted");
        assert_eq!(attempts[1].session_name.as_deref(), Some("Daily work"));
        assert_eq!(attempts[1].exit_code, Some(0));
        assert_eq!(attempts[1].directory, "/work/[redacted]");
        assert_eq!(
            history
                .output(&store, attempt.id.as_str())
                .unwrap()
                .as_deref(),
            Some("[redacted] done")
        );
        drop(store);
        fs::remove_dir_all(dir).unwrap();
    }
}
