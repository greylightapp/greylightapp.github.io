//! Asks the G-Rescue website whether a newer version is out. Runs off the main
//! thread; if the internet is off, it quietly finds nothing.
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

const VERSION_URL: &str = "https://g-rescue.web.app/version.json";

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
        let p: Published = ureq::get(VERSION_URL).timeout(std::time::Duration::from_secs(8)).call().ok()?.into_json().ok()?;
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

#[cfg(test)]
mod tests {
    use super::is_newer;
    #[test]
    fn compares_versions() {
        assert!(is_newer("0.1.1", "0.1.0"));
        assert!(is_newer("1.0.0", "0.9.9"));
        assert!(is_newer("0.10.0", "0.9.0"));
        assert!(!is_newer("0.1.0", "0.1.0"));
        assert!(!is_newer("0.0.9", "0.1.0"));
    }
}
