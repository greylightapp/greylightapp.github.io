// Hide the extra console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // A copy of the app started as the scan runner does its work and exits.
    if let Some(code) = g_rescue_lib::runner_mode() {
        std::process::exit(code);
    }
    if let Some(code) = g_rescue_lib::update_selftest() {
        std::process::exit(code);
    }
    g_rescue_lib::run()
}
