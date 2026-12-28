//! The scan runner: the part that reads the card with administrator rights.
//!
//! Reading a whole card or drive needs administrator rights on Mac and
//! Windows. The window itself never runs with those rights. Instead, the app
//! writes a small job file and starts a copy of itself as a "runner" with
//! `--engine-runner <job.json>`, after the system's own permission prompt
//! (the Mac password dialog, or Windows' "allow this app" prompt).
//!
//! The runner does the scan and appends every event as one line of JSON to
//! `events.jsonl` in the working folder. The window follows that file and
//! shows progress. To stop, the window creates a `STOP` file; the runner sees
//! it within a fraction of a second and ends the engines.

use crate::scan::{run_scan, Engines, FileGroup, QuickSource, ScanEvent, ScanRequest, StopFlag};
use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const JOB_FILE: &str = "job.json";
pub const EVENTS_FILE: &str = "events.jsonl";
pub const STOP_FILE: &str = "STOP";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanJob {
    pub source: String,
    pub source_mounts: Vec<String>,
    pub work_dir: PathBuf,
    pub photorec: PathBuf,
    pub fls: Option<PathBuf>,
    pub icat: Option<PathBuf>,
    /// On Mac and Linux the runner works as root; it hands every file back
    /// to this user when it finishes, so the app can move and delete them.
    pub owner_uid: Option<u32>,
    pub owner_gid: Option<u32>,
    /// File systems on the card for the quick scan (each partition).
    #[serde(default)]
    pub quick_sources: Vec<QuickSource>,
    /// Mac: the whole disk to unmount while scanning (e.g. `/dev/disk4`), so
    /// the system can't write to the card (Spotlight, Trash, thumbnails) while
    /// its lost files are being read. It is mounted again afterwards.
    #[serde(default)]
    pub unmount: Option<String>,
    /// What the person wants back. Empty: everything.
    #[serde(default)]
    pub groups: Vec<FileGroup>,
}

/// Writes the job into its working folder and returns the job file's path.
pub fn write_job(job: &ScanJob) -> std::io::Result<PathBuf> {
    fs::create_dir_all(&job.work_dir)?;
    let _ = fs::remove_file(job.work_dir.join(STOP_FILE));
    let _ = fs::remove_file(job.work_dir.join(EVENTS_FILE));
    let p = job.work_dir.join(JOB_FILE);
    fs::write(&p, serde_json::to_vec_pretty(job)?)?;
    Ok(p)
}

/// Asks a running scan to stop.
pub fn request_stop(work_dir: &Path) -> std::io::Result<()> {
    fs::write(work_dir.join(STOP_FILE), b"stop")
}

/// An io error in plain words, without any path in it.
fn io_reason(e: &std::io::Error) -> String {
    match e.raw_os_error() {
        Some(1) => "macOS didn't allow it (Operation not permitted)".into(),
        Some(13) => "permission denied".into(),
        _ => e.kind().to_string(),
    }
}

/// Entry point of `--engine-runner <job.json>`. Returns the process exit code.
pub fn run_job_file(job_path: &Path) -> i32 {
    // What goes wrong here is printed for the app to report: nothing else can be told yet.
    let bytes = match fs::read(job_path) {
        Ok(b) => b,
        Err(e) => {
            eprintln!("the scan helper couldn't open its instructions: {}", io_reason(&e));
            return 2;
        }
    };
    let job: ScanJob = match serde_json::from_slice(&bytes) {
        Ok(j) => j,
        Err(_) => {
            eprintln!("the scan helper couldn't understand its instructions");
            return 2;
        }
    };
    let events_path = job.work_dir.join(EVENTS_FILE);
    let mut out = match OpenOptions::new().create(true).append(true).open(&events_path) {
        Ok(f) => f,
        Err(e) => {
            eprintln!("the scan helper couldn't write to the scan folder: {}", io_reason(&e));
            return 3;
        }
    };
    let mut write = |e: &ScanEvent| {
        if let Ok(line) = serde_json::to_string(e) {
            let _ = writeln!(out, "{line}");
            let _ = out.flush();
        }
    };

    let stop = StopFlag::default();
    let watcher = {
        let stop = stop.clone();
        let stop_file = job.work_dir.join(STOP_FILE);
        std::thread::spawn(move || loop {
            if stop_file.exists() {
                stop.stop();
                break;
            }
            std::thread::sleep(Duration::from_millis(300));
        })
    };

    let engines = Engines { photorec: job.photorec.clone(), fls: job.fls.clone(), icat: job.icat.clone() };
    let unmounted = job.unmount.as_deref().map(unmount).unwrap_or(false);
    let req = ScanRequest { source: &job.source, source_mounts: &job.source_mounts, quick_sources: &job.quick_sources, work_dir: &job.work_dir, engines: &engines, groups: &job.groups };
    let code = match run_scan(&req, &stop, |e| write(&e)) {
        Ok(()) => 0,
        Err(e) => {
            write(&ScanEvent::error(e.to_string(), e.code()));
            write(&ScanEvent::Done { files_found: 0, elapsed_secs: 0, stopped: false });
            4
        }
    };
    if unmounted {
        if let Some(disk) = job.unmount.as_deref() {
            mount(disk);
        }
    }
    hand_back(&job);
    stop.stop();
    let _ = fs::write(job.work_dir.join(STOP_FILE), b"done"); // also ends the watcher
    let _ = watcher.join();
    code
}

