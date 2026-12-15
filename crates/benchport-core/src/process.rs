//! A single managed process (SDD §4.2/§5, T04/T05/T06/P07/P09/P11).
//!
//! A [`ManagedProcess`] owns a child spawned inside a PTY so the terminal is
//! interactive (resize + input). Output is appended to a bounded, sequenced
//! buffer so a late or reconnecting viewer can replay from a cursor and learn
//! when earlier lines were dropped by retention (T06). Stop verifies ownership
//! before signalling — we never kill by a bare PID (T04).

use parking_lot::Mutex;
use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

/// Observable lifecycle of a managed process (a subset relevant to one process;
/// readiness/`Ready` is layered on top by the supervisor).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", tag = "state", content = "detail")]
pub enum ProcState {
    /// Spawn requested, process not yet confirmed.
    Starting,
    /// A process of our own is observed running.
    Running,
    /// A finite task exited successfully.
    Completed { code: i32 },
    /// The process failed.
    Failed { code: Option<i32> },
    /// The user stopped it.
    Stopped,
}

/// One ordered chunk of output. `seq` is the host sequence (monotonic per
/// process); wall-clock may coincide or regress, the cursor never does.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct OutputEvent {
    pub seq: u64,
    pub timestamp_ms: u64,
    /// Combined PTY stream (stdout+stderr are merged by the PTY). Marked so the
    /// UI can label it a combined channel (T06).
    pub combined: bool,
    pub text: String,
}

/// A bounded ring of output events with a retention budget. Dropping the oldest
/// events raises the `dropped` counter so the UI can show a recoverable gap.
struct OutputBuffer {
    events: std::collections::VecDeque<OutputEvent>,
    max_events: usize,
    dropped: u64,
    next_seq: u64,
}

impl OutputBuffer {
    fn new(max_events: usize) -> Self {
        OutputBuffer {
            events: std::collections::VecDeque::new(),
            max_events,
            dropped: 0,
            next_seq: 1,
        }
    }

    fn push(&mut self, text: String) -> OutputEvent {
        let ev = OutputEvent {
            seq: self.next_seq,
            timestamp_ms: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64,
            combined: true,
            text,
        };
        self.next_seq += 1;
        self.events.push_back(ev.clone());
        while self.events.len() > self.max_events {
            self.events.pop_front();
            self.dropped += 1;
        }
        ev
    }

    /// Replay events strictly after `cursor`. Returns `(events, gap)` where
    /// `gap` is true if some events after the cursor were already dropped.
    fn replay_from(&self, cursor: u64) -> (Vec<OutputEvent>, bool) {
        let oldest = self.events.front().map(|e| e.seq).unwrap_or(self.next_seq);
        let gap = cursor + 1 < oldest;
        let evs = self
            .events
            .iter()
            .filter(|e| e.seq > cursor)
            .cloned()
            .collect();
        (evs, gap)
    }
}

/// Specification for spawning a process.
#[derive(Clone, Debug)]
pub struct SpawnSpec {
    pub command: String,
    pub args: Vec<String>,
    pub cwd: String,
    pub env: BTreeMap<String, String>,
    pub rows: u16,
    pub cols: u16,
}

/// Errors from managing a process.
#[derive(Debug, thiserror::Error)]
pub enum ProcError {
    #[error("failed to open pty: {0}")]
    Pty(String),
    #[error("failed to spawn process: {0}")]
    Spawn(String),
    #[error("io error: {0}")]
    Io(String),
}

type ChildHandle = Arc<Mutex<Box<dyn portable_pty::Child + Send + Sync>>>;

/// A process spawned and owned by Benchport.
pub struct ManagedProcess {
    spec: SpawnSpec,
    master: Box<dyn portable_pty::MasterPty + Send>,
    child: ChildHandle,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    buffer: Arc<Mutex<OutputBuffer>>,
    state: Arc<Mutex<ProcState>>,
    /// Proof of ownership: set once we have spawned our own child. Stop refuses
    /// to signal anything we did not start.
    owns_child: Arc<std::sync::atomic::AtomicBool>,
    seq_hint: Arc<AtomicU64>,
    /// OS process id captured at spawn, used as the root for metrics sampling.
    pid: Option<u32>,
    guest_pid: Arc<AtomicU64>,
}

