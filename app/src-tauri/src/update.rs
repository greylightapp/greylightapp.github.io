//! Asks the G-Rescue website whether a newer version is out. Runs off the main
//! thread; if the internet is off, it quietly finds nothing.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};

/// Where to learn the newest version: the file published with the installers
/// (there the moment a version is out), then the website as a fallback.
const VERSION_URLS: [&str; 2] = [
    "https://raw.githubusercontent.com/greylightapp/greylightapp.github.io/g-rescue-downloads/version.json",
    "https://g-rescue.web.app/version.json",
];

#[derive(Deserialize)]
struct Published {
    latest: String,
    #[serde(default)]
    notes: String,
    #[serde(default)]
    url: String,
}

#[derive(Serialize)]
pub struct Update {
    pub version: String,
    pub notes: String,
    pub url: String,
}

/// "1.2.10" -> [1, 2, 10]; anything after '-' (beta tags) is ignored.
fn parts(v: &str) -> Vec<u64> {
    v.trim().trim_start_matches('v').split('-').next().unwrap_or("").split('.').map(|p| p.parse().unwrap_or(0)).collect()
}

pub fn is_newer(latest: &str, current: &str) -> bool {
    let (a, b) = (parts(latest), parts(current));
    for i in 0..a.len().max(b.len()) {
        let (x, y) = (*a.get(i).unwrap_or(&0), *b.get(i).unwrap_or(&0));
        if x != y {
            return x > y;
        }
    }
    false
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Option<Update> {
    let current = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let p: Published = VERSION_URLS
            .iter()
            .find_map(|u| ureq::get(u).timeout(std::time::Duration::from_secs(8)).call().ok()?.into_json().ok())?;
        if !is_newer(&p.latest, &current) {
            return None;
        }
        let url = if p.url.starts_with("https://g-rescue.web.app/") { p.url } else { "https://g-rescue.web.app/#download".into() };
        Some(Update { version: p.latest, notes: p.notes, url })
    })
    .await
    .ok()
    .flatten()
}

// ------------------------------------------------------------------ one-click update
/// The only place updates are ever downloaded from: the same official files the
/// website links to. Nothing in a downloaded file can point the app elsewhere.
const DOWNLOADS: &str = "https://raw.githubusercontent.com/greylightapp/greylightapp.github.io/g-rescue-downloads/";

/// The installer for this computer, e.g. G-Rescue_2.3.0_aarch64.dmg.
pub fn installer_name(version: &str) -> Option<String> {
    if version.is_empty() || !version.chars().all(|c| c.is_ascii_digit() || c == '.') {
        return None;
    }
    let tail = if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "aarch64.dmg"
    } else if cfg!(target_os = "macos") {
        "x64.dmg"
    } else if cfg!(all(target_os = "windows", target_arch = "aarch64")) {
        "arm64-setup.exe"
    } else if cfg!(target_os = "windows") {
        "x64-setup.exe"
    } else {
        return None;
    };
    Some(format!("G-Rescue_{version}_{tail}"))
}

/// The SHA-256 published for `name` in SHA256SUMS.txt ("<hex>  <name>" lines).
pub fn expected_hash(sums: &str, name: &str) -> Option<String> {
    sums.lines().find_map(|l| {
        let mut it = l.split_whitespace();
        let (h, n) = (it.next()?, it.next()?.trim_start_matches('*'));
        (n == name && h.len() == 64 && h.chars().all(|c| c.is_ascii_hexdigit())).then(|| h.to_ascii_lowercase())
    })
}

#[derive(Clone, Serialize)]
struct Progress {
    stage: &'static str, // "download" | "install"
    done: u64,
    total: u64,
}

/// Downloads the new version, checks it against its published SHA-256, installs
/// it and reopens G-Rescue. If anything fails, nothing on the computer changes.
#[tauri::command]
pub async fn install_update(app: AppHandle, version: String) -> Result<(), String> {
    let current = app.package_info().version.to_string();
    if !is_newer(&version, &current) {
        return Err("You already have the newest G-Rescue.".into());
    }
    let name = installer_name(&version).ok_or("Updating isn't available on this computer. Please download it from g-rescue.web.app.")?;
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("update");
    let a2 = app.clone();
    let file = tauri::async_runtime::spawn_blocking(move || download_checked(&a2, &dir, &name)).await.map_err(|e| e.to_string())??;
    let _ = app.emit("update-progress", Progress { stage: "install", done: 1, total: 1 });
    let a3 = app.clone();
    tauri::async_runtime::spawn_blocking(move || install(&a3, &file)).await.map_err(|e| e.to_string())??;
    // The new version opens by itself in a moment; this one steps aside.
    std::thread::sleep(std::time::Duration::from_millis(400));
    app.exit(0);
    Ok(())
}

