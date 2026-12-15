//! Hold the catalog lock for the app lifetime, before opening SQLite or history.
use std::{
    fs::{self, File},
    io,
    path::Path,
};

pub fn acquire(root: &Path) -> io::Result<Option<File>> {
    let file = File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(root.join("catalog.lock"))?;
    match file.try_lock() {
        Ok(()) => Ok(Some(file)),
        Err(fs::TryLockError::WouldBlock) => {
            fs::write(root.join("request-focus"), [])?;
            Ok(None)
        }
        Err(fs::TryLockError::Error(e)) => Err(e),
    }
}

#[test]
fn second_launch_cannot_recover_an_owned_history() {
    let dir = tempfile::tempdir().unwrap();
    let first = acquire(dir.path()).unwrap().unwrap();
    assert!(acquire(dir.path()).unwrap().is_none());
    assert!(dir.path().join("request-focus").exists());
    drop(first);
    assert!(acquire(dir.path()).unwrap().is_some());
}
