//! The desktop app shell: opens the window and passes requests to the core.

mod account;
mod update;

use grescue_core::recover::{discard_scan as core_discard, recover_with_progress, RecoverReport};
use grescue_core::runner::{request_stop, write_job, EventTail, ScanJob};
use grescue_core::scan::{FileGroup, FoundFile, QuickSource, ScanEvent};
use grescue_core::usage::{Usage, FREE_LIMIT_BYTES};
use grescue_core::{list_drives as core_list_drives, Drive};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tauri::ipc::Channel;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use tauri::{AppHandle, Manager};

/// Lists every card and drive. Runs off the window's thread so the
/// interface never freezes while the system answers.
#[tauri::command]
async fn list_drives() -> Result<Vec<Drive>, String> {
    tauri::async_runtime::spawn_blocking(core_list_drives)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Finds an engine program: first the copy shipped inside the app, then
/// one installed on the computer (used while developing).
fn engine(app: &AppHandle, names: &[&str]) -> Option<PathBuf> {
    if let Ok(res) = app.path().resource_dir() {
        for n in names {
            for dir in [res.join("engines"), res.join("engines").join("bin")] {
                let p = dir.join(n);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        for n in names {
            let p = dir.join(n);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

/// Everything G-Rescue saves lives in one folder people can find:
/// Downloads › G-Rescue Recovery, on Mac and Windows alike.
pub const RECOVERY_FOLDER: &str = "G-Rescue Recovery";

fn recovery_root(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app.path().download_dir().or_else(|_| app.path().home_dir()).map_err(|e| e.to_string())?;
    Ok(base.join(RECOVERY_FOLDER))
}

/// A fresh working folder for found files: a hidden ".scans" folder inside
/// G-Rescue Recovery. Files the user keeps move out of it, the rest are deleted.
fn new_work_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let scans = recovery_root(app)?.join(".scans");
    let _ = std::fs::create_dir_all(&scans);
    #[cfg(target_os = "windows")]
    {
        // Windows doesn't hide dot-folders by itself.
        use std::os::windows::process::CommandExt;
        let _ = Command::new("attrib").arg("+h").arg(&scans).creation_flags(0x0800_0000).status();
    }
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    Ok(scans.join(format!("scan-{stamp}")))
}

/// Starts the runner with administrator rights. The system shows its own
/// permission prompt; nothing here sees or stores a password.
fn start_runner(job_path: &Path) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;

    #[cfg(target_os = "macos")]
    {
        fn applescript_str(s: &str) -> String {
            format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))
        }
        let script = format!(
            "do shell script (quoted form of {exe}) & \" --engine-runner \" & (quoted form of {job}) & \" >/dev/null 2>&1 &\" with administrator privileges with prompt \"G-Rescue needs your permission to read the card. It only reads it and never changes it.\"",
            exe = applescript_str(&exe.to_string_lossy()),
            job = applescript_str(&job_path.to_string_lossy()),
        );
        let out = Command::new("osascript").args(["-e", &script]).output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err("Permission wasn't given, so G-Rescue can't read the card. Press Find my files to try again.".into());
        }
        return Ok(());
    }

    #[cfg(target_os = "windows")]
    {
        // The whole app already runs with administrator rights on Windows
        // (Windows asks once when it opens), so the runner inherits them.
        use std::os::windows::process::CommandExt;
        Command::new(&exe)
            .arg("--engine-runner")
            .arg(job_path)
            .creation_flags(0x0800_0000)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }

    #[cfg(target_os = "linux")]
    {
        let is_root = unsafe { libc::geteuid() } == 0;
        let mut cmd = if is_root { Command::new(&exe) } else { let mut c = Command::new("pkexec"); c.arg(&exe); c };
        cmd.arg("--engine-runner").arg(job_path).spawn().map_err(|e| e.to_string())?;
        return Ok(());
    }

    #[allow(unreachable_code)]
    Err("This system isn't supported yet.".into())
}

/// Whether macOS lets G-Rescue read whole cards. Reading a card byte by byte
/// needs "Full Disk Access" for G-Rescue in Privacy & Security; without it
/// macOS quietly blocks the scan. Other systems need nothing extra.
#[tauri::command]
fn disk_access() -> bool {
    #[cfg(target_os = "macos")]
    {
        // A file only apps with Full Disk Access can open.
        for p in ["/Library/Application Support/com.apple.TCC/TCC.db", "/Library/Preferences/com.apple.TimeMachine.plist"] {
            match std::fs::File::open(p) {
                Ok(_) => return true,
                Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => return false,
                Err(_) => continue,
            }
        }
        true
    }
    #[cfg(not(target_os = "macos"))]
    true
}

/// Opens Privacy & Security at the Full Disk Access list.
#[tauri::command]
fn open_disk_access_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles").spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// The file systems on a drive, for the quick scan.
fn quick_sources(drive: &Drive) -> Vec<QuickSource> {
    let mut out = vec![];
    for v in &drive.volumes {
        if let Some(p) = &v.device_path {
            out.push(QuickSource { path: p.clone(), offset_sectors: 0 });
        } else if let Some(off) = v.offset_bytes {
            out.push(QuickSource { path: drive.device_path.clone(), offset_sectors: off / 512 });
        }
    }
    out.dedup();
    out
}

/// Cards being scanned right now: one scan per card at a time.
static SCANNING: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

struct ScanSlot(String);
impl Drop for ScanSlot {
    fn drop(&mut self) {
        SCANNING.lock().unwrap().retain(|d| d != &self.0);
    }
}

/// Starts a scan of one drive and streams its events to the window.
/// Returns the working folder, which identifies the scan.
#[tauri::command]
async fn start_scan(app: AppHandle, drive: Drive, groups: Option<Vec<FileGroup>>, on_event: Channel<ScanEvent>) -> Result<String, String> {
    {
        let mut busy = SCANNING.lock().unwrap();
        if busy.contains(&drive.device_path) {
            return Err("This card is already being scanned.".into());
        }
        busy.push(drive.device_path.clone());
    }
    let slot = ScanSlot(drive.device_path.clone());
    let photorec = engine(&app, &["photorec_win.exe", "photorec"]).ok_or("The deep scan engine is missing from this copy of G-Rescue. Please reinstall it.")?;
    let fls = engine(&app, &["fls.exe", "fls"]);
    let icat = engine(&app, &["icat.exe", "icat"]);
    let work_dir = new_work_dir(&app)?;

    #[cfg(unix)]
    let (owner_uid, owner_gid) = unsafe { (Some(libc::getuid()), Some(libc::getgid())) };
    #[cfg(not(unix))]
    let (owner_uid, owner_gid) = (None, None);

    let mounts: Vec<String> = drive.volumes.iter().filter_map(|v| v.mount_point.clone()).collect();
    // The computer's own drive stays mounted; any other card is taken off the desktop while it's read.
    let unmount = (cfg!(target_os = "macos") && !drive.is_system).then(|| drive.device_path.replacen("/dev/rdisk", "/dev/disk", 1));
    let job = ScanJob {
        source: drive.device_path.clone(),
        source_mounts: mounts,
        work_dir: work_dir.clone(),
        photorec,
        fls,
        icat,
        owner_uid,
        owner_gid,
        quick_sources: quick_sources(&drive),
        unmount,
        groups: groups.unwrap_or_default(),
    };
    let job_path = write_job(&job).map_err(|e| format!("Couldn't prepare the scan folder: {e}"))?;

    tauri::async_runtime::spawn_blocking(move || start_runner(&job_path)).await.map_err(|e| e.to_string())??;

    let dir = work_dir.clone();
    std::thread::spawn(move || {
        let _slot = slot; // the card is free again when this scan ends
        let mut tail = EventTail::new(&dir);
        let mut quiet = 0u32;
        loop {
            let events = tail.poll();
            if events.is_empty() {
                quiet += 1;
                // No sign of the runner for 30 s at the start: it never began.
                if quiet == 100 && !dir.join(grescue_core::runner::EVENTS_FILE).exists() {
                    let _ = on_event.send(ScanEvent::error("The scan didn't start. Please try again.", Some("not_started")));
                    let _ = on_event.send(ScanEvent::Done { files_found: 0, elapsed_secs: 0, stopped: false });
                    break;
                }
            } else {
                quiet = 0;
            }
            let mut done = false;
            for e in events {
                done |= matches!(e, ScanEvent::Done { .. });
                if on_event.send(e).is_err() {
                    done = true; // window closed
                }
            }
            if done {
                break;
            }
            std::thread::sleep(Duration::from_millis(300));
        }
    });

    Ok(work_dir.to_string_lossy().to_string())
}

#[tauri::command]
fn stop_scan(scan_id: String) -> Result<(), String> {
    request_stop(Path::new(&scan_id)).map_err(|e| e.to_string())
}

fn usage_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("usage.json"))
}

