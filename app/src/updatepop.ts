// The pop-up that tells people a new G-Rescue is out, once per launch.
import { Update, computer, openLink } from "./support";
import { inApp } from "./drives";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

async function currentVersion(): Promise<string> {
  if (!inApp) return "2.1.0";
  try { const { getVersion } = await import("@tauri-apps/api/app"); return await getVersion(); } catch { return ""; }
}

export async function openUpdate(u: Update): Promise<void> {
  if (document.querySelector(".up-modal, .gl-modal")) return;
  const now = await currentVersion();
  const how = computer() === "Windows"
    ? "Download it, run the installer, and press Next. It replaces the old version."
    : "Download it, open the file, and drag G-Rescue into Applications. Choose Replace when your Mac asks.";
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
    <p class="up-how">${how} Takes about a minute. Your recovered files and your free 1 TB stay as they are.</p>
    <div class="up-actions"><button class="ghost" type="button" id="up-later">Later</button><button class="primary" type="button" id="up-get">Download update</button></div>
  </div>`;
  document.body.appendChild(back);
  const close = () => { document.removeEventListener("keydown", onKey); back.classList.add("closing"); setTimeout(() => back.remove(), 250); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  back.addEventListener("click", (e) => { if (e.target === back) close(); });
  back.querySelector(".gl-x")!.addEventListener("click", close);
  back.querySelector("#up-later")!.addEventListener("click", close);
  back.querySelector("#up-get")!.addEventListener("click", () => { openLink(u.url); close(); });
  (back.querySelector("#up-get") as HTMLElement).focus();
}