/// Takes the card's volumes off the desktop without changing anything on it.
#[cfg(target_os = "macos")]
fn unmount(disk: &str) -> bool {
    std::process::Command::new("/usr/sbin/diskutil").args(["unmountDisk", disk]).output().map(|o| o.status.success()).unwrap_or(false)
}
#[cfg(target_os = "macos")]
fn mount(disk: &str) {
    let _ = std::process::Command::new("/usr/sbin/diskutil").args(["mountDisk", disk]).output();
}
#[cfg(not(target_os = "macos"))]
fn unmount(_disk: &str) -> bool {
    false
}
#[cfg(not(target_os = "macos"))]
fn mount(_disk: &str) {}

#[cfg(unix)]
fn hand_back(job: &ScanJob) {
    use std::os::unix::fs::lchown;
    fn walk(p: &Path, uid: u32, gid: u32) {
        let _ = lchown(p, Some(uid), Some(gid));
        if p.is_dir() {
            if let Ok(rd) = fs::read_dir(p) {
                for e in rd.flatten() {
                    walk(&e.path(), uid, gid);
                }
            }
        }
    }
    if let (Some(uid), Some(gid)) = (job.owner_uid, job.owner_gid) {
        walk(&job.work_dir, uid, gid);
    }
}
#[cfg(not(unix))]
fn hand_back(_job: &ScanJob) {}

/// Follows `events.jsonl` as the runner writes it.
pub struct EventTail {
    path: PathBuf,
    pos: u64,
    partial: String,
}

impl EventTail {
    pub fn new(work_dir: &Path) -> Self {
        Self { path: work_dir.join(EVENTS_FILE), pos: 0, partial: String::new() }
    }

    /// Returns the events written since the last call.
    pub fn poll(&mut self) -> Vec<ScanEvent> {
        let Ok(mut f) = File::open(&self.path) else { return vec![] };
        if f.seek(SeekFrom::Start(self.pos)).is_err() {
            return vec![];
        }
        let mut reader = BufReader::new(f);
        let mut events = vec![];
        let mut line = String::new();
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    self.pos += n as u64;
                    if !line.ends_with('\n') {
                        self.partial.push_str(&line); // runner is mid-write; finish it next time
                        continue;
                    }
                    let full = std::mem::take(&mut self.partial) + line.trim_end();
                    if let Ok(e) = serde_json::from_str::<ScanEvent>(&full) {
                        events.push(e);
                    }
                }
            }
        }
        events
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tail_reads_whole_lines_only() {
        let dir = std::env::temp_dir().join(format!("grescue-tail-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let p = dir.join(EVENTS_FILE);
        fs::write(&p, "{\"type\":\"progress\",\"stage\":\"deep_scan\",\"files_found\":3,\"elapsed_secs\":1}\n{\"type\":\"don").unwrap();
        let mut t = EventTail::new(&dir);
        assert_eq!(t.poll().len(), 1);
        let mut f = OpenOptions::new().append(true).open(&p).unwrap();
        writeln!(f, "e\",\"files_found\":3,\"elapsed_secs\":2,\"stopped\":false}}").unwrap();
        let ev = t.poll();
        assert!(matches!(ev.as_slice(), [ScanEvent::Done { files_found: 3, .. }]));
        let _ = fs::remove_dir_all(&dir);
    }
}
