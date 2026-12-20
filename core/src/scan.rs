//! Scanning: finds lost files on a drive without ever writing to it.
//!
//! A scan runs two engines one after the other:
//! 1. Quick scan (The Sleuth Kit `fls` + `icat`): reads the drive's file
//!    table for deleted entries, so files come back with their names.
//! 2. Deep scan (PhotoRec): reads every sector and carves files out by their
//!    content. Works after formatting or when the file table is gone.
//!
//! Found files are written to a working folder that must be on ANOTHER drive.
//! The user then picks what to keep; [`crate::recover`] moves those files to
//! their final place and the rest are discarded.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Where each engine's program is. The app ships its own copies next to itself.
#[derive(Debug, Clone)]
pub struct Engines {
    pub photorec: PathBuf,
    pub fls: Option<PathBuf>,
    pub icat: Option<PathBuf>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    QuickScan,
    DeepScan,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileGroup {
    Photo,
    Raw,
    Video,
    Audio,
    Design,
    Document,
    Other,
}

pub fn group_for(ext: &str) -> FileGroup {
    match ext.to_ascii_lowercase().as_str() {
        "jpg" | "jpeg" | "heic" | "heif" | "hif" | "png" | "gif" | "webp" | "avif" | "bmp" => FileGroup::Photo,
        "cr2" | "cr3" | "crw" | "nef" | "nrw" | "arw" | "sr2" | "srf" | "raf" | "orf" | "rw2" | "pef" | "dng" | "3fr" | "fff"
        | "iiq" | "x3f" | "tif" | "tiff" => FileGroup::Raw,
        "mp4" | "mov" | "m4v" | "mts" | "m2ts" | "mxf" | "3gp" | "avi" | "mkv" | "braw" | "r3d" | "ari" | "crm" | "insv"
        | "lrv" => FileGroup::Video,
        "wav" | "aif" | "aiff" | "mp3" | "m4a" | "aac" | "flac" => FileGroup::Audio,
        "psd" | "psb" | "ai" | "eps" | "svg" | "indd" | "prproj" | "aep" | "drp" | "xmp" | "lrcat" | "blend" | "c4d" => FileGroup::Design,
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "zip" | "rar" | "7z" => FileGroup::Document,
        _ => FileGroup::Other,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FoundFile {
    /// Where the found copy sits in the working folder.
    pub path: PathBuf,
    /// Original name when the quick scan knew it, else a generated one.
    pub name: String,
    pub size_bytes: u64,
    pub group: FileGroup,
    pub source: Source,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ScanEvent {
    Stage { stage: Source },
    Found { file: FoundFile },
    Progress { stage: Source, files_found: usize, elapsed_secs: u64 },
    Done { files_found: usize, elapsed_secs: u64, stopped: bool },
    Error { message: String },
}

#[derive(Debug, thiserror::Error)]
pub enum ScanError {
    #[error("the working folder must not be on the drive being scanned")]
    SameDrive,
    #[error("could not prepare the working folder: {0}")]
    WorkFolder(std::io::Error),
    #[error("could not start {0}: {1}")]
    Start(&'static str, std::io::Error),
}

/// Lets the interface stop a running scan.
#[derive(Clone, Default)]
pub struct StopFlag(Arc<AtomicBool>);
impl StopFlag {
    pub fn stop(&self) {
        self.0.store(true, Ordering::SeqCst)
    }
    pub fn is_stopped(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
}

pub struct ScanRequest<'a> {
    /// Device or image to read, e.g. `/dev/rdisk4`, `\\.\PhysicalDrive2`, `card.img`.
    pub source: &'a str,
    /// Mount points of the source, used to refuse a working folder on it.
    pub source_mounts: &'a [String],
    pub work_dir: &'a Path,
    pub engines: &'a Engines,
}

/// Runs the quick scan then the deep scan, sending events as files appear.
/// Blocks until done or stopped; run it on a background thread.
pub fn run_scan(req: &ScanRequest, stop: &StopFlag, mut emit: impl FnMut(ScanEvent)) -> Result<(), ScanError> {
    let work = req.work_dir;
    let work_str = work.to_string_lossy().to_string();
    if req.source_mounts.iter().any(|m| !m.is_empty() && work_str.starts_with(m.as_str()) && m != "/") {
        return Err(ScanError::SameDrive);
    }
    fs::create_dir_all(work).map_err(ScanError::WorkFolder)?;
    let started = Instant::now();
    let mut found = 0usize;
    // Files the quick scan already returned, by size then content fingerprint,
    // so the deep scan doesn't show the same photo twice.
    let mut known: std::collections::HashMap<u64, Vec<u64>> = std::collections::HashMap::new();

    // ---- 1. quick scan ----
    if let (Some(fls), Some(icat)) = (&req.engines.fls, &req.engines.icat) {
        emit(ScanEvent::Stage { stage: Source::QuickScan });
        let qdir = work.join("quick");
        fs::create_dir_all(&qdir).map_err(ScanError::WorkFolder)?;
        for entry in list_deleted(fls, req.source).unwrap_or_default() {
            if stop.is_stopped() {
                break;
            }
            let safe = sanitize(&entry.name);
            let dest = qdir.join(format!("{}_{}", entry.inode.replace(['-', ':'], "_"), safe));
            if extract(icat, req.source, &entry.inode, &dest).is_ok() {
                let size = fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
                if size == 0 {
                    let _ = fs::remove_file(&dest);
                    continue;
                }
                found += 1;
                known.entry(size).or_default().push(fingerprint(&dest));
                emit(ScanEvent::Found { file: file_info(&dest, restore_name(&entry.name), size, Source::QuickScan) });
            }
        }
    }

    // ---- 2. deep scan ----
    if !stop.is_stopped() {
        emit(ScanEvent::Stage { stage: Source::DeepScan });
        let ddir = work.join("deep");
        fs::create_dir_all(&ddir).map_err(ScanError::WorkFolder)?;
        let _ = fs::remove_file(ddir.join("photorec.ses"));
        let mut child = start_photorec(&req.engines.photorec, req.source, &ddir)?;
        let mut seen: HashSet<PathBuf> = HashSet::new();
        let mut last_progress = Instant::now();
        loop {
            let finished = child.try_wait().ok().flatten().is_some();
            for (p, size) in new_files(&ddir, &mut seen) {
                if finished || is_settled(&p, size) {
                    crate::trim::trim_if_needed(&p);
                    let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(size);
                    if known.get(&size).map(|fps| fps.contains(&fingerprint(&p))).unwrap_or(false) {
                        let _ = fs::remove_file(&p); // already found by the quick scan, with its name
                        continue;
                    }
                    found += 1;
                    let name = p.file_name().unwrap_or_default().to_string_lossy().to_string();
                    emit(ScanEvent::Found { file: file_info(&p, name, size, Source::DeepScan) });
                } else {
                    seen.remove(&p); // still being written; look again next round
                }
            }
            if finished {
                break;
            }
            if stop.is_stopped() {
                let _ = child.kill();
                let _ = child.wait();
                break;
            }
            if last_progress.elapsed() >= Duration::from_secs(1) {
                emit(ScanEvent::Progress { stage: Source::DeepScan, files_found: found, elapsed_secs: started.elapsed().as_secs() });
                last_progress = Instant::now();
            }
            std::thread::sleep(Duration::from_millis(400));
        }
    }

    emit(ScanEvent::Done { files_found: found, elapsed_secs: started.elapsed().as_secs(), stopped: stop.is_stopped() });
    Ok(())
}

struct Deleted {
    inode: String,
    name: String,
}

fn list_deleted(fls: &Path, source: &str) -> std::io::Result<Vec<Deleted>> {
    let out = hidden(Command::new(fls)).args(["-r", "-d", "-p", source]).output()?;
    let text = String::from_utf8_lossy(&out.stdout);
    Ok(text
        .lines()
        .filter(|l| l.starts_with("r/r"))
        .filter_map(|l| {
            let (meta, name) = l.split_once(':')?;
            let inode = meta.split_whitespace().last()?.to_string();
            Some(Deleted { inode, name: name.trim().to_string() })
        })
        .collect())
}

fn extract(icat: &Path, source: &str, inode: &str, dest: &Path) -> std::io::Result<()> {
    let f = fs::File::create(dest)?;
    let status = hidden(Command::new(icat)).args([source, inode]).stdout(f).stderr(Stdio::null()).status()?;
    if status.success() { Ok(()) } else { Err(std::io::Error::other("icat failed")) }
}

fn start_photorec(photorec: &Path, source: &str, out: &Path) -> Result<Child, ScanError> {
    let recup = out.join("recup");
    // PhotoRec runs inside the working folder, so a relative image path must be made absolute.
    let source_abs = if Path::new(source).is_file() {
        fs::canonicalize(source)
            // Windows adds a \\?\ prefix that PhotoRec does not understand.
            .map(|p| p.to_string_lossy().trim_start_matches(r"\\?\").to_string())
            .unwrap_or_else(|_| source.to_string())
    } else {
        source.to_string()
    };
    let source = source_abs.as_str();
    // The engine also runs from inside the working folder, so its own path must be absolute too.
    let photorec = fs::canonicalize(photorec).unwrap_or_else(|_| photorec.to_path_buf());
    let photorec_s = photorec.to_string_lossy().trim_start_matches(r"\\?\").to_string();
    hidden(Command::new(photorec_s))
        .current_dir(out)
        .args(["/log", "/d"])
        .arg(&recup)
        .args(["/cmd", source, "partition_none,fileopt,everything,enable,search"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| ScanError::Start("PhotoRec", e))
}

/// Files that appeared in the deep scan's folders since the last look.
fn new_files(dir: &Path, seen: &mut HashSet<PathBuf>) -> Vec<(PathBuf, u64)> {
    let mut out = vec![];
    let Ok(entries) = fs::read_dir(dir) else { return out };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() && p.file_name().map(|n| n.to_string_lossy().starts_with("recup")).unwrap_or(false) {
            if let Ok(files) = fs::read_dir(&p) {
                for f in files.flatten() {
                    let fp = f.path();
                    let n = fp.file_name().unwrap_or_default().to_string_lossy().to_string();
                    if n == "report.xml" || !fp.is_file() || seen.contains(&fp) {
                        continue;
                    }
                    seen.insert(fp.clone());
                    out.push((fp, f.metadata().map(|m| m.len()).unwrap_or(0)));
                }
            }
        }
    }
    out
}

/// A content fingerprint for spotting the same file found twice.
fn fingerprint(p: &Path) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    if let Ok(bytes) = fs::read(p) {
        bytes.hash(&mut h);
    }
    h.finish()
}

/// PhotoRec writes one file at a time; a file whose size stopped changing is complete.
fn is_settled(p: &Path, size_before: u64) -> bool {
    std::thread::sleep(Duration::from_millis(150));
    fs::metadata(p).map(|m| m.len() == size_before && size_before > 0).unwrap_or(false)
}

fn file_info(p: &Path, name: String, size: u64, source: Source) -> FoundFile {
    let ext = Path::new(&name).extension().map(|e| e.to_string_lossy().to_string()).unwrap_or_default();
    FoundFile { path: p.to_path_buf(), name, size_bytes: size, group: group_for(&ext), source }
}

/// FAT marks a deleted name by overwriting its first letter; show it as "_".
fn restore_name(name: &str) -> String {
    let base = name.rsplit('/').next().unwrap_or(name);
    base.to_string()
}

fn sanitize(name: &str) -> String {
    name.rsplit('/').next().unwrap_or(name).chars().map(|c| if c.is_alphanumeric() || ".-_ ".contains(c) { c } else { '_' }).collect()
}

/// On Windows, engine programs must not flash a console window.
#[allow(unused_mut)]
fn hidden(mut cmd: Command) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}
