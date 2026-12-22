// Review and recover: previews of everything found, filters by type,
// choosing files, picking where to save, and the final report.
import { inApp, formatSize, type Drive } from "./drives";
import { openLink } from "./support";
import type { FoundFile, Group } from "./scan";
import { track } from "./account";
import { stepper } from "./steps";
import { bindTeasers, greylightTeaser } from "./teaser";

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
      ${stepper(4)}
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
    // One folder per type, as they'll appear on the computer, filling up as files land.
    const groupsInOrder = FILTERS.map(([g]) => g).filter((g): g is Group => g !== "all" && picked.some((f) => f.group === g));
    const totals: Record<string, number> = {};
    picked.forEach((f) => (totals[f.group] = (totals[f.group] || 0) + 1));
    const label = Object.fromEntries(FILTERS) as Record<string, string>;
    const chips = Array.from({ length: 9 }, (_, i) => `<span style="--d:${(i * 0.21).toFixed(2)}s;--y:${((i * 37) % 60) - 30}px"></span>`).join("");
    app.innerHTML = `${ctx.header()}<main class="scan saving">
      ${stepper(4)}
      <h1 aria-live="polite">Saving your files…</h1>
      <p class="lead">${picked.length.toLocaleString()} files to <span class="path">${esc(destination)}</span></p>
      <div class="flow" aria-hidden="true">
        <div class="flow-src"><svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7 2.5h7.5L19 7v13a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V4a1.5 1.5 0 0 1 2-1.5Z"/><path d="M9 2.8v4M12 2.8v4M15 3.5v3.3"/></svg></div>
        <div class="flow-lane">${chips}</div>
        <ul class="flow-folders">${groupsInOrder.map((g) => `<li data-g="${g}"><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.6l2 2.2h8.4A1.5 1.5 0 0 1 21 8.7v9.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/></svg><span class="fl-name">${label[g]}</span><span class="fl-n"><b>0</b> / ${totals[g].toLocaleString()}</span><i class="fl-fill"></i></li>`).join("")}</ul>
      </div>
      <div class="save-track" role="progressbar" aria-label="Saving" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div>
      <p class="save-pct">0%</p>
    </main>`;
    const bar = app.querySelector<HTMLElement>(".save-track i")!;
    const pct = app.querySelector<HTMLElement>(".save-pct")!;
    const track_ = app.querySelector<HTMLElement>(".save-track")!;
    const show = (done: number) => {
      const p = picked.length ? Math.round((done / picked.length) * 100) : 100;
      bar.style.width = `${p}%`;
      pct.textContent = `${p}% · ${done.toLocaleString()} of ${picked.length.toLocaleString()}`;
      track_.setAttribute("aria-valuenow", String(p));
      const per: Record<string, number> = {};
      for (let i = 0; i < done; i++) per[picked[i].group] = (per[picked[i].group] || 0) + 1;
      app.querySelectorAll<HTMLElement>(".flow-folders li").forEach((li) => {
        const g = li.dataset.g!;
        const n = per[g] || 0;
        const b = li.querySelector("b")!;
        if (b.textContent !== n.toLocaleString()) { b.textContent = n.toLocaleString(); li.classList.remove("got"); void li.offsetWidth; li.classList.add("got"); }
        li.style.setProperty("--fill", `${totals[g] ? (n / totals[g]) * 100 : 0}%`);
      });
    };
    let rep: RecoverReport;
    const started = Date.now();
    if (inApp) {
      try {
        const { Channel } = await import("@tauri-apps/api/core");
        const ch = new Channel<{ done: number; total: number }>();
        ch.onmessage = (m) => show(m.done);
        rep = await call<RecoverReport>("recover_files", { files: picked, destination, onProgress: ch });
      } catch (e) {
        rep = { destination, recovered: 0, recovered_bytes: 0, failed: [["All files", String(e)]], over_limit: 0, used_bytes_after: used };
      }
    } else {
      for (let d = 0; d <= picked.length; d += Math.max(1, Math.ceil(picked.length / 40))) { show(d); await new Promise((r) => setTimeout(r, 45)); }
      const bytes = picked.reduce((a, f) => a + f.size_bytes, 0);
      rep = { destination, recovered: picked.length, recovered_bytes: bytes, failed: [], over_limit: 0, used_bytes_after: used + bytes };
    }
    show(picked.length);
    // Let the folders finish filling before the report, even when it was instant.
    const shown = Date.now() - started;
    if (shown < 1400) await new Promise((r) => setTimeout(r, 1400 - shown));
    if (rep.recovered) track("recovered", rep.recovered, rep.recovered_bytes);
    showReport(rep, picked.length);
  }

  function showReport(rep: RecoverReport, asked: number): void {
    const left = Math.max(0, LIMIT - rep.used_bytes_after);
    const problems = rep.failed.length + rep.over_limit;
    app.innerHTML = `${ctx.header()}
    <main class="scan report">
      ${rep.recovered ? `<div class="done-mark" aria-hidden="true"><svg viewBox="0 0 64 64" width="64" height="64"><circle cx="32" cy="32" r="28" pathLength="1"/><path d="M20 33l8 8 16-17" pathLength="1"/></svg></div>` : ""}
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
      ${rep.recovered ? greylightTeaser("after") : ""}
    </main>
    <footer class="bar">
      <p class="bar-text">When you press Done, the files you didn't choose are removed from G-Rescue's temporary folder.</p>
      <div class="actions">${rep.recovered ? `<button class="ghost" id="open">Open folder</button>` : ""}<button class="primary" id="done">Done</button></div>
    </footer>`;
    bindTeasers(app);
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
