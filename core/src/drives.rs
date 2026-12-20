//! Drive detection: every card, stick and disk the computer can see.
//!
//! Each system has a tool that lists whole disks, including ones whose
//! file system is damaged or formatted (which normal file browsers hide):
//! - Windows: PowerShell `Get-Disk` and `Get-Partition` / `Get-Volume`
//! - macOS:   `diskutil list -plist physical` and `diskutil info -plist`
//! - Linux:   `lsblk -J -b`
//!
//! Their output is parsed into one shared shape, [`Drive`], and each drive is
//! given a friendly kind (SD card, USB drive, ...) for the home screen.

use serde::{Deserialize, Serialize};
use std::process::Command;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DriveKind {
    SdCard,
    UsbDrive,
    ExternalDrive,
    InternalDrive,
    DiskImage,
}

impl DriveKind {
    pub fn label(&self) -> &'static str {
        match self {
            DriveKind::SdCard => "Memory card",
            DriveKind::UsbDrive => "USB drive",
            DriveKind::ExternalDrive => "External drive",
            DriveKind::InternalDrive => "Internal drive",
            DriveKind::DiskImage => "Disk image",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Volume {
    pub label: Option<String>,
    pub file_system: Option<String>,
    pub mount_point: Option<String>,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Drive {
    /// Path the recovery engines read from, e.g. `\\.\PhysicalDrive2`, `/dev/disk4`, `/dev/sdb`.
    pub device_path: String,
    /// Friendly name shown to the user, e.g. "SanDisk Extreme PRO".
    pub name: String,
    pub size_bytes: u64,
    pub kind: DriveKind,
    /// Connection type as the system reports it (USB, SD, SATA, NVMe, ...).
    pub bus: Option<String>,
    pub removable: bool,
    /// The drive the computer runs from. Scanning it is allowed, but saving
    /// recovered files to it is not, and the app warns about low chances.
    pub is_system: bool,
    pub volumes: Vec<Volume>,
}

#[derive(Debug, thiserror::Error)]
pub enum DriveError {
    #[error("could not run {0}: {1}")]
    Spawn(&'static str, std::io::Error),
    #[error("{0} failed: {1}")]
    Failed(&'static str, String),
    #[error("could not read the drive list: {0}")]
    Parse(String),
}

/// Lists every whole drive the computer can see.
pub fn list_drives() -> Result<Vec<Drive>, DriveError> {
    #[cfg(target_os = "linux")]
    return linux::list();
    #[cfg(target_os = "macos")]
    return macos::list();
    #[cfg(target_os = "windows")]
    return windows::list();
    #[allow(unreachable_code)]
    Ok(vec![])
}

fn run(tool: &'static str, cmd: &mut Command) -> Result<String, DriveError> {
    let out = cmd.output().map_err(|e| DriveError::Spawn(tool, e))?;
    if !out.status.success() {
        return Err(DriveError::Failed(tool, String::from_utf8_lossy(&out.stderr).trim().to_string()));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Picks a friendly kind from what the system says about the drive.
pub fn classify(name: &str, bus: Option<&str>, removable: bool, is_system: bool) -> DriveKind {
    let n = name.to_ascii_lowercase();
    let b = bus.unwrap_or("").to_ascii_lowercase();
    // Whole words only, so "SSD" never reads as "SD".
    let words: String = n.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { ' ' }).collect();
    let padded = format!(" {} ", words.split_whitespace().collect::<Vec<_>>().join(" "));
    let card_words = ["sd", "sdxc", "sdhc", "microsd", "card reader", "cardreader", "mmc", "compactflash", "cfexpress", "cf", "xqd", "memory card"];
    if b == "sd" || b == "mmc" || card_words.iter().any(|w| padded.contains(&format!(" {w} "))) {
        return DriveKind::SdCard;
    }
    if b.contains("file backed") || b == "virtual" || n.contains("disk image") {
        return DriveKind::DiskImage;
    }
    if is_system {
        return DriveKind::InternalDrive;
    }
    if b == "usb" || b == "thunderbolt" || b == "1394" {
        let stick_words = ["flash", "stick", "cruzer", "datatraveler", "ultra fit", "jumpdrive"];
        if stick_words.iter().any(|w| n.contains(w)) {
            return DriveKind::UsbDrive;
        }
        return DriveKind::ExternalDrive;
    }
    if removable {
        return DriveKind::UsbDrive;
    }
    DriveKind::InternalDrive
}

// ---------------- Linux ----------------
#[cfg(any(target_os = "linux", test))]
pub mod linux {
    use super::*;
    use serde_json::Value;

    pub fn list() -> Result<Vec<Drive>, DriveError> {
        let out = run(
            "lsblk",
            Command::new("lsblk").args([
                "-J", "-b", "-o",
                "NAME,PATH,SIZE,MODEL,VENDOR,TRAN,RM,TYPE,HOTPLUG,FSTYPE,LABEL,MOUNTPOINTS",
            ]),
        )?;
        parse(&out)
    }

    fn s(v: &Value, k: &str) -> Option<String> {
        v.get(k).and_then(|x| x.as_str()).map(|x| x.trim().to_string()).filter(|x| !x.is_empty())
    }
    fn b(v: &Value, k: &str) -> bool {
        match v.get(k) {
            Some(Value::Bool(x)) => *x,
            Some(Value::String(x)) => x == "1" || x == "true",
            Some(Value::Number(n)) => n.as_u64() == Some(1),
            _ => false,
        }
    }
    fn n(v: &Value, k: &str) -> u64 {
        match v.get(k) {
            Some(Value::Number(n)) => n.as_u64().unwrap_or(0),
            Some(Value::String(x)) => x.parse().unwrap_or(0),
            _ => 0,
        }
    }
    fn mounts(v: &Value) -> Vec<String> {
        v.get("mountpoints")
            .and_then(|m| m.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
            .unwrap_or_default()
    }

    pub fn parse(json: &str) -> Result<Vec<Drive>, DriveError> {
        let v: Value = serde_json::from_str(json).map_err(|e| DriveError::Parse(e.to_string()))?;
        let mut drives = vec![];
        for d in v["blockdevices"].as_array().cloned().unwrap_or_default() {
            let typ = s(&d, "type").unwrap_or_default();
            let name = s(&d, "name").unwrap_or_default();
            let size = n(&d, "size");
            if typ != "disk" || size == 0 || name.starts_with("zram") || name.starts_with("ram") {
                continue;
            }
            let children = d.get("children").and_then(|c| c.as_array()).cloned().unwrap_or_default();
            let mut volumes: Vec<Volume> = children
                .iter()
                .map(|c| Volume {
                    label: s(c, "label"),
                    file_system: s(c, "fstype"),
                    mount_point: mounts(c).into_iter().next(),
                    size_bytes: n(c, "size"),
                })
                .collect();
            if volumes.is_empty() && s(&d, "fstype").is_some() {
                volumes.push(Volume { label: s(&d, "label"), file_system: s(&d, "fstype"), mount_point: mounts(&d).into_iter().next(), size_bytes: size });
            }
            let is_system = volumes.iter().any(|v| matches!(v.mount_point.as_deref(), Some("/") | Some("/boot") | Some("/boot/efi")));
            let bus = s(&d, "tran").map(|t| t.to_ascii_uppercase());
            let removable = b(&d, "rm") || b(&d, "hotplug");
            let model = [s(&d, "vendor"), s(&d, "model")].into_iter().flatten().filter(|x| !x.starts_with("0x")).collect::<Vec<_>>().join(" ");
            let display = if model.is_empty() { name.clone() } else { model };
            let kind = if name.starts_with("mmcblk") { DriveKind::SdCard } else if name.starts_with("loop") { DriveKind::DiskImage } else { classify(&display, bus.as_deref(), removable, is_system) };
            drives.push(Drive {
                device_path: s(&d, "path").unwrap_or(format!("/dev/{name}")),
                name: display,
                size_bytes: size,
                kind,
                bus,
                removable,
                is_system,
                volumes,
            });
        }
        Ok(drives)
    }
}

// ---------------- macOS ----------------
#[cfg(target_os = "macos")]
pub mod macos {
    use super::*;

    pub fn list() -> Result<Vec<Drive>, DriveError> {
        let out = run("diskutil", Command::new("diskutil").args(["list", "-plist", "physical"]))?;
        let whole = plist_strings_after(&out, "WholeDisks");
        let mut drives = vec![];
        for disk in whole {
            let info = run("diskutil", Command::new("diskutil").args(["info", "-plist", &disk]))?;
            let name = plist_value(&info, "MediaName").unwrap_or_else(|| disk.clone());
            let size = plist_value(&info, "TotalSize").or_else(|| plist_value(&info, "Size")).and_then(|x| x.parse().ok()).unwrap_or(0);
            let bus = plist_value(&info, "BusProtocol");
            let removable = plist_bool(&info, "RemovableMedia") || plist_bool(&info, "Ejectable") || !plist_bool(&info, "Internal");
            let is_system = system_disk().as_deref() == Some(disk.as_str());
            let sd = plist_value(&info, "DeviceTreePath").map(|p| p.contains("SDXC")).unwrap_or(false);
            let kind = if sd { DriveKind::SdCard } else { classify(&name, bus.as_deref(), removable, is_system) };
            drives.push(Drive {
                device_path: format!("/dev/r{disk}"),
                name,
                size_bytes: size,
                kind,
                bus,
                removable,
                is_system,
                volumes: vec![],
            });
        }
        Ok(drives)
    }

    fn system_disk() -> Option<String> {
        let info = run("diskutil", Command::new("diskutil").args(["info", "-plist", "/"])).ok()?;
        plist_value(&info, "ParentWholeDisk")
    }

    /// Minimal readers for the simple plists diskutil prints.
    pub fn plist_value(xml: &str, key: &str) -> Option<String> {
        let k = format!("<key>{key}</key>");
        let rest = &xml[xml.find(&k)? + k.len()..];
        let start = rest.find('>')? + 1;
        let end = rest[start..].find('<')? + start;
        let tag = rest[..start].trim();
        if tag.starts_with("<true") || tag.starts_with("<false") {
            return None;
        }
        Some(rest[start..end].trim().to_string())
    }
    pub fn plist_bool(xml: &str, key: &str) -> bool {
        let k = format!("<key>{key}</key>");
        xml.find(&k).map(|i| xml[i + k.len()..].trim_start().starts_with("<true")).unwrap_or(false)
    }
    pub fn plist_strings_after(xml: &str, key: &str) -> Vec<String> {
        let k = format!("<key>{key}</key>");
        let Some(i) = xml.find(&k) else { return vec![] };
        let rest = &xml[i + k.len()..];
        let Some(end) = rest.find("</array>") else { return vec![] };
        rest[..end]
            .split("<string>")
            .skip(1)
            .filter_map(|p| p.split("</string>").next().map(|x| x.trim().to_string()))
            .collect()
    }
}

// ---------------- Windows ----------------
#[cfg(any(target_os = "windows", test))]
pub mod windows {
    use super::*;
    use serde_json::Value;

    const SCRIPT: &str = r#"$ErrorActionPreference='Stop';
$d = Get-Disk | ForEach-Object {
  $disk = $_
  $vols = @(Get-Partition -DiskNumber $disk.Number -ErrorAction SilentlyContinue | ForEach-Object {
    $v = $_ | Get-Volume -ErrorAction SilentlyContinue
    [pscustomobject]@{ Label=$v.FileSystemLabel; FileSystem=$v.FileSystem; Letter=$_.DriveLetter; Size=$_.Size }
  })
  [pscustomobject]@{ Number=$disk.Number; FriendlyName=$disk.FriendlyName; Size=$disk.Size; BusType="$($disk.BusType)"; IsBoot=$disk.IsBoot; IsSystem=$disk.IsSystem; Volumes=$vols }
}
ConvertTo-Json -InputObject @($d) -Depth 4 -Compress"#;

    #[cfg(target_os = "windows")]
    pub fn list() -> Result<Vec<Drive>, DriveError> {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let out = run(
            "PowerShell",
            Command::new("powershell").creation_flags(CREATE_NO_WINDOW).args(["-NoProfile", "-NonInteractive", "-Command", SCRIPT]),
        )?;
        parse(&out)
    }

    pub fn parse(json: &str) -> Result<Vec<Drive>, DriveError> {
        let v: Value = serde_json::from_str(json.trim()).map_err(|e| DriveError::Parse(e.to_string()))?;
        let arr = match v {
            Value::Array(a) => a,
            other => vec![other],
        };
        let mut drives = vec![];
        for d in arr {
            let number = d["Number"].as_u64().unwrap_or(0);
            let name = d["FriendlyName"].as_str().unwrap_or("Disk").trim().to_string();
            let size = d["Size"].as_u64().unwrap_or(0);
            let bus = d["BusType"].as_str().map(String::from).filter(|x| !x.is_empty());
            let is_system = d["IsBoot"].as_bool().unwrap_or(false) || d["IsSystem"].as_bool().unwrap_or(false);
            let vols = d["Volumes"].as_array().cloned().unwrap_or_default();
            let volumes = vols
                .iter()
                .map(|p| Volume {
                    label: p["Label"].as_str().map(String::from).filter(|x| !x.is_empty()),
                    file_system: p["FileSystem"].as_str().map(String::from).filter(|x| !x.is_empty()),
                    mount_point: p["Letter"].as_str().filter(|x| !x.trim().is_empty() && *x != "\u{0}").map(|l| format!("{l}:\\")),
                    size_bytes: p["Size"].as_u64().unwrap_or(0),
                })
                .collect();
            let removable = matches!(bus.as_deref(), Some("USB") | Some("SD") | Some("MMC"));
            let kind = classify(&name, bus.as_deref(), removable, is_system);
            drives.push(Drive { device_path: format!(r"\\.\PhysicalDrive{number}"), name, size_bytes: size, kind, bus, removable, is_system, volumes });
        }
        Ok(drives)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_common_devices() {
        assert_eq!(classify("SanDisk Extreme PRO SD", Some("USB"), true, false), DriveKind::SdCard);
        assert_eq!(classify("Apple SDXC Reader", Some("USB"), true, false), DriveKind::SdCard);
        assert_eq!(classify("Generic", Some("SD"), true, false), DriveKind::SdCard);
        assert_eq!(classify("SanDisk Cruzer Blade", Some("USB"), true, false), DriveKind::UsbDrive);
        assert_eq!(classify("Samsung T7", Some("USB"), true, false), DriveKind::ExternalDrive);
        assert_eq!(classify("APPLE SSD AP1024Z", Some("Apple Fabric"), false, true), DriveKind::InternalDrive);
    }

    #[test]
    fn parses_lsblk() {
        let json = r#"{"blockdevices":[
          {"name":"sda","path":"/dev/sda","size":512110190592,"model":"Samsung SSD 860","vendor":"ATA","tran":"sata","rm":false,"type":"disk","hotplug":false,"fstype":null,"label":null,"mountpoints":[null],
           "children":[{"name":"sda1","path":"/dev/sda1","size":512110190592,"model":null,"vendor":null,"tran":null,"rm":false,"type":"part","hotplug":false,"fstype":"ext4","label":null,"mountpoints":["/"]}]},
          {"name":"sdb","path":"/dev/sdb","size":128043712512,"model":"SD/MMC Reader","vendor":"Generic","tran":"usb","rm":true,"type":"disk","hotplug":true,"fstype":null,"label":null,"mountpoints":[null],
           "children":[{"name":"sdb1","path":"/dev/sdb1","size":128043712512,"model":null,"vendor":null,"tran":null,"rm":true,"type":"part","hotplug":true,"fstype":"exfat","label":"EOS_DIGITAL","mountpoints":["/media/u/EOS_DIGITAL"]}]},
          {"name":"zram0","path":"/dev/zram0","size":0,"model":null,"vendor":null,"tran":null,"rm":false,"type":"disk","hotplug":false,"fstype":null,"label":null,"mountpoints":[null]}
        ]}"#;
        let d = linux::parse(json).unwrap();
        assert_eq!(d.len(), 2);
        assert_eq!(d[0].kind, DriveKind::InternalDrive);
        assert!(d[0].is_system);
        assert_eq!(d[1].kind, DriveKind::SdCard);
        assert_eq!(d[1].volumes[0].label.as_deref(), Some("EOS_DIGITAL"));
    }

    #[test]
    fn parses_windows_powershell() {
        let json = r#"[{"Number":0,"FriendlyName":"NVMe Samsung SSD 980","Size":1000204886016,"BusType":"NVMe","IsBoot":true,"IsSystem":true,"Volumes":[{"Label":"Windows","FileSystem":"NTFS","Letter":"C","Size":999000000000}]},
                       {"Number":2,"FriendlyName":"Generic STORAGE DEVICE","Size":63864569856,"BusType":"SD","IsBoot":false,"IsSystem":false,"Volumes":[{"Label":"NIKON Z 6","FileSystem":"exFAT","Letter":"E","Size":63863521280}]}]"#;
        let d = windows::parse(json).unwrap();
        assert_eq!(d[0].kind, DriveKind::InternalDrive);
        assert_eq!(d[1].kind, DriveKind::SdCard);
        assert_eq!(d[1].device_path, r"\\.\PhysicalDrive2");
        assert_eq!(d[1].volumes[0].mount_point.as_deref(), Some("E:\\"));
    }
}
