// Thumbnails of found files, made by G-Rescue itself (Rust), so they work for
// RAW, TIFF, HEIC and, on a Mac, PSD, PDF and videos too, during the scan and
// after it. A few are made at a time; each file is asked for once.
import { inApp } from "./drives";
import type { FoundFile, Group } from "./scan";

const isMac = /Mac/i.test(navigator.userAgent);
const cache = new Map<string, string | null>();
const waiting = new Map<string, Promise<string | null>>();
const queue: (() => void)[] = [];
let running = 0;
const MAX_AT_ONCE = 4;

/** Whether a thumbnail is worth asking for. */
export function canThumb(f: FoundFile): boolean {
  const ext = (f.name.split(".").pop() || "").toLowerCase();
  const visual: Group[] = ["photo", "raw"];
  if (isMac) visual.push("video", "design");
  if (visual.includes(f.group)) return true;
  return isMac && f.group === "document" && ext === "pdf";
}

export function cachedThumb(path: string): string | null | undefined {
  return cache.get(path);
}

function pump(): void {
  while (running < MAX_AT_ONCE && queue.length) {
    running++;
    queue.shift()!();
  }
}

/** A data URL of the file's thumbnail, or null when it can't be pictured. */
export function thumb(f: FoundFile, size = 360): Promise<string | null> {
  const key = f.path;
  if (cache.has(key)) return Promise.resolve(cache.get(key)!);
  if (waiting.has(key)) return waiting.get(key)!;
  if (!inApp) return Promise.resolve(demoThumb(f));
  const p = new Promise<string | null>((resolve) => {
    queue.push(async () => {
      let url: string | null = null;
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        url = await invoke<string | null>("thumbnail", { path: f.path, size });
      } catch { url = null; }
      running--;
      waiting.delete(key);
      cache.set(key, url);
      resolve(url);
      pump();
    });
    pump();
  });
  waiting.set(key, p);
  return p;
}

/** A file that's still being written can fail once; let it be tried again later. */
export function forget(path: string): void {
  if (cache.get(path) === null) cache.delete(path);
}

// Browser preview: soft gradient tiles stand in for photos.
export function demoThumb(f: FoundFile): string {
  let h = 0;
  for (const c of f.name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><defs><linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h},35%,45%)"/><stop offset="1" stop-color="hsl(${(h + 60) % 360},40%,20%)"/></linearGradient></defs><rect width="160" height="120" fill="url(#a)"/><circle cx="${40 + (h % 5) * 20}" cy="52" r="22" fill="hsla(${(h + 180) % 360},50%,70%,.55)"/></svg>`)}`;
}