fn download_checked(app: &AppHandle, dir: &Path, name: &str) -> Result<PathBuf, String> {
    let offline = "The update couldn't be downloaded. Check your internet connection and try again.".to_string();
    let sums = ureq::get(&format!("{DOWNLOADS}SHA256SUMS.txt")).timeout(std::time::Duration::from_secs(20)).call().map_err(|_| offline.clone())?.into_string().map_err(|_| offline.clone())?;
    let want = expected_hash(&sums, name).ok_or("This update isn't ready for your computer yet. Please try again later.")?;
    let _ = std::fs::remove_dir_all(dir);
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = dir.join(name);
    let resp = ureq::get(&format!("{DOWNLOADS}{name}")).timeout(std::time::Duration::from_secs(900)).call().map_err(|_| offline.clone())?;
    let total: u64 = resp.header("Content-Length").and_then(|v| v.parse().ok()).unwrap_or(0);
    let mut reader = resp.into_reader();
    let mut out = std::fs::File::create(&path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let (mut done, mut buf, mut last) = (0u64, vec![0u8; 256 * 1024], std::time::Instant::now());
    loop {
        let n = reader.read(&mut buf).map_err(|_| offline.clone())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        done += n as u64;
        if last.elapsed().as_millis() > 150 {
            let _ = app.emit("update-progress", Progress { stage: "download", done, total });
            last = std::time::Instant::now();
        }
    }
    drop(out);
    let got: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if got != want {
        let _ = std::fs::remove_dir_all(dir);
        return Err("The downloaded update didn't match the official file, so it wasn't installed. Please try again.".into());
    }
    Ok(path)
}

/// The command that finishes a Windows update after G-Rescue closes: wait 3 s
/// (ping works without a console window, unlike timeout), run the installer
/// silently over this copy, write down how the installer ended, open the new
/// version. The note lets the reopened G-Rescue tell whether the update worked.
pub fn windows_update_command(installer: &Path, exe: &Path, log: &Path) -> String {
    let (i, e, l) = (installer.display().to_string(), exe.display().to_string(), log.display().to_string());
    if [&i, &e, &l].iter().any(|p| p.contains('!') || p.contains('"')) {
        // Rare paths delayed expansion can't hold: same update, without the note.
        return format!("/D /S /C \"ping -n 4 127.0.0.1 >nul & \"{i}\" /S & start \"\" \"{e}\"\"");
    }
    format!("/D /V:ON /S /C \"ping -n 4 127.0.0.1 >nul & \"{i}\" /S & echo installer-exit !errorlevel!>\"{l}\" & start \"\" \"{e}\"\"")
}

/// Where the last update writes how it ended.
fn result_file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_cache_dir().ok().map(|d| d.join("update-result.txt"))
}

/// What the last update wrote about how it ended, once (then forgotten).
#[tauri::command]
pub fn update_result(app: AppHandle) -> Option<String> {
    let f = result_file(&app)?;
    let text = std::fs::read_to_string(&f).ok()?;
    let _ = std::fs::remove_file(&f);
    Some(text.trim().chars().take(200).collect())
}

#[cfg(target_os = "windows")]
pub fn spawn_windows_update(installer: &Path, exe: &Path, log: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    if let Some(dir) = log.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::remove_file(log);
    std::process::Command::new("cmd")
        .raw_arg(windows_update_command(installer, exe, log))
        .creation_flags(0x0800_0000 | 0x0000_0008) // no window, detached
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("The update couldn't start: {e}"))
}

#[cfg(target_os = "windows")]
fn install(app: &AppHandle, installer: &Path) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let log = result_file(app).ok_or("No folder for the update")?;
    spawn_windows_update(installer, &exe, &log)
}

