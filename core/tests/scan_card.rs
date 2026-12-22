//! Runs a real scan on a virtual FAT32 card. Skipped where the card tools
//! (mkfs.vfat, mcopy, mdel) or the engines (photorec, fls, icat) are missing.

use grescue_core::scan::{run_scan, Engines, ScanEvent, ScanRequest, Source, StopFlag};
use std::path::PathBuf;
use std::process::Command;

fn which(tool: &str) -> Option<PathBuf> {
    let out = Command::new("which").arg(tool).output().ok()?;
    out.status.success().then(|| PathBuf::from(String::from_utf8_lossy(&out.stdout).trim()))
}

fn sh(cmd: &str, args: &[&str]) {
    let ok = Command::new(cmd).args(args).env("MTOOLS_SKIP_CHECK", "1").status().unwrap().success();
    assert!(ok, "{cmd} failed");
}

#[test]
fn recovers_deleted_and_formatted_card() {
    let tools = ["mkfs.vfat", "mcopy", "mdel", "mmd", "photorec", "fls", "icat", "python3"];
    if tools.iter().any(|t| which(t).is_none()) {
        eprintln!("skipped: card tools or engines not installed");
        return;
    }
    let tmp = std::env::temp_dir().join(format!("grescue-scan-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).unwrap();
    let samples = tmp.join("samples");
    let root = env!("CARGO_MANIFEST_DIR");
    sh("python3", &[&format!("{root}/../tests/robot/make_samples.py"), samples.to_str().unwrap(), "--count", "4"]);
    let manifest: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(samples.join("manifest.json")).unwrap()).unwrap();
    let wanted: Vec<String> = manifest.as_object().unwrap().values().map(|v| v["sha256"].as_str().unwrap().to_string()).collect();

    let engines = Engines { photorec: which("photorec").unwrap(), fls: which("fls"), icat: which("icat") };

    for lose in ["delete", "format"] {
        let img = tmp.join(format!("{lose}.img"));
        let img_s = img.to_str().unwrap();
        sh("truncate", &["-s", "96M", img_s]);
        sh("mkfs.vfat", &["-F", "32", img_s]);
        // Photos sit in a folder, as on a camera card.
        sh("mmd", &["-i", img_s, "::/DCIM"]);
        let mut args = vec!["-i", img_s];
        let files: Vec<String> = manifest.as_object().unwrap().keys().map(|k| samples.join(k).to_string_lossy().to_string()).collect();
        args.extend(files.iter().map(|s| s.as_str()));
        args.push("::/DCIM/");
        sh("mcopy", &args);
        if lose == "delete" { sh("mdel", &["-i", img_s, "::/DCIM/*"]) } else { sh("mkfs.vfat", &["-F", "32", img_s]) }

        let work = tmp.join(format!("work-{lose}"));
        let mut events = vec![];
        run_scan(&ScanRequest { source: img_s, source_mounts: &[], quick_sources: &[], work_dir: &work, engines: &engines, groups: &[] }, &StopFlag::default(), |e| events.push(e)).unwrap();

        let mut got = std::collections::HashSet::new();
        for e in &events {
            if let ScanEvent::Found { file } = e {
                let bytes = std::fs::read(&file.path).unwrap();
                let h = sha256(&bytes);
                got.insert(h);
                if lose == "delete" && file.source == Source::QuickScan {
                    assert!(!file.name.is_empty());
                }
            }
        }
        let missing: Vec<_> = wanted.iter().filter(|h| !got.contains(*h)).collect();
        assert!(missing.is_empty(), "{lose}: {} of {} files not recovered intact", missing.len(), wanted.len());
        assert!(matches!(events.last(), Some(ScanEvent::Done { stopped: false, .. })));
        if lose == "delete" {
            // Deleted files inside a folder come back with their names.
            let named = events.iter().filter(|e| matches!(e, ScanEvent::Found { file } if file.source == Source::QuickScan && file.name.to_ascii_uppercase().ends_with(".JPG"))).count();
            assert!(named > 0, "quick scan found no named files in DCIM");
        }
    }
    // Asking for photos only brings back photos only.
    let img = tmp.join("format.img");
    let work = tmp.join("work-photos");
    let mut events = vec![];
    let groups = [grescue_core::scan::FileGroup::Photo];
    run_scan(&ScanRequest { source: img.to_str().unwrap(), source_mounts: &[], quick_sources: &[], work_dir: &work, engines: &engines, groups: &groups }, &StopFlag::default(), |e| events.push(e)).unwrap();
    let found: Vec<_> = events.iter().filter_map(|e| if let ScanEvent::Found { file } = e { Some(file) } else { None }).collect();
    assert!(!found.is_empty(), "photos-only scan found nothing");
    assert!(found.iter().all(|f| f.group == grescue_core::scan::FileGroup::Photo), "photos-only scan returned other types");
    let _ = std::fs::remove_dir_all(&tmp);
}

fn sha256(data: &[u8]) -> String {
    let out = Command::new("sha256sum")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()
        .and_then(|mut c| {
            use std::io::Write;
            c.stdin.take().unwrap().write_all(data)?;
            c.wait_with_output()
        })
        .unwrap();
    String::from_utf8_lossy(&out.stdout).split_whitespace().next().unwrap().to_string()
}
