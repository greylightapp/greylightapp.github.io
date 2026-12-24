// "Report a problem" and the new-version notice.
import { inApp } from "./drives";

export interface Update { version: string; notes: string; url: string }

const SUPPORT = "greylightcompany53@gmail.com";
let lastProblem = "";

/** Remember the latest error message so a report can include it (paths removed). */
export function noteProblem(message: string): void {
  lastProblem = message
    .replace(/(?:[A-Za-z]:)?[\\/](?:[^\s\\/:"']+[\\/])+[^\s\\/:"']*/g, "[path]")
    .slice(0, 400);
}

async function appVersion(): Promise<string> {
  if (!inApp) return "preview";
  try { const { getVersion } = await import("@tauri-apps/api/app"); return await getVersion(); } catch { return "unknown"; }
}

/** The last error message the app showed (paths removed), for a problem report. */
export function lastProblemText(): string { return lastProblem; }

export function computer(): string {
  const ua = navigator.userAgent;
  if (/Windows/i.test(ua)) return "Windows";
  if (/Mac/i.test(ua)) return "Mac";
  return "Other";
}

export async function openLink(url: string): Promise<void> {
  if (!inApp) { window.open(url, "_blank"); return; }
  const { openUrl } = await import("@tauri-apps/plugin-opener");
  await openUrl(url);
}

/** Opens the person's email app with a ready report. Nothing is sent until they press Send. */
export async function reportProblem(text = ""): Promise<void> {
  const v = await appVersion();
  const body = [
    "What happened? (Please describe it here.)",
    "",
    text.trim().slice(0, 1500),
    "What kind of card or drive was it? (For example: SanDisk 64 GB SD card, Samsung T7 SSD)",
    "",
    "",
    "----",
    `G-Rescue ${v} on ${computer()}`,
    lastProblem ? `Last message in the app: ${lastProblem}` : "",
    "No file names or files are included in this email.",
  ].filter((l, i, a) => l !== "" || a[i - 1] !== "" || i < 6).join("\n");
  const subject = `G-Rescue problem (${v}, ${computer()})`;
  await openLink(`mailto:${SUPPORT}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`);
}

/** Asks once per launch whether a newer version is out. */
export async function checkUpdate(): Promise<Update | null> {
  if (!inApp) return null;
  try { const { invoke } = await import("@tauri-apps/api/core"); return await invoke<Update | null>("check_update"); } catch { return null; }
}
