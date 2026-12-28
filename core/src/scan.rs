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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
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
    /// `code` lets the window show the right help: "no_access", "card_gone",
    /// "unreadable" or "engine_failed".
    Error {
        message: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        code: Option<String>,
    },
}

impl ScanEvent {
    pub fn error(message: impl Into<String>, code: Option<&str>) -> Self {
        ScanEvent::Error { message: message.into(), code: code.map(String::from) }
    }
}

/// One file system the quick scan reads: its own device, or the whole disk
/// plus where the volume starts (in 512-byte sectors).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct QuickSource {
    pub path: String,
    #[serde(default)]
    pub offset_sectors: u64,
}

#[derive(Debug, thiserror::Error)]
pub enum ScanError {
    #[error("the working folder must not be on the drive being scanned")]
    SameDrive,
    #[error("the computer didn't let G-Rescue read the card ({0})")]
    NoAccess(String),
    #[error("the card isn't connected any more ({0})")]
    Gone(String),
    #[error("there's no card in this reader slot ({0})")]
    NoCard(String),
    #[error("the card couldn't be read ({0})")]
    Unreadable(String),
    #[error("could not prepare the working folder: {0}")]
    WorkFolder(std::io::Error),
    #[error("could not start {0}: {1}")]
    Start(&'static str, std::io::Error),
}

/// Lets the interface stop a running scan.
#[derive(Clone, Default)]
pub struct StopFlag(Arc<AtomicBool>);
impl ScanError {
    pub fn code(&self) -> Option<&'static str> {
        match self {
            ScanError::NoAccess(_) => Some("no_access"),
            ScanError::Gone(_) => Some("card_gone"),
            ScanError::NoCard(_) => Some("no_card"),
            ScanError::Unreadable(_) => Some("unreadable"),
            // The engine program couldn't be started: usually an antivirus
            // blocked or removed it, or the install is incomplete.
            ScanError::Start(..) => Some("engine_blocked"),
            _ => None,
        }
    }
}

/// Windows errors that mean the reader is there but holds no card:
/// 21 "The device is not ready", 1110 "The media in the drive may have changed",
/// 1112 "There is no media in the drive", 1167 "The device is not connected".
pub fn is_no_card_windows(os: Option<i32>) -> bool {
    matches!(os, Some(21) | Some(1110) | Some(1112) | Some(1167))
}

/// Checks the card can really be read before the engines start, so a
/// blocked or missing card shows a clear message instead of "no files".
pub fn check_readable(source: &str) -> Result<(), ScanError> {
    use std::io::Read;
    let explain = |e: std::io::Error| -> ScanError {
        let text = e.to_string();
        let os = e.raw_os_error();
        if cfg!(windows) && is_no_card_windows(os) {
            return ScanError::NoCard(text);
        }
        match (e.kind(), os) {
            (std::io::ErrorKind::PermissionDenied, _) | (_, Some(1)) | (_, Some(13)) => ScanError::NoAccess(text),
            (std::io::ErrorKind::NotFound, _) | (_, Some(6)) => ScanError::Gone(text),
            _ => ScanError::Unreadable(text),
        }
    };
    let mut f = fs::File::open(source).map_err(explain)?;
    // Raw devices only read whole sectors.
    let mut buf = vec![0u8; 4096];
    match f.read(&mut buf) {
        Ok(_) => Ok(()),
        Err(e) => Err(explain(e)),
    }
}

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
    /// File systems for the quick scan. Empty: read `source` itself.
    pub quick_sources: &'a [QuickSource],
    pub work_dir: &'a Path,
    pub engines: &'a Engines,
    /// What the person wants back (photos, videos...). Empty: everything.
    pub groups: &'a [FileGroup],
}

