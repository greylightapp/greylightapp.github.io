// Review and recover: previews of everything found, filters by type,
// choosing files, picking where to save, and the final report.
import { inApp, formatSize, type Drive } from "./drives";
import { openLink } from "./support";
import type { FoundFile, Group } from "./scan";
import { track } from "./account";

export interface RecoverReport {
  destination: string;
  recovered: number;
  recovered_bytes: number;
  failed: [string, string][];
  over_limit: number;
  used_bytes_after: number;
}

interface Ctx {
  app: HTMLElement;
  header: () => string;
  drive: Drive;
  scanId: string;
  files: FoundFile[];
  onFinished: () => void; // back to the home screen
}

const FILTERS: [Group | "all", string][] = [
  ["all", "All"], ["photo", "Photos"], ["raw", "RAW"], ["video", "Videos"], ["audio", "Audio"],
  ["design", "Design"], ["document", "Documents"], ["other", "Other"],
];
const PAGE = 240;
const LIMIT = 1_000_000_000_000;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

async function call<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

async function fileUrl(path: string): Promise<string> {
  const { convertFileSrc } = await import("@tauri-apps/api/core");
  return convertFileSrc(path);
}

function localStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
}

// Browser preview: soft gradient tiles stand in for photos.
function demoThumb(i: number): string {
  const h = (i * 47) % 360;
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><defs><linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h},35%,45%)"/><stop offset="1" stop-color="hsl(${(h + 60) % 360},40%,20%)"/></linearGradient></defs><rect width="160" height="120" fill="url(#a)"/><circle cx="${40 + (i % 5) * 20}" cy="52" r="22" fill="hsla(${(h + 180) % 360},50%,70%,.55)"/></svg>`)}`;
}

