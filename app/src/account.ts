// The signed-in account. In a plain browser (design preview) sign-in is simulated.
import { inApp } from "./drives";

export interface Account { name: string; email: string }

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "";

async function call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

let demo: Account | null = null;

export async function currentAccount(): Promise<Account | null> {
  return inApp ? call<Account | null>("account") : demo;
}

export async function signIn(): Promise<Account> {
  if (!inApp) {
    await new Promise((r) => setTimeout(r, 700));
    demo = { name: "Taha Kota", email: "you@example.com" };
    return demo;
  }
  return call<Account>("sign_in", { timeZone: tz() });
}

export async function signOut(): Promise<void> {
  if (inApp) await call("sign_out"); else demo = null;
}

export async function deleteAccount(): Promise<void> {
  if (inApp) await call("delete_account"); else demo = null;
}

/** Records app use for the admin website. Never blocks the app. */
export function track(event: "app_open" | "scan_done" | "scan_failed" | "recovered" | "updated" | "update_failed", files?: number, bytes?: number, why?: string): void {
  if (!inApp) return;
  call("track", { event, files: files ?? null, bytes: bytes ?? null, why: why ?? null, timeZone: tz() }).catch(() => {});
}