impl ScanRequest<'_> {
    fn wants(&self, g: FileGroup) -> bool {
        self.groups.is_empty() || self.groups.contains(&g)
    }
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
    check_readable(req.source)?;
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
        let whole = [QuickSource { path: req.source.to_string(), offset_sectors: 0 }];
        let sources = if req.quick_sources.is_empty() { &whole[..] } else { req.quick_sources };
        // Finding names is a bonus: after a format there are none, and the deep
        // scan finds the files anyway. So it never gets more than a few minutes.
        let deadline = Instant::now() + QUICK_SCAN_LIMIT;
        for (n, src) in sources.iter().enumerate() {
            for entry in list_deleted(fls, src, stop, deadline) {
                if stop.is_stopped() {
                    break;
                }
                let ext = Path::new(&entry.name).extension().map(|e| e.to_string_lossy().to_string()).unwrap_or_default();
                if !req.wants(group_for(&ext)) {
                    continue;
                }
                let safe = sanitize(&entry.name);
                let dest = qdir.join(format!("{n}_{}_{}", entry.inode.replace(['-', ':'], "_"), safe));
                if extract(icat, src, &entry.inode, &dest).is_ok() {
                    let size = fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
                    if size == 0 {
                        let _ = fs::remove_file(&dest);
                        continue;
                    }
                    found += 1;
                    known.entry(size).or_default().push(fingerprint(&dest));
                    emit(ScanEvent::Found { file: file_info(&dest, restore_name(&entry.name), size, Source::QuickScan) });
                } else {
                    let _ = fs::remove_file(&dest);
                }
            }
        }
    }

    // ---- 2. deep scan ----
    if !stop.is_stopped() {
        emit(ScanEvent::Stage { stage: Source::DeepScan });
        let ddir = work.join("deep");
        fs::create_dir_all(&ddir).map_err(ScanError::WorkFolder)?;
        let _ = fs::remove_file(ddir.join("photorec.ses"));
        let mut child = start_photorec(&req.engines.photorec, req.source, &ddir, req.groups)?;
        let mut seen: HashSet<PathBuf> = HashSet::new();
        let mut last_progress = Instant::now();
        let mut exit: Option<std::process::ExitStatus> = None;
        loop {
            if exit.is_none() {
                exit = child.try_wait().ok().flatten();
            }
            let finished = exit.is_some();
            // PhotoRec writes one file at a time. The newest file may still be
            // growing, so it waits until a newer one appears or the engine ends.
            let mut batch = new_files(&ddir, &mut seen);
            if !finished && !batch.is_empty() {
                batch.sort_by_key(|(p, _)| fs::metadata(p).and_then(|m| m.modified()).ok());
                let (newest, _) = batch.pop().unwrap();
                seen.remove(&newest);
            }
            for (p, size) in batch {
                crate::trim::trim_if_needed(&p);
                let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(size);
                if known.get(&size).map(|fps| fps.contains(&fingerprint(&p))).unwrap_or(false) {
                    let _ = fs::remove_file(&p); // already found by the quick scan, with its name
                    continue;
                }
                let name = p.file_name().unwrap_or_default().to_string_lossy().to_string();
                let info = file_info(&p, name, size, Source::DeepScan);
                if !req.wants(info.group) {
                    let _ = fs::remove_file(&p); // a type the person didn't ask for
                    continue;
                }
                found += 1;
                emit(ScanEvent::Found { file: info });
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
        // PhotoRec that stops on its own without finishing its pass (it couldn't
        // open the card, or crashed) must never look like "no files found".
        if !stop.is_stopped() {
            if let Some(problem) = engine_problem(&ddir, exit) {
                let code = if problem.contains("not permitted") || problem.contains("Permission denied") { "no_access" } else { "engine_failed" };
                emit(ScanEvent::error(problem, Some(code)));
            }
        }
    }

    emit(ScanEvent::Done { files_found: found, elapsed_secs: started.elapsed().as_secs(), stopped: stop.is_stopped() });
    Ok(())
}

pub(crate) struct Deleted {
    pub(crate) inode: String,
    pub(crate) name: String,
}

fn offset_args(src: &QuickSource) -> Vec<String> {
    if src.offset_sectors > 0 { vec!["-o".into(), src.offset_sectors.to_string()] } else { vec![] }
}

/// How long the quick scan may look for deleted names on one card.
pub const QUICK_SCAN_LIMIT: Duration = Duration::from_secs(150);

/// Runs a command and returns what it printed, or None if it was stopped or ran out of time.
fn run_capped(mut cmd: Command, stop: &StopFlag, deadline: Instant) -> Option<String> {
    use std::io::Read;
    let mut child = cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let mut out = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = out.read_to_end(&mut buf);
        buf
    });
    loop {
        if child.try_wait().ok().flatten().is_some() {
            break;
        }
        if stop.is_stopped() || Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            let _ = reader.join();
            return None;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    reader.join().ok().map(|b| String::from_utf8_lossy(&b).into_owned())
}