export async function showReview(ctx: Ctx): Promise<void> {
  const { app } = ctx;
  const selected = new Set(ctx.files.map((_, i) => i));
  let filter: Group | "all" = "all";
  let shown = PAGE;
  let destination = inApp ? await call<string>("default_destination", { label: localStamp() }) : `~/Downloads/G-Rescue Recovery/Recovered ${localStamp()}`;
  let used = 0;
  if (inApp) {
    try { used = (await call<{ used_bytes: number }>("usage", {})).used_bytes; } catch { /* first run */ }
  }

  const counts: Record<string, number> = { all: ctx.files.length };
  ctx.files.forEach((f) => (counts[f.group] = (counts[f.group] || 0) + 1));

  const thumbCache = new Map<number, string>();

  function visible(): number[] {
    const out: number[] = [];
    ctx.files.forEach((f, i) => { if (filter === "all" || f.group === filter) out.push(i); });
    return out;
  }

  function tile(i: number): string {
    const f = ctx.files[i];
    const ext = (f.name.split(".").pop() || "").toUpperCase();
    const on = selected.has(i);
    const media = f.group === "photo" || f.group === "raw" || f.group === "video"
      ? `<div class="thumb" data-i="${i}" data-kind="${f.group}"></div>`
      : `<div class="thumb ext"><span>${esc(ext || "FILE")}</span></div>`;
    return `<li><button class="tile${on ? " on" : ""}" data-i="${i}" aria-pressed="${on}" aria-label="${esc(f.name)}, ${formatSize(f.size_bytes)}">
      ${media}
      <span class="check" aria-hidden="true">${on ? "✓" : ""}</span>
      <span class="tname">${esc(f.name)}</span><span class="tsize">${formatSize(f.size_bytes)}</span>
    </button></li>`;
  }

  async function fillThumbs(): Promise<void> {
    const els = Array.from(app.querySelectorAll<HTMLElement>(".thumb[data-i]"));
    for (const el of els) {
      const i = Number(el.dataset.i);
      const f = ctx.files[i];
      if (!inApp) { el.style.backgroundImage = `url("${demoThumb(i)}")`; continue; }
      if (thumbCache.has(i)) { setThumb(el, f, thumbCache.get(i)!); continue; }
      let src = f.path;
      if (f.group === "raw") {
        const p = await call<string | null>("raw_preview", { scanId: ctx.scanId, path: f.path });
        if (!p) { el.classList.add("ext"); el.innerHTML = `<span>${esc((f.name.split(".").pop() || "RAW").toUpperCase())}</span>`; continue; }
        src = p;
      }
      const url = await fileUrl(src);
      thumbCache.set(i, url);
      if (el.isConnected) setThumb(el, f, url);
    }
  }

  function setThumb(el: HTMLElement, f: FoundFile, url: string): void {
    if (f.group === "video") {
      el.innerHTML = `<video src="${url}#t=0.5" muted preload="metadata" playsinline></video><span class="play" aria-hidden="true">▶</span>`;
    } else {
      el.style.backgroundImage = `url("${url}")`;
    }
  }

  function render(): void {
    const vis = visible();
    const pickedBytes = [...selected].reduce((a, i) => a + ctx.files[i].size_bytes, 0);
    const allVisibleOn = vis.length > 0 && vis.every((i) => selected.has(i));
    const left = Math.max(0, LIMIT - used);
    const overLimit = pickedBytes > left;
    app.innerHTML = `${ctx.header()}
    <main class="review">
      <p class="crumb">${esc(ctx.drive.name)} · ${ctx.files.length.toLocaleString()} files found</p>
      <h1>Choose what to recover</h1>
      <p class="lead">Everything is selected. Tap a file to leave it out.</p>
      <div class="filters" role="toolbar" aria-label="Show">
        ${FILTERS.filter(([g]) => counts[g]).map(([g, l]) => `<button class="chip${filter === g ? " active" : ""}" data-f="${g}" aria-pressed="${filter === g}">${l} <span>${counts[g].toLocaleString()}</span></button>`).join("")}
        <button class="ghost small" id="toggle-all">${allVisibleOn ? "Deselect these" : "Select these"}</button>
      </div>
      <ul class="grid">${vis.slice(0, shown).map(tile).join("")}</ul>
      ${vis.length > shown ? `<button class="ghost more" id="more">Show ${Math.min(PAGE, vis.length - shown).toLocaleString()} more</button>` : ""}
    </main>
    <footer class="bar review-bar">
      <div class="bar-text">
        <strong>${selected.size.toLocaleString()} selected · ${formatSize(pickedBytes)}</strong>
        <span class="dest">Save to: <span class="path">${esc(destination)}</span> <button class="link" id="change">Change</button></span>
        <span class="${overLimit ? "warn-text" : "quota"}">${overLimit ? `This is more than the ${formatSize(left)} left of your free 1 TB. Leave some files out.` : `${formatSize(left)} left of your free 1 TB`}</span>
      </div>
      <button class="primary" id="recover" ${selected.size && !overLimit ? "" : "disabled"}>Recover ${selected.size.toLocaleString()} file${selected.size === 1 ? "" : "s"}</button>
    </footer>`;

    app.querySelectorAll<HTMLButtonElement>(".chip").forEach((b) => b.addEventListener("click", () => { filter = b.dataset.f as Group | "all"; shown = PAGE; render(); }));
    app.querySelectorAll<HTMLButtonElement>(".tile").forEach((b) => b.addEventListener("click", () => {
      const i = Number(b.dataset.i);
      if (selected.has(i)) selected.delete(i); else selected.add(i);
      const on = selected.has(i);
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
      b.querySelector(".check")!.textContent = on ? "✓" : "";
      updateBar();
    }));
    app.querySelector("#toggle-all")!.addEventListener("click", () => {
      if (allVisibleOn) vis.forEach((i) => selected.delete(i)); else vis.forEach((i) => selected.add(i));
      render();
    });
    app.querySelector("#more")?.addEventListener("click", () => { shown += PAGE; render(); });
    app.querySelector("#change")!.addEventListener("click", async () => {
      if (!inApp) return;
      const { open } = await import("@tauri-apps/plugin-dialog");
      const picked = await open({ directory: true, title: "Where should G-Rescue save your files?" });
      if (typeof picked === "string") {
        destination = `${picked}${picked.includes("\\") ? "\\" : "/"}G-Rescue ${localStamp()}`;
        render();
      }
    });
    app.querySelector("#recover")!.addEventListener("click", recoverNow);
    fillThumbs();
  }

  function updateBar(): void {
    // Re-render only the footer numbers without rebuilding the grid.
    const pickedBytes = [...selected].reduce((a, i) => a + ctx.files[i].size_bytes, 0);
    const left = Math.max(0, LIMIT - used);
    const overLimit = pickedBytes > left;
    const strong = app.querySelector(".review-bar strong");
    if (strong) strong.textContent = `${selected.size.toLocaleString()} selected · ${formatSize(pickedBytes)}`;
    const q = app.querySelector(".review-bar .quota, .review-bar .warn-text");
    if (q) {
      q.className = overLimit ? "warn-text" : "quota";
      q.textContent = overLimit ? `This is more than the ${formatSize(left)} left of your free 1 TB. Leave some files out.` : `${formatSize(left)} left of your free 1 TB`;
    }
    const btn = app.querySelector<HTMLButtonElement>("#recover")!;
    btn.disabled = !selected.size || overLimit;
    btn.textContent = `Recover ${selected.size.toLocaleString()} file${selected.size === 1 ? "" : "s"}`;
  }

  async function recoverNow(): Promise<void> {
    const picked = [...selected].sort((a, b) => a - b).map((i) => ctx.files[i]);
    app.innerHTML = `${ctx.header()}<main class="scan"><h1 aria-live="polite">Saving your files…</h1>
      <p class="lead">${picked.length.toLocaleString()} files to <span class="path">${esc(destination)}</span></p>
      <div class="bar-track" role="progressbar" aria-label="Saving"><div class="bar-glow"></div></div></main>`;
    let rep: RecoverReport;
    if (inApp) {
      try {
        rep = await call<RecoverReport>("recover_files", { files: picked, destination });
      } catch (e) {
        rep = { destination, recovered: 0, recovered_bytes: 0, failed: [["All files", String(e)]], over_limit: 0, used_bytes_after: used };
      }
    } else {
      await new Promise((r) => setTimeout(r, 900));
      const bytes = picked.reduce((a, f) => a + f.size_bytes, 0);
      rep = { destination, recovered: picked.length, recovered_bytes: bytes, failed: [], over_limit: 0, used_bytes_after: used + bytes };
    }
    if (rep.recovered) track("recovered", rep.recovered, rep.recovered_bytes);
    showReport(rep, picked.length);
  }

  function showReport(rep: RecoverReport, asked: number): void {
    const left = Math.max(0, LIMIT - rep.used_bytes_after);
    const problems = rep.failed.length + rep.over_limit;
    app.innerHTML = `${ctx.header()}
    <main class="scan report">
      <p class="crumb">Recovery report</p>
      <h1>${rep.recovered ? `Recovered ${rep.recovered.toLocaleString()} file${rep.recovered === 1 ? "" : "s"}` : "No files were saved"}</h1>
      <p class="lead">${formatSize(rep.recovered_bytes)} saved to <span class="path">${esc(rep.destination)}</span>, sorted into folders by type.</p>
      <ul class="facts">
        <li><span>Files you chose</span><strong>${asked.toLocaleString()}</strong></li>
        <li><span>Saved</span><strong>${rep.recovered.toLocaleString()}</strong></li>
        ${rep.over_limit ? `<li><span>Left out, past your free 1 TB</span><strong>${rep.over_limit.toLocaleString()}</strong></li>` : ""}
        ${rep.failed.length ? `<li><span>Couldn't be saved</span><strong>${rep.failed.length.toLocaleString()}</strong></li>` : ""}
        <li><span>Left of your free 1 TB</span><strong>${formatSize(left)}</strong></li>
      </ul>
      ${rep.failed.length ? `<h2 class="sub">Why some files couldn't be saved</h2><ul class="latest">${rep.failed.slice(0, 8).map(([n, why]) => `<li><span class="fname">${esc(n)}</span><span class="fsize">${esc(why)}</span></li>`).join("")}</ul>` : ""}
      <p class="calm"><strong>Nothing on ${esc(ctx.drive.name)} was changed.</strong> ${problems ? "" : "If a photo opens damaged, the card may have written over part of it before the scan."} Keep the card unused until you've checked your files.</p>
      ${rep.recovered ? `<div class="share"><p><strong>Did G-Rescue help?</strong> Tell a photographer or designer friend. It's free for them too.</p><div class="share-actions"><button class="ghost small" id="copy-link">Copy link</button><button class="ghost small" id="share-wa">Share on WhatsApp</button></div></div>` : ""}
    </main>
    <footer class="bar">
      <p class="bar-text">When you press Done, the files you didn't choose are removed from G-Rescue's temporary folder.</p>
      <div class="actions">${rep.recovered ? `<button class="ghost" id="open">Open folder</button>` : ""}<button class="primary" id="done">Done</button></div>
    </footer>`;
    app.querySelector("#open")?.addEventListener("click", async () => {
      if (!inApp) return;
      const { openPath } = await import("@tauri-apps/plugin-opener");
      await openPath(rep.destination);
    });
    const SHARE_URL = "https://g-rescue.web.app";
    app.querySelector("#copy-link")?.addEventListener("click", async (e) => {
      const b = e.currentTarget as HTMLButtonElement;
      try { await navigator.clipboard.writeText(SHARE_URL); b.textContent = "Link copied"; } catch { b.textContent = SHARE_URL; }
    });
    app.querySelector("#share-wa")?.addEventListener("click", () => {
      openLink(`https://wa.me/?text=${encodeURIComponent(`I got my lost photos back with G-Rescue. It's free for Mac and Windows: ${SHARE_URL}`)}`);
    });
    app.querySelector("#done")!.addEventListener("click", async () => {
      if (inApp) { try { await call("discard_scan", { scanId: ctx.scanId }); } catch { /* already gone */ } }
      ctx.onFinished();
    });
  }

  render();
}
