// The pop-up that tells people a new G-Rescue is out and installs it in one click:
// download, check it against the official fingerprint, install, reopen.
import { Update, computer, openLink } from "./support";
import { inApp } from "./drives";
import { track } from "./account";

/** The update in progress, remembered until G-Rescue reopens so it can tell whether it worked. */
const PENDING = "grescue.update.pending";
let lastFailed = "";

const ver = (v: string) => v.split(".").map((n) => parseInt(n, 10) || 0);
const atLeast = (a: string, b: string) => { const x = ver(a), y = ver(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return true; };

/** Called once when G-Rescue opens: reports how the last one-click update went. */
export async function checkLastUpdate(): Promise<void> {
  let p: { from: string; to: string } | null = null;
  try { p = JSON.parse(localStorage.getItem(PENDING) || "null"); } catch { p = null; }
  if (!p || !p.to) return;
  try { localStorage.removeItem(PENDING); } catch { /* ignore */ }
  const now = await currentVersion();
  let note = "";
  if (inApp) { try { const { invoke } = await import("@tauri-apps/api/core"); note = (await invoke<string | null>("update_result")) || ""; } catch { /* ignore */ } }
  if (now && atLeast(now, p.to)) {
    track("updated", undefined, undefined, `${p.from} to ${now}`);
  } else {
    lastFailed = `The last update to ${p.to} didn't finish.`;
    track("update_failed", undefined, undefined, `${p.from} to ${p.to}: ${note || "the new version didn't open"}`);
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const mb = (n: number) => `${(n / 1e6).toFixed(n > 1e8 ? 0 : 1)} MB`;

async function currentVersion(): Promise<string> {
  if (!inApp) return "2.2.1";
  try { const { getVersion } = await import("@tauri-apps/api/app"); return await getVersion(); } catch { return ""; }
}

type Progress = { stage: "download" | "install"; done: number; total: number };

/** Downloads and installs the update; calls back with progress. Resolves when the app is about to reopen. */
export async function installUpdate(version: string, onProgress: (p: Progress) => void): Promise<void> {
  if (!inApp) {
    // Preview: pretend to download 90 MB.
    for (let i = 1; i <= 20; i++) { await new Promise((r) => setTimeout(r, 120)); onProgress({ stage: "download", done: i * 4.5e6, total: 90e6 }); }
    onProgress({ stage: "install", done: 1, total: 1 });
    await new Promise((r) => setTimeout(r, 1500));
    return;
  }
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  try { localStorage.setItem(PENDING, JSON.stringify({ from: await currentVersion(), to: version })); } catch { /* ignore */ }
  const off = await listen<Progress>("update-progress", (e) => onProgress(e.payload));
  try { await invoke("install_update", { version }); } finally { off(); }
}

export async function openUpdate(u: Update): Promise<void> {
  if (document.querySelector(".up-modal, .gl-modal")) return;
  const now = await currentVersion();
  const back = document.createElement("div");
  back.className = "gl-modal up-modal";
  back.innerHTML = `<div class="gl-dialog up-dialog" role="dialog" aria-modal="true" aria-labelledby="up-title">
    <button class="gl-x" type="button" aria-label="Close">×</button>
    <div class="up-art" aria-hidden="true">
      <span class="up-ring"></span><span class="up-ring r2"></span>
      <span class="up-arrow"><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/></svg></span>
      <i style="--x:-62px;--d:0s"></i><i style="--x:58px;--d:.4s"></i><i style="--x:-30px;--d:.9s"></i><i style="--x:34px;--d:1.3s"></i>
    </div>
    <p class="up-badge">New version</p>
    <h2 id="up-title">G-Rescue ${esc(u.version)} is here</h2>
    <p class="up-notes">${esc(u.notes || "It has fixes and improvements.")}</p>
    <div class="up-vers"><span>${now ? `You have ${esc(now)}` : "Your version"}</span><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg><strong>${esc(u.version)}</strong></div>
    <div class="up-body">
      <p class="up-how">One click: G-Rescue downloads the update, checks it is the official file, installs it and reopens. Your recovered files and your free 1 TB stay as they are.</p>
      <div class="up-actions"><button class="ghost" type="button" id="up-later">Later</button><button class="primary" type="button" id="up-get">Update now</button></div>
    </div>
    <div class="up-run" hidden>
      <div class="up-bar"><i></i></div>
      <p class="up-state" aria-live="polite">Starting…</p>
    </div>
    <p class="up-err" role="alert" ${lastFailed ? "" : "hidden"}>${lastFailed ? `${esc(lastFailed)} Press Update now to try again, or <a href="#" id="up-site0">download it from the website</a>.` : ""}</p>
  </div>`;
  document.body.appendChild(back);
  const $ = <T extends HTMLElement>(s: string) => back.querySelector(s) as T;
  let busy = false;
  const close = () => { if (busy) return; document.removeEventListener("keydown", onKey); back.classList.add("closing"); setTimeout(() => back.remove(), 250); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  back.addEventListener("click", (e) => { if (e.target === back) close(); });
  $(".gl-x").addEventListener("click", close);
  $("#up-later").addEventListener("click", close);
  back.querySelector("#up-site0")?.addEventListener("click", (e) => { e.preventDefault(); openLink(u.url); });
  $("#up-get").addEventListener("click", async () => {
    busy = true;
    $(".up-body").hidden = true; $(".up-run").hidden = false; $(".up-err").hidden = true;
    $<HTMLButtonElement>(".gl-x").disabled = true;
    const bar = $<HTMLElement>(".up-bar i"), state = $<HTMLElement>(".up-state");
    try {
      await installUpdate(u.version, (p) => {
        if (p.stage === "download") {
          const pct = p.total ? Math.min(100, (p.done / p.total) * 100) : 0;
          bar.style.width = `${pct.toFixed(1)}%`;
          state.textContent = p.total ? `Downloading ${mb(p.done)} of ${mb(p.total)}` : `Downloading ${mb(p.done)}`;
        } else {
          bar.style.width = "100%"; bar.parentElement!.classList.add("done");
          state.textContent = computer() === "Windows" ? "Installing… G-Rescue will close and reopen by itself." : "Installing… G-Rescue will reopen by itself in a moment.";
        }
      });
      if (!inApp) { busy = false; close(); } // the preview can't restart itself
    } catch (x) {
      busy = false;
      $<HTMLButtonElement>(".gl-x").disabled = false;
      $(".up-run").hidden = true; $(".up-body").hidden = false;
      $<HTMLButtonElement>("#up-get").textContent = "Try again";
      const err = $<HTMLElement>(".up-err");
      err.innerHTML = `${esc(String(x).replace(/^Error:\s*/, ""))} <a href="#" id="up-site">Download from the website instead</a>`;
      err.hidden = false;
      err.querySelector("#up-site")!.addEventListener("click", (e) => { e.preventDefault(); openLink(u.url); });
    }
  });
  ($("#up-get") as HTMLElement).focus();
}