/// Lists deleted files folder by folder. `fls -r` would also list
/// "$OrphanFiles", which on FAT and exFAT means reading every corner of the
/// card in tiny pieces: hours on a big card. Orphans are left to the deep scan.
fn list_deleted(fls: &Path, src: &QuickSource, stop: &StopFlag, deadline: Instant) -> Vec<Deleted> {
    let mut found = vec![];
    let mut queue: std::collections::VecDeque<(Option<String>, String)> = std::collections::VecDeque::from([(None, String::new())]);
    let mut visited = 0usize;
    while let Some((dir, prefix)) = queue.pop_front() {
        visited += 1;
        if visited > 20_000 {
            break;
        }
        let mut cmd = hidden(Command::new(fls));
        cmd.args(offset_args(src)).arg(&src.path);
        if let Some(d) = &dir {
            cmd.arg(d);
        }
        let Some(text) = run_capped(cmd, stop, deadline) else { break };
        for e in parse_fls_entries(&text) {
            let path = if prefix.is_empty() { e.name.clone() } else { format!("{prefix}/{}", e.name) };
            if e.is_dir {
                if !e.name.starts_with('$') && e.name != "." && e.name != ".." && !e.realloc {
                    queue.push_back((Some(e.inode.clone()), path));
                }
            } else if e.deleted && !e.realloc {
                found.push(Deleted { inode: e.inode, name: path });
            }
        }
    }
    found
}

pub(crate) struct Entry {
    pub(crate) inode: String,
    pub(crate) name: String,
    pub(crate) is_dir: bool,
    pub(crate) deleted: bool,
    pub(crate) realloc: bool,
}

/// One folder's listing from `fls` (no -r): "r/r * 37:\tIMG.JPG", "d/d 12:\tDCIM".
pub(crate) fn parse_fls_entries(text: &str) -> Vec<Entry> {
    text.lines()
        .filter_map(|l| {
            let (meta, name) = l.split_once(':')?;
            let name = name.trim().to_string();
            let kind = meta.split_whitespace().next()?;
            let is_dir = kind.ends_with("/d");
            let is_file = kind.ends_with("/r") || kind.ends_with("/-");
            if name.is_empty() || !(is_dir || is_file) {
                return None;
            }
            let deleted = meta.split_whitespace().any(|t| t == "*");
            let realloc = meta.contains("realloc");
            let inode = meta.split_whitespace().last()?.split('(').next()?.to_string();
            Some(Entry { inode, name, is_dir, deleted, realloc })
        })
        .collect()
}

/// Deleted files from `fls -r -d -p`. Entries whose space is already reused
/// ("realloc") are left out: their content belongs to another file now.
pub(crate) fn parse_fls(text: &str) -> Vec<Deleted> {
    text.lines()
        .filter(|l| l.starts_with("r/r") || l.starts_with("-/r"))
        .filter_map(|l| {
            let (meta, name) = l.split_once(':')?;
            if meta.contains("realloc") {
                return None;
            }
            let inode = meta.split_whitespace().last()?.to_string();
            let name = name.trim();
            if name.is_empty() || name.ends_with("/.") || name.ends_with("/..") {
                return None;
            }
            Some(Deleted { inode, name: name.to_string() })
        })
        .collect()
}

