// Starts and stops scans. In a plain browser it plays a sample scan so the
// screens can be designed and checked without a card.
import { inApp, type Drive } from "./drives";

export type Group = "photo" | "raw" | "video" | "audio" | "design" | "document" | "other";
export type Stage = "quick_scan" | "deep_scan";

export interface FoundFile {
  path: string;
  name: string;
  size_bytes: number;
  group: Group;
  source: Stage;
}

export type ScanEvent =
  | { type: "stage"; stage: Stage }
  | { type: "found"; file: FoundFile }
  | { type: "progress"; stage: Stage; files_found: number; elapsed_secs: number }
  | { type: "done"; files_found: number; elapsed_secs: number; stopped: boolean }
  | { type: "error"; message: string };

export async function startScan(drive: Drive, onEvent: (e: ScanEvent) => void): Promise<string> {
  if (!inApp) return demoScan(onEvent);
  const { invoke, Channel } = await import("@tauri-apps/api/core");
  const ch = new Channel<ScanEvent>();
  ch.onmessage = onEvent;
  const mounts = drive.volumes.map((v) => v.mount_point).filter((m): m is string => !!m);
  return invoke<string>("start_scan", { devicePath: drive.device_path, mounts, onEvent: ch });
}

export async function stopScan(scanId: string): Promise<void> {
  if (!inApp) {
    demoStopped = true;
    return;
  }
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("stop_scan", { scanId });
}

// ---- sample scan for the browser preview ----
let demoStopped = false;
function demoScan(onEvent: (e: ScanEvent) => void): string {
  demoStopped = false;
  const names: [string, Group][] = [
    ["DSC01042.JPG", "photo"], ["DSC01043.ARW", "raw"], ["C0012.MP4", "video"], ["DSC01044.JPG", "photo"],
    ["IMG_4410.CR3", "raw"], ["Poster_final.psd", "design"], ["ZOOM0003.WAV", "audio"], ["C0013.MP4", "video"],
  ];
  let i = 0;
  let secs = 0;
  onEvent({ type: "stage", stage: "quick_scan" });
  const t = setInterval(() => {
    if (demoStopped || i > 140) {
      clearInterval(t);
      onEvent({ type: "done", files_found: i, elapsed_secs: secs, stopped: demoStopped });
      return;
    }
    if (i === 24) onEvent({ type: "stage", stage: "deep_scan" });
    const [n, g] = names[i % names.length];
    const stage: Stage = i < 24 ? "quick_scan" : "deep_scan";
    const name = stage === "quick_scan" ? n : `f${(2040 + i * 37).toString().padStart(7, "0")}.${n.split(".")[1].toLowerCase()}`;
    onEvent({ type: "found", file: { path: name, name, size_bytes: 2_000_000 + i * 91_000, group: g, source: stage } });
    i++;
    if (i % 5 === 0) {
      secs++;
      onEvent({ type: "progress", stage, files_found: i, elapsed_secs: secs });
    }
  }, 120);
  return "demo";
}