#[cfg(target_os = "macos")]
fn install(_app: &AppHandle, dmg: &Path) -> Result<(), String> {
    use std::process::Command;
    // This copy of G-Rescue: .../G-Rescue.app/Contents/MacOS/g-rescue
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let bundle = exe.ancestors().find(|p| p.extension().map(|e| e == "app").unwrap_or(false)).ok_or("G-Rescue isn't running from an app bundle.")?.to_path_buf();
    let parent = bundle.parent().ok_or("No folder")?.to_path_buf();
    let mnt = dmg.with_extension("mnt");
    let _ = std::fs::create_dir_all(&mnt);
    let ok = Command::new("/usr/bin/hdiutil").args(["attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint"]).arg(&mnt).arg(dmg).status().map(|s| s.success()).unwrap_or(false);
    if !ok {
        return Err("The update couldn't be opened. Please try again.".into());
    }
    let src = std::fs::read_dir(&mnt).ok().and_then(|d| d.flatten().map(|e| e.path()).find(|p| p.extension().map(|e| e == "app").unwrap_or(false)));
    let result = (|| {
        let src = src.ok_or("The update has no app inside.")?;
        // Copy next to the old app first; swap only once the copy is complete.
        let staged = parent.join(".G-Rescue-update.app");
        let _ = std::fs::remove_dir_all(&staged);
        let copied = Command::new("/usr/bin/ditto").arg(&src).arg(&staged).status().map(|s| s.success()).unwrap_or(false);
        if !copied {
            let _ = std::fs::remove_dir_all(&staged);
            return Err(format!("G-Rescue couldn't write to {}. Please download the update from g-rescue.web.app.", parent.display()));
        }
        let old = parent.join(".G-Rescue-old.app");
        let _ = std::fs::remove_dir_all(&old);
        std::fs::rename(&bundle, &old).map_err(|e| e.to_string())?;
        if let Err(e) = std::fs::rename(&staged, &bundle) {
            let _ = std::fs::rename(&old, &bundle);
            return Err(e.to_string());
        }
        let _ = std::fs::remove_dir_all(&old);
        Ok(())
    })();
    let _ = Command::new("/usr/bin/hdiutil").args(["detach", "-quiet"]).arg(&mnt).status();
    result?;
    // Open the new version once this one has closed.
    Command::new("/bin/sh").arg("-c").arg(format!("sleep 1.5; /usr/bin/open -n \"{}\"", bundle.display())).spawn().map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn install(_app: &AppHandle, _file: &Path) -> Result<(), String> {
    Err("Please download the update from g-rescue.web.app.".into())
}

#[cfg(test)]
mod tests {
    use super::{expected_hash, installer_name, is_newer, windows_update_command};
    use std::path::Path;

    #[test]
    fn windows_update_waits_installs_notes_and_reopens() {
        let c = windows_update_command(Path::new(r"C:\Users\Ana\AppData\Local\g\update\G-Rescue_2.3.6_x64-setup.exe"), Path::new(r"C:\Program Files\G-Rescue\g-rescue.exe"), Path::new(r"C:\Users\Ana\AppData\Local\g\update-result.txt"));
        assert!(c.starts_with("/D /V:ON /S /C \"ping -n 4 127.0.0.1 >nul & "), "{c}");
        assert!(c.contains(r#""C:\Users\Ana\AppData\Local\g\update\G-Rescue_2.3.6_x64-setup.exe" /S & echo installer-exit !errorlevel!>"C:\Users\Ana\AppData\Local\g\update-result.txt""#), "{c}");
        assert!(c.ends_with(r#"start "" "C:\Program Files\G-Rescue\g-rescue.exe"""#), "{c}");
        assert!(!c.contains("timeout"));
        let odd = windows_update_command(Path::new(r"C:\Users\Hi!\a.exe"), Path::new(r"C:\b.exe"), Path::new(r"C:\c.txt"));
        assert!(!odd.contains("/V:ON") && odd.contains("/S &"), "{odd}");
    }

    #[test]
    fn finds_the_published_hash() {
        let sums = "43396a5d000000000000000000000000000000000000000000000000000b1b9b  G-Rescue_2.3.0_aarch64.dmg\nabcdef0000000000000000000000000000000000000000000000000000000001  G-Rescue_2.3.0_x64-setup.exe\n";
        assert_eq!(expected_hash(sums, "G-Rescue_2.3.0_x64-setup.exe").unwrap(), "abcdef0000000000000000000000000000000000000000000000000000000001");
        assert!(expected_hash(sums, "G-Rescue_2.3.0_x64.dmg").is_none());
        assert!(expected_hash("short  G-Rescue_2.3.0_x64.dmg", "G-Rescue_2.3.0_x64.dmg").is_none());
    }

    #[test]
    fn installer_names_only_from_plain_versions() {
        assert!(installer_name("2.3.0").map(|n| n.starts_with("G-Rescue_2.3.0_")).unwrap_or(true));
        assert!(installer_name("../evil").is_none());
        assert!(installer_name("2.3.0/../../x").is_none());
        assert!(installer_name("").is_none());
    }
    #[test]
    fn compares_versions() {
        assert!(is_newer("0.1.1", "0.1.0"));
        assert!(is_newer("1.0.0", "0.9.9"));
        assert!(is_newer("0.10.0", "0.9.0"));
        assert!(!is_newer("0.1.0", "0.1.0"));
        assert!(!is_newer("0.0.9", "0.1.0"));
    }
}
