//! The desktop app shell: opens the window and passes requests to the core.

use grescue_core::{list_drives as core_list_drives, Drive};

/// Lists every card and drive. Runs off the window's thread so the
/// interface never freezes while the system answers.
#[tauri::command]
async fn list_drives() -> Result<Vec<Drive>, String> {
    tauri::async_runtime::spawn_blocking(core_list_drives)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![list_drives])
        .run(tauri::generate_context!())
        .expect("G-Rescue could not start");
}
