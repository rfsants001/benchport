//! Never search by executable name. A process handle returned by the launch,
//! plus a unique visible top-level window from that process, is required.
use crate::AppState;
use benchport_core::{Id, OriginKind};
use std::{
    os::windows::{
        ffi::OsStrExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
        process::CommandExt,
    },
    path::Path,
    process::Command,
};
use windows_sys::Win32::{
    Foundation::{FILETIME, HWND, LPARAM, WAIT_TIMEOUT},
    System::{
        SystemInformation::GetSystemTimeAsFileTime,
        Threading::{GetProcessId, GetProcessTimes, WaitForSingleObject, CREATE_NO_WINDOW},
    },
    UI::{
        Shell::{ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW},
        WindowsAndMessaging::{
            EnumWindows, GetWindow, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
            PostMessageW, SetForegroundWindow, ShowWindowAsync, GW_OWNER, SW_RESTORE,
            SW_SHOWNORMAL, WM_CLOSE,
        },
    },
};

pub(super) struct Instance {
    handle: OwnedHandle,
    pid: u32,
    source: String,
    window: Option<usize>,
}

fn timestamp(time: FILETIME) -> u64 {
    (u64::from(time.dwHighDateTime) << 32) | u64::from(time.dwLowDateTime)
}

pub(super) fn open(
    state: &AppState,
    id: &str,
    file: Option<&String>,
) -> Result<Option<Instance>, String> {
    let project = state
        .store
        .list_projects()
        .map_err(|e| e.to_string())?
        .into_iter()
        .find(|p| p.id.as_str() == id && p.origin_kind == OriginKind::InstalledApp)
        .ok_or("Installed app is not registered.")?;
    let path = Path::new(&project.local_ref);
    crate::validate_origin(path, &project.origin_kind)?;
    if !path.is_absolute() {
        return Err("Choose an existing path matching the project type.".into());
    }
    let mut before = FILETIME::default();
    // SAFETY: the output points to writable FILETIME storage.
    unsafe {
        GetSystemTimeAsFileTime(&mut before);
    }
    let handle: OwnedHandle = if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
    {
        let mut cmd = Command::new(path);
        if let Some(file) = file {
            if !Path::new(file).is_file() {
                return Err("File not found. Locate it and retry.".into());
            }
            cmd.arg(file);
        }
        cmd.creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| e.to_string())?
            .into()
    } else {
        if file.is_some() {
            return Err("Select an application executable to pass a file. You can also use the system default.".into());
        }
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
        let mut request = SHELLEXECUTEINFOW {
            cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
            lpFile: wide.as_ptr(),
            nShow: SW_SHOWNORMAL,
            fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC,
            ..Default::default()
        };
        // SAFETY: lpFile is NUL-terminated and lives through the synchronous
        // call. The returned process handle is transferred exactly once.
        unsafe {
            if ShellExecuteExW(&mut request) == 0 {
                return Err(std::io::Error::last_os_error().to_string());
            }
            if request.hProcess.is_null() {
                return Ok(None);
            }
            OwnedHandle::from_raw_handle(request.hProcess)
        }
    };
    let raw = handle.as_raw_handle();
    let mut created = FILETIME::default();
    let mut times = [FILETIME::default(); 3];
    // SAFETY: the handle remains open and the four output values are disjoint.
    let pid = unsafe {
        if GetProcessTimes(
            raw,
            &mut created,
            &mut times[0],
            &mut times[1],
            &mut times[2],
        ) == 0
            || timestamp(created) < timestamp(before)
        {
            return Ok(None);
        }
        GetProcessId(raw)
    };
    if pid == 0 {
        return Ok(None);
    }
    Ok(Some(Instance {
        handle,
        pid,
        source: format!("owned:{}", Id::new()),
        window: None,
    }))
}

struct Search {
    pid: u32,
    windows: Vec<usize>,
}

unsafe extern "system" fn collect(hwnd: HWND, param: LPARAM) -> i32 {
    // SAFETY: EnumWindows calls synchronously with our live Search value.
    let search = unsafe { &mut *(param as *mut Search) };
    let mut owner = 0;
    unsafe {
        GetWindowThreadProcessId(hwnd, &mut owner);
        if owner == search.pid && IsWindowVisible(hwnd) != 0 && GetWindow(hwnd, GW_OWNER).is_null()
        {
            search.windows.push(hwnd as usize);
        }
    }
    1
}

