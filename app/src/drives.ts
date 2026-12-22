// Talks to the Rust core. In a plain browser (design preview, robot UI tests)
// it returns sample drives so the screens can be checked without hardware.

export type DriveKind = "sd_card" | "usb_drive" | "external_drive" | "internal_drive" | "disk_image";

export interface Volume {
  label: string | null;
  file_system: string | null;
  mount_point: string | null;
  size_bytes: number;
  device_path?: string | null;
  offset_bytes?: number | null;
}

export interface Drive {
  device_path: string;
  name: string;
  size_bytes: number;
  kind: DriveKind;
  bus: string | null;
  removable: boolean;
  is_system: boolean;
  volumes: Volume[];
}

const SAMPLE: Drive[] = [
  {
    device_path: "/dev/rdisk4", name: "SanDisk Extreme PRO", size_bytes: 128_043_712_512, kind: "sd_card",
    bus: "USB", removable: true, is_system: false,
    volumes: [{ label: "EOS_DIGITAL", file_system: "exFAT", mount_point: "/Volumes/EOS_DIGITAL", size_bytes: 128_000_000_000 }],
  },
  {
    device_path: "/dev/disk5", name: "Samsung T7", size_bytes: 1_000_204_886_016, kind: "external_drive",
    bus: "USB", removable: true, is_system: false,
    volumes: [{ label: "Shoots 2026", file_system: "APFS", mount_point: "/Volumes/Shoots 2026", size_bytes: 1_000_000_000_000 }],
  },
  {
    device_path: "/dev/disk6", name: "Kingston DataTraveler", size_bytes: 64_000_000_000, kind: "usb_drive",
    bus: "USB", removable: true, is_system: false, volumes: [],
  },
  {
    device_path: "/dev/disk0", name: "Apple SSD", size_bytes: 1_000_555_581_440, kind: "internal_drive",
    bus: "Apple Fabric", removable: false, is_system: true,
    volumes: [{ label: "Macintosh HD", file_system: "APFS", mount_point: "/", size_bytes: 994_662_584_320 }],
  },
];

export const inApp = "__TAURI_INTERNALS__" in window;

export async function listDrives(): Promise<Drive[]> {
  if (!inApp) return SAMPLE;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<Drive[]>("list_drives");
}

export function formatSize(bytes: number, zero = "Unknown size"): string {
  if (bytes <= 0) return zero;
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = bytes;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export const KIND_LABEL: Record<DriveKind, string> = {
  sd_card: "Memory card",
  usb_drive: "USB drive",
  external_drive: "External drive",
  internal_drive: "Internal drive",
  disk_image: "Disk image",
};