fn extract(icat: &Path, src: &QuickSource, inode: &str, dest: &Path) -> std::io::Result<()> {
    let f = fs::File::create(dest)?;
    let status = hidden(Command::new(icat)).args(offset_args(src)).arg(&src.path).arg(inode).stdout(f).stderr(Stdio::null()).status()?;
    if status.success() { Ok(()) } else { Err(std::io::Error::other("icat failed")) }
}

/// What went wrong with PhotoRec, if it ended without completing its pass.
fn engine_problem(ddir: &Path, exit: Option<std::process::ExitStatus>) -> Option<String> {
    let said = fs::read_to_string(ddir.join("engine.txt")).unwrap_or_default();
    let said: String = said.lines().map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" ");
    let log = fs::read_to_string(ddir.join("photorec.log")).unwrap_or_default();
    let ok = exit.map(|e| e.success()).unwrap_or(false);
    // PhotoRec says "exited normally" even when it had to stop early, for
    // example when it couldn't save a file; its log tells the truth.
    let stopped_early = log.lines().find(|l| l.contains("Cannot create file") || l.contains("has been stopped") || l.contains("No space left"));
    if let Some(line) = stopped_early {
        return Some(format!("the deep scan had to stop: {}", line.trim()));
    }
    if ok && !log.is_empty() {
        // It must have started reading the card ("Pass 1 ..."); an option
        // it didn't understand makes it quit before searching.
        if !log.contains("Pass ") {
            return Some("the deep scan engine quit before it started searching".into());
        }
        return None;
    }
    if said.contains("terminfo") || said.contains("Extract all files") {
        return Some("the deep scan engine is missing some of its files. Please install the latest G-Rescue from g-rescue.web.app".into());
    }
    let mut why = if said.is_empty() { "the deep scan engine stopped before it could read the card".to_string() } else { said };
    if why.len() > 300 {
        why.truncate(300);
    }
    Some(why)
}

fn start_photorec(photorec: &Path, source: &str, out: &Path, groups: &[FileGroup]) -> Result<Child, ScanError> {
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
    // What PhotoRec prints (for example why it couldn't open the card) is kept,
    // so a failure can be shown and reported instead of looking like an empty card.
    let said = fs::File::create(out.join("engine.txt")).map_err(ScanError::WorkFolder)?;
    let said2 = said.try_clone().map_err(ScanError::WorkFolder)?;
    let mut cmd = hidden(Command::new(&photorec_s));
    cmd.current_dir(out)
        // Started by the system's password prompt there is no terminal; PhotoRec still draws its screen.
        .env("TERM", "xterm-256color");
    // On Windows PhotoRec is a Cygwin program: it needs the terminal
    // descriptions in the "terminfo" folder shipped next to it, and it can't
    // find that folder by itself from a Windows path (it looks for "/").
    if cfg!(windows) {
        if let Some(dir) = photorec.parent().map(|d| d.join("terminfo")) {
            cmd.env("TERM", "cygwin").env("TERMINFO", cygwin_path(&dir));
        }
    }
    cmd.args(["/log", "/d"])
        .arg(&recup)
        .args(["/cmd", source, &photorec_command_for(groups)])
        .stdin(Stdio::null())
        .stdout(Stdio::from(said))
        .stderr(Stdio::from(said2))
        .spawn()
        .map_err(|e| ScanError::Start("PhotoRec", e))
}

