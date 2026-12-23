//! Recover: moves the files the user picked from the scan's working folder to
//! their final place, sorted into folders by type, then reports what happened.

use crate::scan::{FileGroup, FoundFile};
use crate::usage::{Usage, FREE_LIMIT_BYTES};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RecoverReport {
    pub destination: PathBuf,
    pub recovered: usize,
    pub recovered_bytes: u64,
    /// Files that couldn't be saved, with the reason in plain words.
    pub failed: Vec<(String, String)>,
    /// Files left out because they would pass the free 1 TB limit.
    pub over_limit: usize,
    pub used_bytes_after: u64,
}

pub fn folder_for(group: FileGroup) -> &'static str {
    match group {
        FileGroup::Photo => "Photos",
        FileGroup::Raw => "RAW photos",
        FileGroup::Video => "Videos",
        FileGroup::Audio => "Audio",
        FileGroup::Design => "Design files",
        FileGroup::Document => "Documents",
        FileGroup::Other => "Other files",
    }
}

/// A file name that doesn't exist yet in `dir`: "DSC0001.JPG", then "DSC0001 (2).JPG"...
fn unique(dir: &Path, name: &str) -> PathBuf {
    let p = dir.join(name);
    if !p.exists() {
        return p;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
        _ => (name.to_string(), String::new()),
    };
    (2..).map(|n| dir.join(format!("{stem} ({n}){ext}"))).find(|p| !p.exists()).unwrap()
}

/// Deleted FAT names lose their first letter (shown as "_" by the engine).
/// Keep the name readable and safe on every system.
pub fn display_name(f: &FoundFile) -> String {
    let n: String = f.name.chars().map(|c| if "\\/:*?\"<>|".contains(c) || c.is_control() { '_' } else { c }).collect();
    if n.trim().is_empty() { "recovered-file".into() } else { n }
}

/// Moves `files` into `destination`, sorted by type. Never touches the card.
pub fn recover(files: &[FoundFile], destination: &Path, usage: &mut Usage) -> RecoverReport {
    recover_with_progress(files, destination, usage, |_, _| {})
}

/// As [`recover`], telling `progress` before each file: how many are done, and which comes next.
pub fn recover_with_progress(files: &[FoundFile], destination: &Path, usage: &mut Usage, mut progress: impl FnMut(usize, &FoundFile)) -> RecoverReport {
    let mut rep = RecoverReport { destination: destination.to_path_buf(), recovered: 0, recovered_bytes: 0, failed: vec![], over_limit: 0, used_bytes_after: 0 };
    for (i, f) in files.iter().enumerate() {
        progress(i, f);
        if usage.used_bytes + f.size_bytes > FREE_LIMIT_BYTES {
            rep.over_limit += 1;
            continue;
        }
        let dir = destination.join(folder_for(f.group));
        if let Err(e) = fs::create_dir_all(&dir) {
            rep.failed.push((display_name(f), format!("couldn't make the folder: {e}")));
            continue;
        }
        let target = unique(&dir, &display_name(f));
        // Same drive: an instant move. Another drive: copy, then remove the working copy.
        let moved = fs::rename(&f.path, &target).or_else(|_| {
            // Once the copy is safely written, the file is saved even if the
            // working copy can't be removed (Done clears that folder anyway).
            match fs::copy(&f.path, &target) {
                Ok(_) => {
                    let _ = fs::remove_file(&f.path);
                    Ok(())
                }
                Err(e) => {
                    let _ = fs::remove_file(&target); // never leave half a file behind
                    Err(e)
                }
            }
        });
        match moved {
            Ok(()) => {
                rep.recovered += 1;
                rep.recovered_bytes += f.size_bytes;
                usage.used_bytes += f.size_bytes;
            }
            Err(e) => rep.failed.push((display_name(f), plain_error(&e))),
        }
    }
    rep.used_bytes_after = usage.used_bytes;
    rep
}

fn plain_error(e: &std::io::Error) -> String {
    match e.kind() {
        std::io::ErrorKind::NotFound => "the found copy is no longer there".into(),
        std::io::ErrorKind::PermissionDenied => "this computer didn't allow saving it there".into(),
        _ if e.raw_os_error() == Some(28) || e.raw_os_error() == Some(112) => "the destination drive is full".into(),
        _ => e.to_string(),
    }
}

/// Removes a scan's working folder (the files the user didn't keep).
pub fn discard_scan(work_dir: &Path) -> std::io::Result<()> {
    // Only ever delete G-Rescue's own scan folders.
    let ok = work_dir.file_name().map(|n| n.to_string_lossy().starts_with("scan-")).unwrap_or(false)
        && work_dir.parent().and_then(|p| p.file_name()).map(|n| n == ".scans").unwrap_or(false);
    if !ok {
        return Err(std::io::Error::other("not a G-Rescue scan folder"));
    }
    fs::remove_dir_all(work_dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scan::Source;

    #[test]
    fn recovers_sorted_unique_and_respects_limit() {
        let root = std::env::temp_dir().join(format!("grescue-recover-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let work = root.join(".scans").join("scan-1");
        fs::create_dir_all(&work).unwrap();
        let mut files = vec![];
        for (i, (name, g)) in [("A.JPG", FileGroup::Photo), ("A.JPG", FileGroup::Photo), ("C0001.MP4", FileGroup::Video), ("big.mov", FileGroup::Video)].iter().enumerate() {
            let p = work.join(format!("{i}_{name}"));
            fs::write(&p, vec![1u8; 10]).unwrap();
            let size = if *name == "big.mov" { FREE_LIMIT_BYTES } else { 10 };
            files.push(FoundFile { path: p, name: name.to_string(), size_bytes: size, group: *g, source: Source::QuickScan });
        }
        let dest = root.join("Recovered");
        let mut usage = Usage { used_bytes: 0 };
        let rep = recover(&files, &dest, &mut usage);
        assert_eq!(rep.recovered, 3);
        assert_eq!(rep.over_limit, 1);
        assert!(dest.join("Photos").join("A.JPG").exists());
        assert!(dest.join("Photos").join("A (2).JPG").exists());
        assert!(dest.join("Videos").join("C0001.MP4").exists());
        assert_eq!(usage.used_bytes, 30);
        discard_scan(&work).unwrap();
        assert!(!work.exists());
        assert!(discard_scan(&dest).is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
