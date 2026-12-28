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
    /// Device the quick scan reads this volume from, e.g. `/dev/rdisk4s1`, `/dev/sdb1`.
    /// None when it can only be reached through the whole disk plus `offset_bytes`.
    #[serde(default)]
    pub device_path: Option<String>,
    /// Where the volume starts on the whole disk (Windows).
    #[serde(default)]
    pub offset_bytes: Option<u64>,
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
pub fn classify(name: &str, bus: Option<&str>, removable: bool, is_system: bool, size_bytes: u64) -> DriveKind {
    let n = name.to_ascii_lowercase();
    let b = bus.unwrap_or("").to_ascii_lowercase();
    // Whole words only, so "SSD" never reads as "SD".
    let words: String = n.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { ' ' }).collect();
    let padded = format!(" {} ", words.split_whitespace().collect::<Vec<_>>().join(" "));
    let card_words = [
        "sd", "sdxc", "sdhc", "microsd", "card reader", "cardreader", "reader", "mmc", "compactflash", "cfexpress", "cfast", "cf",
        "xqd", "memory card", "mrw",
    ];
    // Sony (MRW-G1, MRW-G2, MRW-S1...), ProGrade, Lexar and Angelbird card readers.
    let reader_names = ["mrw-", "prograde", "lexar professional", "angelbird", "workflow reader"];
    if b == "sd" || b == "mmc" || card_words.iter().any(|w| padded.contains(&format!(" {w} "))) || reader_names.iter().any(|r| n.starts_with(r) || n.contains(r)) {
        return DriveKind::SdCard;
    }
    if b.contains("file backed") || b == "virtual" || n.contains("disk image") {
        return DriveKind::DiskImage;
    }
    if is_system {
        return DriveKind::InternalDrive;
    }
    let stick_words = ["flash", "stick", "cruzer", "datatraveler", "ultra fit", "jumpdrive"];
    if stick_words.iter().any(|w| n.contains(w)) {
        return DriveKind::UsbDrive;
    }
    if b == "thunderbolt" || b == "1394" {
        return DriveKind::ExternalDrive;
    }
    if b == "usb" || removable {
        // A big disk is an external drive, whatever its enclosure reports;
        // a small one without a known name is most likely a USB stick.
        const BIG: u64 = 300_000_000_000;
        return if size_bytes >= BIG || (size_bytes == 0 && b == "usb") { DriveKind::ExternalDrive } else { DriveKind::UsbDrive };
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
                    device_path: s(c, "path"),
                    offset_bytes: None,
                })
                .collect();
            if volumes.is_empty() && s(&d, "fstype").is_some() {
                volumes.push(Volume { label: s(&d, "label"), file_system: s(&d, "fstype"), mount_point: mounts(&d).into_iter().next(), size_bytes: size, device_path: s(&d, "path"), offset_bytes: Some(0) });
            }
            let is_system = volumes.iter().any(|v| matches!(v.mount_point.as_deref(), Some("/") | Some("/boot") | Some("/boot/efi")));
            let bus = s(&d, "tran").map(|t| t.to_ascii_uppercase());
            let removable = b(&d, "rm") || b(&d, "hotplug");
            let model = [s(&d, "vendor"), s(&d, "model")].into_iter().flatten().filter(|x| !x.starts_with("0x")).collect::<Vec<_>>().join(" ");
            let display = if model.is_empty() { name.clone() } else { model };
            let kind = if name.starts_with("mmcblk") { DriveKind::SdCard } else if name.starts_with("loop") { DriveKind::DiskImage } else { classify(&display, bus.as_deref(), removable, is_system, size) };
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
#[cfg(any(target_os = "macos", test))]
pub mod macos {
    use super::*;
    use plist::{Dictionary, Value};