/// A Windows path as Cygwin programs read it: C:\\Program Files\\x -> /cygdrive/c/Program Files/x.
pub fn cygwin_path(p: &Path) -> String {
    let s = p.to_string_lossy().trim_start_matches(r"\\?\").replace('\\', "/");
    let b = s.as_bytes();
    if b.len() >= 2 && b[1] == b':' && b[0].is_ascii_alphabetic() {
        format!("/cygdrive/{}{}", (b[0] as char).to_ascii_lowercase(), &s[2..])
    } else {
        s
    }
}

/// The file types creatives lose, by PhotoRec's own names. Searching for
/// every type PhotoRec knows floods the results with junk (mail and log
/// fragments) and, worse, a false match inside a photo cuts that photo short.
/// tif covers TIFF-based RAW (CR2, NEF, ARW, DNG, PEF, SR2); mov covers
/// MP4, MOV, CR3 and HEIC; riff covers AVI and WAV; zip covers DOCX/XLSX.
pub const DEEP_SCAN_TYPES: [&str; 36] = [
    "jpg", "png", "gif", "bmp", "tif", "crw", "raf", "orf", "rw2", "mrw", "raw", "ari", "psd", "psb", "indd", "pdf", "ps",
    "dpx", "afdesign", "mov", "mpg", "m2ts", "ts", "mxf", "mkv", "riff", "flv", "dv", "mlv", "mp3", "flac", "ogg", "aif", "caf",
    "asf", "zip",
];

pub fn photorec_command() -> String {
    photorec_command_for(&[])
}

/// PhotoRec's types for what the person chose. A container type (mov, riff,
/// zip) can hold several kinds of file; what isn't wanted is dropped after.
pub fn photorec_types(groups: &[FileGroup]) -> Vec<&'static str> {
    if groups.is_empty() || groups.contains(&FileGroup::Other) {
        return DEEP_SCAN_TYPES.to_vec();
    }
    let mut out: Vec<&'static str> = vec![];
    for g in groups {
        let t: &[&'static str] = match g {
            FileGroup::Photo => &["jpg", "png", "gif", "bmp", "mov"],
            FileGroup::Raw => &["tif", "crw", "raf", "orf", "rw2", "mrw", "raw", "ari", "mov"],
            FileGroup::Video => &["mov", "mpg", "m2ts", "ts", "mxf", "mkv", "riff", "flv", "dv", "mlv", "asf"],
            FileGroup::Audio => &["mp3", "flac", "ogg", "aif", "caf", "riff", "asf", "mov"],
            FileGroup::Design => &["psd", "psb", "indd", "pdf", "ps", "dpx", "afdesign", "tif", "png"],
            FileGroup::Document => &["pdf", "zip"],
            FileGroup::Other => &[],
        };
        for x in t {
            if !out.contains(x) {
                out.push(x);
            }
        }
    }
    out
}