impl Instance {
    fn alive(&self) -> bool {
        // SAFETY: the handle is owned by self for the duration of the call.
        unsafe { WaitForSingleObject(self.handle.as_raw_handle(), 0) == WAIT_TIMEOUT }
    }
    pub(super) fn root(&self) -> Option<(String, u32)> {
        self.alive().then(|| (self.source.clone(), self.pid))
    }
    pub(super) fn kind(&mut self) -> &'static str {
        if !self.alive() {
            return if self.window.is_some() {
                "closed"
            } else {
                "external"
            };
        }
        let mut search = Search {
            pid: self.pid,
            windows: Vec::new(),
        };
        // SAFETY: the callback's pointer remains valid until enumeration ends.
        if unsafe { EnumWindows(Some(collect), &mut search as *mut Search as LPARAM) } == 0 {
            return "pending";
        }
        match search.windows.as_slice() {
            [window] if self.window.is_none() || self.window == Some(*window) => {
                self.window = Some(*window);
                "window"
            }
            [] if self.window.is_some() => "closed",
            [] => "pending",
            _ => "ambiguous",
        }
    }
    pub(super) fn control(&mut self, action: &str) -> Result<(), String> {
        if self.kind() != "window" {
            return Err("Window ownership could not be verified.".into());
        }
        let hwnd = self.window.unwrap() as HWND;
        let mut pid = 0;
        // SAFETY: recheck both identities immediately before requesting a
        // normal close. No process termination or broadcast messages.
        unsafe {
            GetWindowThreadProcessId(hwnd, &mut pid);
            if pid != self.pid || !self.alive() {
                return Err("Window ownership could not be verified.".into());
            }
            let ok = match action {
                "focus" => {
                    if IsIconic(hwnd) != 0 {
                        ShowWindowAsync(hwnd, SW_RESTORE);
                    }
                    SetForegroundWindow(hwnd)
                }
                "close" => PostMessageW(hwnd, WM_CLOSE, 0, 0),
                _ => return Err("Unsupported action.".into()),
            };
            if ok == 0 {
                return Err(std::io::Error::last_os_error().to_string());
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{
        System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE},
        UI::WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, PeekMessageW, MSG, PM_REMOVE, WS_EX_NOACTIVATE,
            WS_POPUP, WS_VISIBLE,
        },
    };

    #[test]
    fn close_is_addressed_only_to_the_original_owned_window() {
        // Create non-activating offscreen windows in the test process itself.
        // SAFETY: the built-in STATIC class uses no callback data. All windows
        // are created and destroyed on this thread. Only our own queue is read.
        unsafe {
            let create = || {
                CreateWindowExW(
                    WS_EX_NOACTIVATE,
                    windows_sys::core::w!("STATIC"),
                    null(),
                    WS_POPUP | WS_VISIBLE,
                    -32000,
                    -32000,
                    1,
                    1,
                    null_mut(),
                    null_mut(),
                    null_mut(),
                    null(),
                )
            };
            let pid = std::process::id();
            let handle = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
            assert!(!handle.is_null());
            let mut app = Instance {
                handle: OwnedHandle::from_raw_handle(handle),
                pid,
                window: None,
                source: "test".into(),
            };
            let first = create();
            assert!(!first.is_null());
            assert_eq!(app.kind(), "window");
            let other = create();
            assert!(!other.is_null());
            assert_eq!(app.kind(), "ambiguous");
            assert!(app.control("close").is_err());
            DestroyWindow(other);
            app.control("close").unwrap();
            let mut message = MSG::default();
            assert_ne!(
                PeekMessageW(&mut message, first, WM_CLOSE, WM_CLOSE, PM_REMOVE),
                0
            );
            assert_eq!(message.hwnd, first);
            let replacement = create();
            assert!(!replacement.is_null());
            DestroyWindow(first);
            assert!(app.control("close").is_err());
            assert_eq!(
                PeekMessageW(&mut message, replacement, WM_CLOSE, WM_CLOSE, PM_REMOVE),
                0
            );
            DestroyWindow(replacement);
            assert_eq!(app.kind(), "closed");
        }
    }
}
