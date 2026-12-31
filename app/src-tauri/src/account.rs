//! Google sign-in and the account records the admin website shows.
//!
//! Sign-in happens in the person's own browser, on G-Rescue's page on the
//! Greylight website, with Google's own button. When they finish, the page
//! sends the browser back to a one-time address on this computer
//! (127.0.0.1) where the app is listening, with the sign-in. G-Rescue never
//! sees a Google password.
//!
//! Records go to Greylight's Firebase project (free plan), in the
//! `grescue_users` and `grescue_events` collections: name, email, when and
//! from which country and time zone G-Rescue is used, the system and app
//! version, and how much was recovered. Never file names or photos.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const API_KEY: &str = "AIzaSyDrtrNRroEO47KzjzQY0ne5RzJ9cLonlX0";
const PROJECT: &str = "g-rescue";
const SIGN_IN_PAGE: &str = "https://g-rescue.web.app/signin";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Session {
    pub uid: String,
    pub name: String,
    pub email: String,
    refresh_token: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Account {
    pub name: String,
    pub email: String,
}

fn session_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("session.json"))
}

pub fn load(app: &AppHandle) -> Option<Session> {
    let p = session_path(app).ok()?;
    serde_json::from_slice(&std::fs::read(p).ok()?).ok()
}

fn save(app: &AppHandle, s: &Session) -> Result<(), String> {
    let p = session_path(app)?;
    if let Some(d) = p.parent() {
        std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    std::fs::write(&p, serde_json::to_vec(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

#[tauri::command]
pub fn account(app: AppHandle) -> Option<Account> {
    load(&app).map(|s| Account { name: s.name, email: s.email })
}

fn random_state() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut out = String::new();
    for i in 0..4u64 {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u64(i ^ std::process::id() as u64);
        h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
}

fn query_value(query: &str, key: &str) -> Option<String> {
    query.split('&').find_map(|kv| {
        let (k, v) = kv.split_once('=')?;
        (k == key).then(|| url_decode(v))
    })
}

fn url_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < b.len() => {
                if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                    out.push(v);
                    i += 2;
                }
            }
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

const DONE_PAGE: &str = "<!doctype html><meta charset=utf-8><title>G-Rescue</title><body style=\"font:16px system-ui;background:#0b0b0d;color:#f4f4f6;display:grid;place-items:center;height:100vh;margin:0\"><div style=\"text-align:center\"><h1 style=\"font-weight:600\">You're signed in</h1><p style=\"color:#a9a9af\">You can close this tab and go back to G-Rescue.</p></div>";

/// Opens the browser to sign in and waits (up to 5 minutes) for it to finish.
#[tauri::command]
pub async fn sign_in(app: AppHandle, time_zone: String) -> Result<Account, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let state = random_state();
    let url = format!("{SIGN_IN_PAGE}?port={port}&state={state}");
    {
        use tauri_plugin_opener::OpenerExt;
        app.opener().open_url(url, None::<&str>).map_err(|e| format!("Couldn't open the browser: {e}"))?;
    }
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let until = Instant::now() + Duration::from_secs(300);
        while Instant::now() < until {
            let Ok((mut stream, _)) = listener.accept() else {
                std::thread::sleep(Duration::from_millis(200));
                continue;
            };
            let _ = stream.set_nonblocking(false);
            let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
            let mut buf = [0u8; 16 * 1024];
            let n = stream.read(&mut buf).unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]);
            let path = req.split_whitespace().nth(1).unwrap_or("");
            let query = path.split_once('?').map(|(_, q)| q).unwrap_or("");
            if !path.starts_with("/callback") || query_value(query, "state").as_deref() != Some(state.as_str()) {
                let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
                continue;
            }
            let s = Session {
                uid: query_value(query, "uid").unwrap_or_default(),
                name: query_value(query, "name").unwrap_or_default(),
                email: query_value(query, "email").unwrap_or_default(),
                refresh_token: query_value(query, "refresh").unwrap_or_default(),
            };
            let body = DONE_PAGE.as_bytes();
            let _ = stream.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).as_bytes());
            let _ = stream.write_all(body);
            if s.uid.is_empty() || s.refresh_token.is_empty() {
                return Err("Sign-in didn't finish. Please try again.".to_string());
            }
            save(&app2, &s)?;
            merge_remote_usage(&app2, &s);
            report(&app2, "sign_in", json!({}), &time_zone);
            return Ok(Account { name: s.name, email: s.email });
        }
        Err("Sign-in took too long. Please try again.".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn sign_out(app: AppHandle) -> Result<(), String> {
    let p = session_path(&app)?;
    if p.exists() {
        std::fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Deletes the person's G-Rescue record and their sign-in account.
#[tauri::command]
pub async fn delete_account(app: AppHandle) -> Result<(), String> {
    let s = load(&app).ok_or("Not signed in.")?;
    tauri::async_runtime::spawn_blocking(move || {
        let id = id_token(&s)?;
        let doc = format!("https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents/grescue_users/{}", s.uid);
        let _ = ureq::delete(&doc).set("Authorization", &format!("Bearer {id}")).call();
        ureq::post(&format!("https://identitytoolkit.googleapis.com/v1/accounts:delete?key={API_KEY}"))
            .send_json(json!({ "idToken": id }))
            .map_err(|e| format!("Couldn't delete the account: {e}"))?;
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| e.to_string())??;
    sign_out(app)
}

fn id_token(s: &Session) -> Result<String, String> {
    let r: Value = ureq::post(&format!("https://securetoken.googleapis.com/v1/token?key={API_KEY}"))
        .send_form(&[("grant_type", "refresh_token"), ("refresh_token", &s.refresh_token)])
        .map_err(|e| e.to_string())?
        .into_json()
        .map_err(|e| e.to_string())?;
    r["id_token"].as_str().map(String::from).ok_or_else(|| "no id token".to_string())
}

/// Reinstalling doesn't reset the free 1 TB: the account's figure is kept if it's higher.
fn merge_remote_usage(app: &AppHandle, s: &Session) {
    let Ok(id) = id_token(s) else { return };
    let url = format!("https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents/grescue_users/{}", s.uid);
    let Ok(resp) = ureq::get(&url).set("Authorization", &format!("Bearer {id}")).call() else { return };
    let Ok(doc) = resp.into_json::<Value>() else { return };
    let remote = doc["fields"]["usedBytes"]["integerValue"].as_str().and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
    let Ok(dir) = app.path().app_data_dir() else { return };
    let p = dir.join("usage.json");
    let mut u = grescue_core::usage::Usage::load(&p);
    u.merge_remote(remote);
    let _ = u.save(&p);
}

/// The country this computer is connecting from, as two letters (e.g. "KW").
/// Asked from Cloudflare's free public trace page; no account or key needed.
fn country() -> Option<String> {
    let body = ureq::get("https://www.cloudflare.com/cdn-cgi/trace").timeout(Duration::from_secs(5)).call().ok()?.into_string().ok()?;
    body.lines().find_map(|l| l.strip_prefix("loc=")).map(|s| s.trim().to_string()).filter(|s| s.len() == 2)
}

fn fs_value(v: &Value) -> Value {
    match v {
        Value::String(s) => json!({ "stringValue": s }),
        Value::Bool(b) => json!({ "booleanValue": b }),
        Value::Number(n) if n.is_u64() || n.is_i64() => json!({ "integerValue": n.to_string() }),
        Value::Number(n) => json!({ "doubleValue": n.as_f64() }),
        _ => json!({ "nullValue": null }),
    }
}

/// Sends one usage event and updates the person's record. Runs in the
/// background and never holds up the app; if the internet is off, it's skipped.
pub fn report(app: &AppHandle, event: &str, extra: Value, time_zone: &str) {
    let Some(s) = load(app) else { return };
    let usage = grescue_core::usage::Usage::load(&app.path().app_data_dir().map(|d| d.join("usage.json")).unwrap_or_default());
    let version = app.package_info().version.to_string();
    let os = if cfg!(target_os = "macos") { "macos" } else if cfg!(target_os = "windows") { "windows" } else { "linux" };
    let event = event.to_string();
    let tz = time_zone.to_string();
    std::thread::spawn(move || {
        let Ok(id) = id_token(&s) else { return };
        let auth = format!("Bearer {id}");
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        let country = country().unwrap_or_default();
        let mut user = json!({
            "name": s.name, "email": s.email, "lastOpenedAt": now, "appVersion": version, "appOs": os,
            "country": country, "timeZone": tz, "usedBytes": usage.used_bytes,
        });
        if event == "sign_in" {
            user["lastSignInAt"] = json!(now);
        }
        let fields: serde_json::Map<String, Value> = user.as_object().unwrap().iter().map(|(k, v)| (k.clone(), fs_value(v))).collect();
        let mask: String = fields.keys().map(|k| format!("updateMask.fieldPaths={k}")).collect::<Vec<_>>().join("&");
        let base = format!("https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents");
        let _ = ureq::patch(&format!("{base}/grescue_users/{}?{mask}", s.uid)).set("Authorization", &auth).send_json(json!({ "fields": fields }));
        let mut ev = json!({ "uid": s.uid, "type": event, "at": now, "country": country, "timeZone": tz, "appOs": os, "appVersion": version });
        if let Value::Object(m) = extra {
            for (k, v) in m {
                ev[k] = v;
            }
        }
        let ev_fields: serde_json::Map<String, Value> = ev.as_object().unwrap().iter().map(|(k, v)| (k.clone(), fs_value(v))).collect();
        let _ = ureq::post(&format!("{base}/grescue_events")).set("Authorization", &auth).send_json(json!({ "fields": ev_fields }));
    });
}

/// Called by the window: app opened, scan finished, files recovered.
#[tauri::command]
pub fn track(app: AppHandle, event: String, files: Option<u64>, bytes: Option<u64>, why: Option<String>, time_zone: String) {
    let allowed = ["app_open", "scan_done", "scan_failed", "recovered", "updated", "update_failed"];
    if !allowed.contains(&event.as_str()) {
        return;
    }
    let mut extra = json!({ "files": files.unwrap_or(0), "bytes": bytes.unwrap_or(0) });
    if event == "scan_failed" {
        if let Some(w) = why.map(|w| clean_reason(&w)).filter(|w| !w.is_empty()) {
            extra["why"] = json!(w);
        }
    }
    report(&app, &event, extra, &time_zone);
}

/// Why a scan failed, made safe to send: no folder or file paths, no user
/// names, at most 200 characters. Lets the admin site show real causes.
pub fn clean_reason(why: &str) -> String {
    let mut out: Vec<String> = vec![];
    for w in why.split_whitespace() {
        // Any word with a slash is treated as part of a path (paths can hold spaces, so "Program Files\\x" splits).
        let path_like = w.contains('\\') || (w.contains('/') && !w.starts_with("http"));
        out.push(if path_like { "[path]".to_string() } else { w.to_string() });
    }
    let s = out.join(" ");
    s.chars().take(200).collect()
}

/// One message from Greylight, sent from the admin site's Announcements.
#[derive(Serialize)]
pub struct News {
    pub id: String,
    pub title: String,
    pub body: String,
    pub link: String,
    pub kind: String,
    pub important: bool,
    pub at: u64,
}

fn fs_str(f: &Value, k: &str) -> String {
    f.get(k).and_then(|v| v.get("stringValue")).and_then(|v| v.as_str()).unwrap_or("").to_string()
}
fn fs_num(f: &Value, k: &str) -> u64 {
    let v = f.get(k);
    v.and_then(|v| v.get("integerValue")).and_then(|v| v.as_str()).and_then(|s| s.parse().ok())
        .or_else(|| v.and_then(|v| v.get("doubleValue")).and_then(|v| v.as_f64()).map(|d| d as u64))
        .unwrap_or(0)
}

/// Reads a Firestore list of announcements into News, newest first. Only
/// https links are kept, so a message can't open anything else.
pub fn parse_news(body: &Value) -> Vec<News> {
    let mut out: Vec<News> = body.get("documents").and_then(|d| d.as_array()).map(|docs| {
        docs.iter().filter_map(|d| {
            let f = d.get("fields")?;
            let id = d.get("name")?.as_str()?.rsplit('/').next()?.to_string();
            let title = fs_str(f, "title");
            if title.is_empty() { return None; }
            let link = fs_str(f, "link");
            Some(News {
                id, title, body: fs_str(f, "body"),
                link: if link.starts_with("https://") { link } else { String::new() },
                kind: fs_str(f, "kind"),
                important: f.get("important").and_then(|v| v.get("booleanValue")).and_then(|v| v.as_bool()).unwrap_or(false),
                at: fs_num(f, "at"),
            })
        }).collect()
    }).unwrap_or_default();
    out.sort_by(|a, b| b.at.cmp(&a.at));
    out.truncate(30);
    out
}

/// The latest announcements from Greylight for the in-app inbox.
#[tauri::command]
pub async fn news(app: AppHandle) -> Vec<News> {
    let Some(s) = load(&app) else { return vec![] };
    tauri::async_runtime::spawn_blocking(move || {
        let Ok(id) = id_token(&s) else { return vec![] };
        let url = format!("https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents/grescue_news?pageSize=30&orderBy=at%20desc");
        match ureq::get(&url).set("Authorization", &format!("Bearer {id}")).timeout(Duration::from_secs(10)).call() {
            Ok(r) => r.into_json::<Value>().map(|v| parse_news(&v)).unwrap_or_default(),
            Err(_) => vec![],
        }
    })
    .await
    .unwrap_or_default()
}

pub const FEEDBACK_KINDS: [&str; 4] = ["suggestion", "problem", "question", "other"];
pub const FEEDBACK_MAX: usize = 4000;

/// Checks and tidies a feedback message before it is sent.
pub fn clean_feedback(kind: &str, message: &str, rating: Option<u8>) -> Result<(String, u8), String> {
    if !FEEDBACK_KINDS.contains(&kind) {
        return Err("Choose what your message is about.".into());
    }
    let message = message.trim();
    if message.chars().count() < 3 {
        return Err("Write a few words first.".into());
    }
    let message: String = message.chars().take(FEEDBACK_MAX).collect();
    Ok((message, rating.filter(|r| (1..=5).contains(r)).unwrap_or(0)))
}

/// Sends a suggestion, problem or question to the "User reports" section of
/// the admin website, with the person's name and email so they can be answered.
/// Never file names or files.
#[tauri::command]
pub async fn send_feedback(app: AppHandle, kind: String, message: String, rating: Option<u8>, problem: Option<String>, time_zone: String) -> Result<(), String> {
    let (message, rating) = clean_feedback(&kind, &message, rating)?;
    let problem: String = problem.unwrap_or_default().chars().take(400).collect();
    let s = load(&app).ok_or_else(|| "Sign in to G-Rescue to send feedback.".to_string())?;
    let version = app.package_info().version.to_string();
    let os = if cfg!(target_os = "macos") { "macos" } else if cfg!(target_os = "windows") { "windows" } else { "linux" };
    tauri::async_runtime::spawn_blocking(move || {
        let offline = "It couldn't be sent. Check your internet connection and try again.".to_string();
        let id = id_token(&s).map_err(|_| offline.clone())?;
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        let doc = json!({
            "uid": s.uid, "name": s.name, "email": s.email, "kind": kind, "message": message, "rating": rating,
            "lastProblem": problem, "appVersion": version, "appOs": os, "country": country().unwrap_or_default(),
            "timeZone": time_zone, "at": now, "status": "new",
        });
        let fields: serde_json::Map<String, Value> = doc.as_object().unwrap().iter().map(|(k, v)| (k.clone(), fs_value(v))).collect();
        let url = format!("https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents/grescue_feedback");
        match ureq::post(&url).set("Authorization", &format!("Bearer {id}")).timeout(Duration::from_secs(15)).send_json(json!({ "fields": fields })) {
            Ok(_) => Ok(()),
            Err(ureq::Error::Status(code, _)) => Err(format!("It couldn't be sent (error {code}). Please try again, or send it by email.")),
            Err(_) => Err(offline),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn decodes_query() {
        assert_eq!(query_value("a=1&name=Taha%20K&e=x%40y.com", "name").unwrap(), "Taha K");
        assert_eq!(url_decode("a%2Bb+c"), "a+b c");
    }
    #[test]
    fn reads_announcements() {
        let body = serde_json::json!({"documents": [
            {"name": "projects/g/databases/(default)/documents/grescue_news/a1", "fields": {"title": {"stringValue": "Old"}, "at": {"integerValue": "100"}}},
            {"name": "projects/g/databases/(default)/documents/grescue_news/b2", "fields": {"title": {"stringValue": "New"}, "body": {"stringValue": "Hi"},
              "link": {"stringValue": "javascript:alert(1)"}, "important": {"booleanValue": true}, "at": {"integerValue": "200"}, "kind": {"stringValue": "news"}}},
            {"name": "projects/g/databases/(default)/documents/grescue_news/c3", "fields": {"body": {"stringValue": "no title"}}}
        ]});
        let n = parse_news(&body);
        assert_eq!(n.len(), 2);
        assert_eq!((n[0].id.as_str(), n[0].title.as_str(), n[0].important, n[0].link.as_str()), ("b2", "New", true, ""));
        assert_eq!(n[1].title, "Old");
        assert!(parse_news(&serde_json::json!({})).is_empty());
    }

    #[test]
    fn failure_reasons_carry_no_paths() {
        let r = clean_reason("engine_failed: Cannot create file C:\\Users\\ali\\AppData\\x.jpg and /Users/taha/Pictures/a.jpg on \\\\.\\PhysicalDrive2");
        assert!(!r.contains("ali") && !r.contains("taha") && r.contains("[path]") && r.starts_with("engine_failed: Cannot create file"));
        assert!(clean_reason(&"x ".repeat(300)).chars().count() <= 200);
        assert_eq!(clean_reason("see https://www.cgsecurity.org now"), "see https://www.cgsecurity.org now");
    }

    #[test]
    fn checks_feedback() {
        assert_eq!(clean_feedback("problem", "  Scan stuck at 40%  ", Some(4)).unwrap(), ("Scan stuck at 40%".to_string(), 4));
        assert_eq!(clean_feedback("idea", "hello there", None).unwrap_err(), "Choose what your message is about.");
        assert!(clean_feedback("question", "  ", None).is_err());
        assert_eq!(clean_feedback("other", "nice app", Some(9)).unwrap().1, 0);
        assert_eq!(clean_feedback("suggestion", &"a".repeat(5000), None).unwrap().0.len(), FEEDBACK_MAX);
    }
}