pub fn photorec_command_for(groups: &[FileGroup]) -> String {
    let types: Vec<String> = photorec_types(groups).iter().map(|t| format!("{t},enable")).collect();
    format!("partition_none,fileopt,everything,disable,{},search", types.join(","))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_paths_for_cygwin() {
        assert_eq!(cygwin_path(Path::new(r"C:\Program Files\G-Rescue\engines\terminfo")), "/cygdrive/c/Program Files/G-Rescue/engines/terminfo");
        assert_eq!(cygwin_path(Path::new(r"\\?\D:\x\terminfo")), "/cygdrive/d/x/terminfo");
        assert_eq!(cygwin_path(Path::new("/Applications/G-Rescue.app/engines/terminfo")), "/Applications/G-Rescue.app/engines/terminfo");
    }

    #[test]
    fn reads_one_folder_from_fls() {
        let out = "d/d 4:\tDCIM\nr/r * 37:\tDSC01042.JPG\nr/r 38:\tDSC01043.JPG\nr/r * 52(realloc):\told.ARW\nd/d * 12:\tOLD\nV/V 999:\t$OrphanFiles\n";
        let e = parse_fls_entries(out);
        assert_eq!(e.len(), 5); // the orphan folder is not a d/d entry
        assert!(e[0].is_dir && !e[0].deleted && e[0].inode == "4");
        assert!(e[1].deleted && !e[1].realloc && e[1].inode == "37");
        assert!(!e[2].deleted);
        assert!(e[3].realloc && e[3].inode == "52");
        assert!(e[4].is_dir && e[4].deleted);
    }

    #[test]
    fn a_slow_engine_is_cut_off() {
        let mut cmd = Command::new("sleep");
        cmd.arg("30");
        let t = Instant::now();
        assert!(run_capped(cmd, &StopFlag::default(), Instant::now() + Duration::from_millis(500)).is_none());
        assert!(t.elapsed() < Duration::from_secs(5));
        let stop = StopFlag::default();
        stop.stop();
        let mut cmd = Command::new("sleep");
        cmd.arg("30");
        assert!(run_capped(cmd, &stop, Instant::now() + Duration::from_secs(60)).is_none());
    }

    #[test]
    fn reads_deleted_entries_from_fls() {
        let out = "r/r * 37:\tDCIM/100MSDCF/DSC01042.JPG\nr/r 38:\tDCIM/100MSDCF/DSC01043.JPG\n-/r * 52(realloc):\tDCIM/old.ARW\n-/r * 61:\tPRIVATE/M4ROOT/CLIP/C0012.MP4\nd/d * 12:\tDCIM/OLD\n";
        let d = parse_fls(out);
        let names: Vec<&str> = d.iter().map(|x| x.name.as_str()).collect();
        // fls -d lists only deleted entries; a live one would not appear.
        assert_eq!(names, ["DCIM/100MSDCF/DSC01042.JPG", "DCIM/100MSDCF/DSC01043.JPG", "PRIVATE/M4ROOT/CLIP/C0012.MP4"]);
        assert_eq!(d[0].inode, "37");
        assert_eq!(d[2].inode, "61");
    }

    #[test]
    fn missing_card_is_reported_not_scanned() {
        let e = check_readable("/definitely/not/a/card").unwrap_err();
        assert_eq!(e.code(), Some("card_gone"));
        assert!(is_no_card_windows(Some(21)) && is_no_card_windows(Some(1112)) && !is_no_card_windows(Some(5)) && !is_no_card_windows(None));
        assert_eq!(ScanError::NoCard("x".into()).code(), Some("no_card"));
        let blocked = ScanError::Start("PhotoRec", std::io::Error::from(std::io::ErrorKind::NotFound));
        assert_eq!(blocked.code(), Some("engine_blocked"));
    }

    #[test]
    fn engine_that_quits_early_is_a_problem() {
        let dir = std::env::temp_dir().join(format!("grescue-engine-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("engine.txt"), "\nUnable to open file or device /dev/rdisk4: Operation not permitted\n").unwrap();
        let st = std::process::Command::new("false").status().unwrap();
        let p = engine_problem(&dir, Some(st)).unwrap();
        assert!(p.contains("Operation not permitted"));
        // A finished pass with its log is fine.
        fs::write(dir.join("photorec.log"), "Pass 1 - Reading sector\nElapsed time 0h01m\n").unwrap();
        let ok = std::process::Command::new("true").status().unwrap();
        assert!(engine_problem(&dir, Some(ok)).is_none());
        // ... but not one that stopped early and still "exited normally".
        fs::write(dir.join("photorec.log"), "Pass 1\nCannot create file /x/recup.1/f1.jpg: No space left on device\nPhotoRec has been stopped\nPhotoRec exited normally.\n").unwrap();
        assert!(engine_problem(&dir, Some(ok)).unwrap().contains("Cannot create file"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn deep_scan_looks_for_creative_types_only() {
        let c = photorec_command();
        assert!(c.starts_with("partition_none,fileopt,everything,disable,jpg,enable,"));
        assert!(c.ends_with(",search"));
        assert!(!c.contains("dovecot") && !c.contains("txt"));
        // Photos only: no video or audio containers beyond mov (HEIC lives there).
        let t = photorec_types(&[FileGroup::Photo]);
        assert!(t.contains(&"jpg") && t.contains(&"mov") && !t.contains(&"mxf") && !t.contains(&"mp3"));
        // Every type asked for is one PhotoRec 7.2 knows.
        for g in [FileGroup::Photo, FileGroup::Raw, FileGroup::Video, FileGroup::Audio, FileGroup::Design, FileGroup::Document] {
            for x in photorec_types(&[g]) {
                assert!(DEEP_SCAN_TYPES.contains(&x), "{x}");
            }
        }
    }
}
