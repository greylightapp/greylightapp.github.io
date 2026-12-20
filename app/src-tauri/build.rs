fn main() {
    // Windows: ask for administrator rights when G-Rescue opens (see the manifest).
    let attrs = tauri_build::Attributes::new()
        .windows_attributes(tauri_build::WindowsAttributes::new().app_manifest(include_str!("windows-app-manifest.xml")));
    tauri_build::try_build(attrs).expect("failed to run tauri-build");
}