#[derive(serde::Serialize)]
struct UsageInfo {
    used_bytes: u64,
    limit_bytes: u64,
}

#[tauri::command]
fn usage(app: AppHandle) -> Result<UsageInfo, String> {
    let u = Usage::load(&usage_path(&app)?);
    Ok(UsageInfo { used_bytes: u.used_bytes, limit_bytes: FREE_LIMIT_BYTES })
}

/// Where recovered files go unless the user picks another folder:
/// Downloads › G-Rescue Recovery › Recovered <date and time>.
/// The window sends the date and time as the person's computer shows them.
#[tauri::command]
fn default_destination(app: AppHandle, label: String) -> Result<String, String> {
    let safe: String = label.chars().map(|c| if c.is_alphanumeric() || " -.".contains(c) { c } else { '-' }).collect();
    Ok(recovery_root(&app)?.join(format!("Recovered {safe}")).to_string_lossy().to_string())
}

/// Moves the chosen files to the destination, sorted by type, telling the
/// window how many are done (and the type of the next one) as it goes.
#[derive(Clone, serde::Serialize)]
struct RecoverProgress {
    done: usize,
    total: usize,
    group: FileGroup,
}

#[tauri::command]
async fn recover_files(app: AppHandle, files: Vec<FoundFile>, destination: String, on_progress: Channel<RecoverProgress>) -> Result<RecoverReport, String> {
    let up = usage_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut u = Usage::load(&up);
        let total = files.len();
        let mut last = std::time::Instant::now() - Duration::from_secs(1);
        let rep = recover_with_progress(&files, Path::new(&destination), &mut u, |done, f| {
            // A few updates a second is plenty for the animation.
            if last.elapsed() >= Duration::from_millis(60) {
                let _ = on_progress.send(RecoverProgress { done, total, group: f.group });
                last = std::time::Instant::now();
            }
        });
        u.save(&up).map_err(|e| e.to_string())?;
        Ok(rep)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A small upright JPEG thumbnail of a found file, as a data URL the window can
/// show at once. Works during the scan too, and for formats the window can't
/// draw by itself (RAW, TIFF, HEIC, PSD, PDF, videos on a Mac). Only files in
/// G-Rescue's own recovery folder are read.
#[tauri::command]
async fn thumbnail(app: AppHandle, path: String, size: Option<u32>) -> Option<String> {
    let root = recovery_root(&app).ok()?;
    let file = PathBuf::from(&path);
    let real = std::fs::canonicalize(&file).ok()?;
    let real_root = std::fs::canonicalize(&root).unwrap_or(root);
    if !real.starts_with(&real_root) {
        return None;
    }
    let max = size.unwrap_or(360).clamp(64, 1024);
    tauri::async_runtime::spawn_blocking(move || {
        let _slot = ThumbSlot::take();
        let jpg = grescue_core::preview::thumbnail(&real, max)?;
        Some(format!("data:image/jpeg;base64,{}", BASE64.encode(jpg)))
    })
    .await
    .ok()
    .flatten()
}

/// At most three thumbnails are made at once, so a big grid can't swamp the computer.
struct ThumbSlot;
static THUMB_SLOTS: (std::sync::Mutex<u32>, std::sync::Condvar) = (std::sync::Mutex::new(0), std::sync::Condvar::new());
impl ThumbSlot {
    fn take() -> Self {
        let (m, cv) = &THUMB_SLOTS;
        let mut n = m.lock().unwrap_or_else(|e| e.into_inner());
        while *n >= 3 {
            n = cv.wait(n).unwrap_or_else(|e| e.into_inner());
        }
        *n += 1;
        ThumbSlot
    }
}
impl Drop for ThumbSlot {
    fn drop(&mut self) {
        let (m, cv) = &THUMB_SLOTS;
        let mut n = m.lock().unwrap_or_else(|e| e.into_inner());
        *n = n.saturating_sub(1);
        cv.notify_one();
    }
}

/// Opens a folder in Finder or File Explorer. Only folders, never files or
/// programs, so the window can't be used to run anything.
#[tauri::command]
fn open_folder(app: AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let p = PathBuf::from(&path);
    if !p.is_dir() {
        return Err("That folder doesn't exist any more.".into());
    }
    app.opener().open_path(p.to_string_lossy().to_string(), None::<&str>).map_err(|e| e.to_string())
}

/// Deletes the files the user didn't keep.
#[tauri::command]
fn discard_scan(scan_id: String) -> Result<(), String> {
    core_discard(Path::new(&scan_id)).map_err(|e| e.to_string())
}

/// `G-Rescue --engine-runner <job.json>` runs a scan and exits; it never opens a window.
pub fn runner_mode() -> Option<i32> {
    let args: Vec<String> = std::env::args().collect();
    let i = args.iter().position(|a| a == "--engine-runner")?;
    let job = args.get(i + 1)?;
    Some(grescue_core::runner::run_job_file(Path::new(job)))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![account::account, account::sign_in, account::sign_out, account::delete_account, account::track, account::send_feedback, update::check_update, update::install_update, account::news, list_drives, disk_access, open_disk_access_settings, start_scan, stop_scan, usage, default_destination, recover_files, thumbnail, open_folder, discard_scan])
        .run(tauri::generate_context!())
        .expect("G-Rescue could not start");
}