impl ManagedProcess {
    /// Spawn `spec` inside a PTY. `on_output` is invoked for each output chunk,
    /// on a background thread, so the shell can forward it to the UI.
    pub fn spawn<F>(spec: SpawnSpec, max_events: usize, on_output: F) -> Result<Self, ProcError>
    where
        F: Fn(OutputEvent) + Send + 'static,
    {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: spec.rows,
                cols: spec.cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| ProcError::Pty(e.to_string()))?;

        let wsl = crate::wsl::Project::for_directory(&spec.cwd);
        let track_guest = wsl.is_some();
        let cmd = if let Some(project) = wsl {
            let mut cmd = CommandBuilder::new(project.executable());
            let legacy_shell = spec.args.is_empty()
                && (spec.command.eq_ignore_ascii_case("cmd.exe")
                    || std::env::var("COMSPEC")
                        .is_ok_and(|shell| spec.command.eq_ignore_ascii_case(&shell)));
            let (command, args) =
                if legacy_shell || (spec.command == crate::wsl::SHELL && spec.args.is_empty()) {
                    (crate::wsl::SHELL, vec!["-i".to_string()])
                } else {
                    (spec.command.as_str(), spec.args.clone())
                };
            cmd.args(project.launch_arguments(command, &args, true));
            for (key, value) in project.environment(&spec.env) {
                cmd.env(key, value);
            }
            cmd
        } else {
            let mut cmd = CommandBuilder::new(&spec.command);
            cmd.args(&spec.args);
            cmd.cwd(&spec.cwd);
            for (key, value) in &spec.env {
                cmd.env(key, value);
            }
            cmd
        };

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| ProcError::Spawn(e.to_string()))?;
        drop(pair.slave);

        // Capture the OS pid now; after exit the child may no longer report it.
        let pid = child.process_id();

        let writer = Arc::new(Mutex::new(
            pair.master
                .take_writer()
                .map_err(|e| ProcError::Io(e.to_string()))?,
        ));
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| ProcError::Io(e.to_string()))?;

        let buffer = Arc::new(Mutex::new(OutputBuffer::new(max_events)));
        let state = Arc::new(Mutex::new(ProcState::Running));
        let child = Arc::new(Mutex::new(child));
        let owns_child = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let seq_hint = Arc::new(AtomicU64::new(0));

        let guest_pid = Arc::new(AtomicU64::new(0));
        // Reader thread: pump PTY output into the buffer and the callback.
        {
            let buffer = Arc::clone(&buffer);
            let seq_hint = Arc::clone(&seq_hint);
            let writer = Arc::clone(&writer);
            let guest_pid = Arc::clone(&guest_pid);
            thread::spawn(move || {
                let mut greeting = Vec::new();
                let mut chunk = [0u8; 4096];
                // ConPTY inherits the cursor position. Answer its initial
                // query even when no terminal is attached (e.g. preparation).
                let mut cursor_pending = cfg!(windows);
                let mut initial = Vec::new();
                const CURSOR_QUERY: &[u8] = b"\x1b[6n";

                loop {
                    match reader.read(&mut chunk) {
                        Ok(0) => break, // EOF: process closed the PTY.
                        Ok(n) => {
                            let mut data = &chunk[..n];
                            if cursor_pending {
                                initial.extend_from_slice(data);
                                if initial.len() < CURSOR_QUERY.len()
                                    && CURSOR_QUERY.starts_with(&initial)
                                {
                                    continue;
                                }
                                cursor_pending = false;
                                data = &initial;
                                if let Some(rest) = data.strip_prefix(CURSOR_QUERY) {
                                    let mut input = writer.lock();
                                    if input
                                        .write_all(b"\x1b[1;1R")
                                        .and_then(|()| input.flush())
                                        .is_err()
                                    {
                                        break;
                                    }
                                    data = rest;
                                }
                                if data.is_empty() {
                                    continue;
                                }
                            }
                            // Informational only. A guest PID never authorizes a signal.
                            if track_guest
                                && guest_pid.load(Ordering::Relaxed) == 0
                                && greeting.len() < 8192
                            {
                                greeting.extend_from_slice(data);
                                if let Some(pid) = String::from_utf8_lossy(&greeting)
                                    .split_once("[Benchport Linux PID ")
                                    .and_then(|(_, tail)| tail.split_once(']'))
                                    .and_then(|(pid, _)| pid.parse::<u32>().ok())
                                {
                                    guest_pid.store(pid as u64, Ordering::Release);
                                }
                            }
                            let text = String::from_utf8_lossy(data).to_string();
                            let ev = buffer.lock().push(text);
                            seq_hint.store(ev.seq, Ordering::Relaxed);
                            on_output(ev);
                        }
                        Err(_) => break,
                    }
                }
            });
        }

        // Waiter thread: poll for exit with `try_wait` so the child lock is only
        // held briefly. Holding it across a blocking `wait` would starve `stop`
        // and serialize unrelated processes.
        {
            let state = Arc::clone(&state);
            let child = Arc::clone(&child);
            thread::spawn(move || loop {
                let status = { child.lock().try_wait() };
                match status {
                    Ok(Some(status)) => {
                        let code = status.exit_code() as i32;
                        let mut s = state.lock();
                        // A user-initiated stop is recorded by `stop()`; only move
                        // to a terminal state if we are still Running/Starting.
                        if matches!(*s, ProcState::Running | ProcState::Starting) {
                            *s = if code == 0 {
                                ProcState::Completed { code }
                            } else {
                                ProcState::Failed { code: Some(code) }
                            };
                        }
                        break;
                    }
                    Ok(None) => thread::sleep(std::time::Duration::from_millis(40)),
                    Err(_) => break,
                }
            });
        }

        Ok(ManagedProcess {
            spec,
            master: pair.master,
            child,
            writer,
            buffer,
            state,
            owns_child,
            seq_hint,
            guest_pid,
            pid,
        })
    }

    /// OS process id captured at spawn (root for metrics sampling).
    pub fn linux_pid(&self) -> Option<u32> {
        let pid = self.guest_pid.load(Ordering::Acquire) as u32;
        (pid > 0).then_some(pid)
    }

    pub fn pid(&self) -> Option<u32> {
        self.pid
    }

    /// Send input to the process (only valid for a process we own — T04/T12).
    pub fn write_input(&mut self, data: &[u8]) -> Result<(), ProcError> {
        if !self.owns_child.load(Ordering::Relaxed) {
            return Err(ProcError::Io(
                "refusing to write to a process we do not own".into(),
            ));
        }
        let mut writer = self.writer.lock();
        writer
            .write_all(data)
            .map_err(|e| ProcError::Io(e.to_string()))?;
        writer.flush().map_err(|e| ProcError::Io(e.to_string()))
    }

    /// Resize the PTY (T06).
    pub fn resize(&self, rows: u16, cols: u16) -> Result<(), ProcError> {
        self.master
            .resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| ProcError::Io(e.to_string()))
    }

    /// Stop the process we own. Verifies ownership before signalling (T04) and
    /// is safe to call again after the process already exited (idempotent).
    pub fn stop(&mut self) -> Result<(), ProcError> {
        use std::time::{Duration, Instant};
        if !self.owns_child.load(Ordering::Acquire) {
            return Ok(());
        }
        let mut child = self.child.lock();
        if !matches!(*self.state.lock(), ProcState::Running | ProcState::Starting) {
            self.owns_child.store(false, Ordering::Release);
            return Ok(());
        }
        let io = |error: std::io::Error| ProcError::Io(error.to_string());
        if let Some(status) = child.try_wait().map_err(io)? {
            let code = status.exit_code() as i32;
            *self.state.lock() = if code == 0 {
                ProcState::Completed { code }
            } else {
                ProcState::Failed { code: Some(code) }
            };
        } else {
            child.kill().map_err(io)?;
            let end = Instant::now() + Duration::from_secs(3);
            while child.try_wait().map_err(io)?.is_none() {
                if Instant::now() >= end {
                    return Err(ProcError::Io(
                        "Process exit was not confirmed. Retry Stop.".into(),
                    ));
                }
                thread::sleep(Duration::from_millis(20));
            }
            *self.state.lock() = ProcState::Stopped;
        }
        self.owns_child.store(false, Ordering::Release);
        Ok(())
    }

    pub fn state(&self) -> ProcState {
        self.state.lock().clone()
    }

    /// Current head cursor (last emitted seq, 0 if none).
    pub fn cursor(&self) -> u64 {
        self.seq_hint.load(Ordering::Relaxed)
    }

    /// Replay events after `cursor`; second element flags a dropped-events gap.
    pub fn replay_from(&self, cursor: u64) -> (Vec<OutputEvent>, bool) {
        self.buffer.lock().replay_from(cursor)
    }

    pub fn spec(&self) -> &SpawnSpec {
        &self.spec
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;

    /// Build a spec that runs `unix` under `sh -c` or `win` under `cmd /C`, so
    /// the tests exercise a real process on every platform.
    fn shell_spec(unix: &str, win: &str) -> SpawnSpec {
        let (command, args) = if cfg!(windows) {
            ("cmd".to_string(), vec!["/C".to_string(), win.to_string()])
        } else {
            ("sh".to_string(), vec!["-c".to_string(), unix.to_string()])
        };
        SpawnSpec {
            command,
            args,
            cwd: std::env::temp_dir().to_string_lossy().to_string(),
            env: BTreeMap::new(),
            rows: 24,
            cols: 80,
        }
    }

    // PTY output-text capture is verified on Unix here. On Windows (ConPTY) the
    // exact rendered bytes are environment-dependent; it is classified as an
    // inferred capability pending a hands-on experiment (SDD §6), so Windows
    // gets the weaker spawn/state check below.
    #[cfg(unix)]
    #[test]
    fn captures_output_and_completes() {
        let (tx, rx) = mpsc::channel();
        let p = ManagedProcess::spawn(
            shell_spec("echo benchport-hello", "echo benchport-hello"),
            1000,
            move |ev| {
                let _ = tx.send(ev);
            },
        )
        .expect("spawn");

        // Collect output for up to a second.
        let mut seen = String::new();
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while std::time::Instant::now() < deadline {
            if let Ok(ev) = rx.recv_timeout(Duration::from_millis(100)) {
                seen.push_str(&ev.text);
                if seen.contains("benchport-hello") {
                    break;
                }
            }
        }
        assert!(
            seen.contains("benchport-hello"),
            "PTY output should reach the callback, got: {seen:?}"
        );

        // Give the waiter thread a moment, then expect a successful completion.
        thread::sleep(Duration::from_millis(300));
        assert!(
            matches!(p.state(), ProcState::Completed { code: 0 }),
            "state was {:?}",
            p.state()
        );
    }

    #[cfg(windows)]
    #[test]
    fn native_conpty_can_finish_without_a_terminal_attached() {
        let mut p = ManagedProcess::spawn(shell_spec("echo x", "echo native-ready"), 1000, |_| {})
            .expect("spawn");
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while matches!(p.state(), ProcState::Starting | ProcState::Running)
            && std::time::Instant::now() < deadline
        {
            thread::sleep(Duration::from_millis(25));
        }
        let status = p.state();
        if matches!(status, ProcState::Running | ProcState::Starting) {
            let _ = p.stop();
        }
        assert_eq!(status, ProcState::Completed { code: 0 });
    }

    #[test]
    fn stop_terminates_a_long_process_and_is_idempotent() {
        let mut p = ManagedProcess::spawn(
            shell_spec("sleep 30", "ping -n 31 127.0.0.1 >NUL"),
            100,
            |_| {},
        )
        .expect("spawn");
        thread::sleep(Duration::from_millis(150));
        p.stop().expect("stop");
        assert_eq!(p.state(), ProcState::Stopped);
        // Second stop is a safe no-op (idempotent — Stop of an already-stopped target).
        p.stop().expect("second stop is safe");
        assert_eq!(p.state(), ProcState::Stopped);
    }

    #[test]
    fn replay_from_cursor_returns_only_newer_events() {
        let (tx, rx) = mpsc::channel();
        let p = ManagedProcess::spawn(
            shell_spec("printf 'a\\nb\\nc\\n'", "echo a& echo b& echo c"),
            1000,
            move |ev| {
                let _ = tx.send(ev);
            },
        )
        .expect("spawn");
        // Drain some events.
        let _ = rx.recv_timeout(Duration::from_millis(500));
        thread::sleep(Duration::from_millis(200));
        let head = p.cursor();
        let (after, _gap) = p.replay_from(head);
        assert!(
            after.iter().all(|e| e.seq > head),
            "replay must only return events after the cursor"
        );
    }
}