    #[cfg(target_os = "macos")]
    pub fn list() -> Result<Vec<Drive>, DriveError> {
        use std::collections::HashMap;
        use std::sync::{Mutex, OnceLock};
        // diskutil is slow, and the list refreshes every few seconds:
        // a disk whose layout hasn't changed is not asked about again.
        static CACHE: OnceLock<Mutex<HashMap<String, Drive>>> = OnceLock::new();
        let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));

        let out = run_bytes("diskutil", Command::new("diskutil").args(["list", "-plist", "physical"]))?;
        let disks = parse_list(&out)?;
        let system = system_disk();
        let mut drives = vec![];
        let mut keep = HashMap::new();
        for disk in disks {
            let key = disk.key();
            let cached = cache.lock().unwrap().get(&key).cloned();
            let drive = match cached {
                Some(d) => d,
                None => {
                    let info = run_bytes("diskutil", Command::new("diskutil").args(["info", "-plist", &disk.id]))?;
                    let info = dict(&info).unwrap_or_default();
                    let mut volumes = vec![];
                    for p in &disk.parts {
                        let pinfo = if needs_info(&p.content) {
                            run_bytes("diskutil", Command::new("diskutil").args(["info", "-plist", &p.id])).ok().and_then(|b| dict(&b)).unwrap_or_default()
                        } else {
                            Dictionary::new()
                        };
                        if let Some(v) = volume(p, &pinfo) {
                            volumes.push(v);
                        }
                    }
                    drive_from(&disk, &info, volumes, system.as_deref() == Some(disk.id.as_str()))
                }
            };
            keep.insert(key, drive.clone());
            drives.push(drive);
        }
        *cache.lock().unwrap() = keep;
        Ok(drives)
    }

    #[cfg(target_os = "macos")]
    fn run_bytes(tool: &'static str, cmd: &mut Command) -> Result<Vec<u8>, DriveError> {
        let out = cmd.output().map_err(|e| DriveError::Spawn(tool, e))?;
        if !out.status.success() {
            return Err(DriveError::Failed(tool, String::from_utf8_lossy(&out.stderr).trim().to_string()));
        }
        Ok(out.stdout)
    }

    #[cfg(target_os = "macos")]
    fn system_disk() -> Option<String> {
        let out = Command::new("diskutil").args(["info", "-plist", "/"]).output().ok()?;
        let d = dict(&out.stdout)?;
        // On Apple silicon "/" sits on a synthesized APFS disk; the physical disk is its store.
        let parent = text(&d, "ParentWholeDisk")?;
        let out = Command::new("diskutil").args(["apfs", "list", "-plist"]).output().ok();
        if let Some(store) = out.and_then(|o| dict(&o.stdout)).and_then(|a| physical_store_of(&a, &parent)) {
            return Some(store);
        }
        Some(parent)
    }

    /// The physical disk behind an APFS container disk, e.g. disk3 -> disk0.
    pub fn physical_store_of(apfs: &Dictionary, container_disk: &str) -> Option<String> {
        for c in apfs.get("Containers")?.as_array()? {
            let c = c.as_dictionary()?;
            if text(c, "ContainerReference").as_deref() != Some(container_disk) {
                continue;
            }
            let store = c.get("PhysicalStores")?.as_array()?.first()?.as_dictionary()?;
            let id = text(store, "DeviceIdentifier")?; // e.g. disk0s2
            let whole: String = id.trim_start_matches("disk").split('s').next()?.to_string();
            return Some(format!("disk{whole}"));
        }
        None
    }

    #[derive(Debug, Clone)]
    pub struct Part {
        pub id: String,
        pub content: String,
        pub name: Option<String>,
        pub mount: Option<String>,
        pub size: u64,
    }

    #[derive(Debug, Clone)]
    pub struct Disk {
        pub id: String,
        pub size: u64,
        pub parts: Vec<Part>,
    }

    impl Disk {
        fn key(&self) -> String {
            let parts: Vec<String> = self.parts.iter().map(|p| format!("{}|{}|{:?}|{:?}|{}", p.id, p.content, p.name, p.mount, p.size)).collect();
            format!("{}|{}|{}", self.id, self.size, parts.join(","))
        }
    }

    pub fn dict(bytes: &[u8]) -> Option<Dictionary> {
        Value::from_reader_xml(bytes).ok()?.into_dictionary()
    }
    pub fn text(d: &Dictionary, k: &str) -> Option<String> {
        d.get(k).and_then(|v| v.as_string()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
    }
    pub fn num(d: &Dictionary, k: &str) -> u64 {
        d.get(k).and_then(|v| v.as_unsigned_integer()).unwrap_or(0)
    }
    pub fn flag(d: &Dictionary, k: &str) -> bool {
        d.get(k).and_then(|v| v.as_boolean()).unwrap_or(false)
    }

    /// Reads `diskutil list -plist physical`: every whole disk and its partitions.
    /// A card formatted without a partition table has its volume on the whole disk.
    pub fn parse_list(xml: &[u8]) -> Result<Vec<Disk>, DriveError> {
        let root = dict(xml).ok_or_else(|| DriveError::Parse("diskutil list".into()))?;
        let mut disks = vec![];
        for d in root.get("AllDisksAndPartitions").and_then(|v| v.as_array()).cloned().unwrap_or_default() {
            let Some(d) = d.as_dictionary() else { continue };
            let Some(id) = text(d, "DeviceIdentifier") else { continue };
            let mut parts: Vec<Part> = d
                .get("Partitions")
                .and_then(|v| v.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|p| p.as_dictionary())
                        .filter_map(|p| {
                            Some(Part {
                                id: text(p, "DeviceIdentifier")?,
                                content: text(p, "Content").unwrap_or_default(),
                                name: text(p, "VolumeName"),
                                mount: text(p, "MountPoint"),
                                size: num(p, "Size"),
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            if parts.is_empty() && (text(d, "VolumeName").is_some() || text(d, "MountPoint").is_some()) {
                parts.push(Part { id: id.clone(), content: text(d, "Content").unwrap_or_default(), name: text(d, "VolumeName"), mount: text(d, "MountPoint"), size: num(d, "Size") });
            }
            disks.push(Disk { id, size: num(d, "Size"), parts });
        }
        Ok(disks)
    }

    const HIDDEN: [&str; 5] = ["EFI", "Apple_APFS_ISC", "Apple_APFS_Recovery", "Apple_Boot", "Apple_Free"];

    fn needs_info(content: &str) -> bool {
        !HIDDEN.contains(&content) && content != "Apple_APFS"
    }

    /// Plain names for the file systems photographers meet.
    pub fn fs_name(fs_type: Option<&str>, content: &str) -> Option<String> {
        let t = fs_type.unwrap_or("").to_ascii_lowercase();
        let name = match t.as_str() {
            "exfat" => "exFAT",
            "msdos" => "FAT32",
            "ntfs" => "NTFS",
            "hfs" => "Mac OS Extended",
            "apfs" => "APFS",
            "udf" => "UDF",
            _ => match content {
                "Apple_APFS" => "APFS",
                "Apple_HFS" => "Mac OS Extended",
                "DOS_FAT_32" | "Windows_FAT_32" => "FAT32",
                _ => return None,
            },
        };
        Some(name.to_string())
    }

    /// One volume from a partition and what `diskutil info` says about it.
    pub fn volume(p: &Part, info: &Dictionary) -> Option<Volume> {
        if HIDDEN.contains(&p.content.as_str()) {
            return None;
        }
        Some(Volume {
            label: p.name.clone().or_else(|| text(info, "VolumeName")),
            file_system: fs_name(text(info, "FilesystemType").as_deref(), &p.content),
            mount_point: p.mount.clone().or_else(|| text(info, "MountPoint")),
            size_bytes: p.size,
            // The buffered device: the quick scan reads in tiny pieces, which the
            // raw /dev/rdisk device serves very slowly. The deep scan uses rdisk.
            device_path: Some(format!("/dev/{}", p.id)),
            offset_bytes: Some(0),
        })
    }

    pub fn drive_from(disk: &Disk, info: &Dictionary, volumes: Vec<Volume>, is_system: bool) -> Drive {
        let name = text(info, "MediaName").or_else(|| text(info, "IORegistryEntryName")).unwrap_or_else(|| disk.id.clone());
        let size = match num(info, "TotalSize") {
            0 => match num(info, "Size") {
                0 => disk.size,
                s => s,
            },
            s => s,
        };
        let bus = text(info, "BusProtocol");
        let removable = flag(info, "RemovableMedia") || flag(info, "Ejectable") || flag(info, "RemovableMediaOrExternalDevice") || !flag(info, "Internal");
        let sd = text(info, "DeviceTreePath").map(|p| p.contains("SDXC")).unwrap_or(false);
        let kind = if sd { DriveKind::SdCard } else { classify(&name, bus.as_deref(), removable, is_system, size) };
        Drive { device_path: format!("/dev/r{}", disk.id), name, size_bytes: size, kind, bus, removable, is_system, volumes }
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
    [pscustomobject]@{ Label=$v.FileSystemLabel; FileSystem=$v.FileSystem; Letter=$_.DriveLetter; Size=$_.Size; Offset=$_.Offset }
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
            // An empty card reader slot shows up as a 0-byte disk ("No Media"): nothing to scan.
            if size == 0 {
                continue;
            }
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
                    device_path: None,
                    offset_bytes: p["Offset"].as_u64(),
                })
                .collect();
            let removable = matches!(bus.as_deref(), Some("USB") | Some("SD") | Some("MMC"));
            let kind = classify(&name, bus.as_deref(), removable, is_system, size);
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
        const GB: u64 = 1_000_000_000;
        assert_eq!(classify("SanDisk Extreme PRO SD", Some("USB"), true, false, 128 * GB), DriveKind::SdCard);
        assert_eq!(classify("Apple SDXC Reader", Some("USB"), true, false, 64 * GB), DriveKind::SdCard);
        assert_eq!(classify("Generic", Some("SD"), true, false, 64 * GB), DriveKind::SdCard);
        assert_eq!(classify("SanDisk Cruzer Blade", Some("USB"), true, false, 32 * GB), DriveKind::UsbDrive);
        assert_eq!(classify("Samsung T7", Some("USB"), true, false, 1000 * GB), DriveKind::ExternalDrive);
        assert_eq!(classify("APPLE SSD AP1024Z", Some("Apple Fabric"), false, true, 1000 * GB), DriveKind::InternalDrive);
        // Sony's CFexpress / SD reader reports only its own name.
        assert_eq!(classify("MRW-G2", Some("USB"), true, false, 480 * GB), DriveKind::SdCard);
        assert_eq!(classify("ProGrade Digital CFexpress", Some("USB"), true, false, 512 * GB), DriveKind::SdCard);
        // A big hard disk in a dock is an external drive, not a USB stick.
        assert_eq!(classify("HGST HUS728T8TALE6L4", Some("SATA"), true, false, 8000 * GB), DriveKind::ExternalDrive);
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
                       {"Number":1,"FriendlyName":"Generic- Compact Flash","Size":0,"BusType":"USB","IsBoot":false,"IsSystem":false,"Volumes":[]},
                       {"Number":2,"FriendlyName":"Generic STORAGE DEVICE","Size":63864569856,"BusType":"SD","IsBoot":false,"IsSystem":false,"Volumes":[{"Label":"NIKON Z 6","FileSystem":"exFAT","Letter":"E","Size":63863521280}]}]"#;
        let d = windows::parse(json).unwrap();
        // The empty Compact Flash slot is left out.
        assert_eq!(d.len(), 2);
        assert_eq!(d[0].kind, DriveKind::InternalDrive);
        assert_eq!(d[1].kind, DriveKind::SdCard);
        assert_eq!(d[1].device_path, r"\\.\PhysicalDrive2");
        assert_eq!(d[1].volumes[0].mount_point.as_deref(), Some("E:\\"));
    }

    const MAC_LIST: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>AllDisksAndPartitions</key><array>
 <dict><key>Content</key><string>GUID_partition_scheme</string><key>DeviceIdentifier</key><string>disk0</string><key>OSInternal</key><false/>
  <key>Partitions</key><array>
   <dict><key>Content</key><string>Apple_APFS_ISC</string><key>DeviceIdentifier</key><string>disk0s1</string><key>Size</key><integer>524288000</integer></dict>
   <dict><key>Content</key><string>Apple_APFS</string><key>DeviceIdentifier</key><string>disk0s2</string><key>Size</key><integer>494384795648</integer></dict>
   <dict><key>Content</key><string>Apple_APFS_Recovery</string><key>DeviceIdentifier</key><string>disk0s3</string><key>Size</key><integer>5369698304</integer></dict>
  </array><key>Size</key><integer>500277790720</integer></dict>
 <dict><key>Content</key><string>FDisk_partition_scheme</string><key>DeviceIdentifier</key><string>disk4</string><key>OSInternal</key><false/>
  <key>Partitions</key><array>
   <dict><key>Content</key><string>Windows_NTFS</string><key>DeviceIdentifier</key><string>disk4s1</string><key>MountPoint</key><string>/Volumes/Untitled</string><key>Size</key><integer>480103981056</integer><key>VolumeName</key><string>Untitled</string></dict>
  </array><key>Size</key><integer>480113590272</integer></dict>
 <dict><key>Content</key><string></string><key>DeviceIdentifier</key><string>disk5</string><key>MountPoint</key><string>/Volumes/EOS_DIGITAL</string><key>Size</key><integer>63864569856</integer><key>VolumeName</key><string>EOS_DIGITAL</string></dict>
</array>
<key>WholeDisks</key><array><string>disk0</string><string>disk4</string><string>disk5</string></array>
</dict></plist>"#;

    #[test]
    fn parses_mac_disks_and_volumes() {
        use macos::*;
        let disks = parse_list(MAC_LIST.as_bytes()).unwrap();
        assert_eq!(disks.len(), 3);
        // Internal disk: the APFS container shows as APFS, system pieces are hidden.
        let vols: Vec<Volume> = disks[0].parts.iter().filter_map(|p| volume(p, &plist::Dictionary::new())).collect();
        assert_eq!(vols.len(), 1);
        assert_eq!(vols[0].file_system.as_deref(), Some("APFS"));
        // A camera card: exFAT inside an MBR partition, read through its own device.
        let mut info = plist::Dictionary::new();
        info.insert("FilesystemType".into(), plist::Value::String("exfat".into()));
        let v = volume(&disks[1].parts[0], &info).unwrap();
        assert_eq!(v.file_system.as_deref(), Some("exFAT"));
        assert_eq!(v.label.as_deref(), Some("Untitled"));
        assert_eq!(v.mount_point.as_deref(), Some("/Volumes/Untitled"));
        assert_eq!(v.device_path.as_deref(), Some("/dev/disk4s1"));
        // A card formatted without a partition table.
        assert_eq!(disks[2].parts.len(), 1);
        assert_eq!(disks[2].parts[0].id, "disk5");
        // The drive itself.
        let mut dinfo = plist::Dictionary::new();
        dinfo.insert("MediaName".into(), plist::Value::String("MRW-G2".into()));
        dinfo.insert("BusProtocol".into(), plist::Value::String("USB".into()));
        dinfo.insert("Internal".into(), plist::Value::Boolean(false));
        let d = drive_from(&disks[1], &dinfo, vec![v], false);
        assert_eq!(d.kind, DriveKind::SdCard);
        assert_eq!(d.device_path, "/dev/rdisk4");
        assert_eq!(d.size_bytes, 480113590272);
    }

    #[test]
    fn finds_physical_disk_behind_apfs() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>Containers</key><array>
          <dict><key>ContainerReference</key><string>disk3</string><key>PhysicalStores</key><array><dict><key>DeviceIdentifier</key><string>disk0s2</string></dict></array></dict>
        </array></dict></plist>"#;
        let d = macos::dict(xml.as_bytes()).unwrap();
        assert_eq!(macos::physical_store_of(&d, "disk3").as_deref(), Some("disk0"));
    }
}
