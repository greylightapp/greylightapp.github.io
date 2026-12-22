import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/sora/400.css";
import "@fontsource/sora/600.css";
import "./styles.css";

import { mark } from "./logo";
import { DRIVE_ICON, REFRESH, WARN } from "./icons";
import { Drive, KIND_LABEL, formatSize, listDrives, inApp } from "./drives";
import { Update, checkUpdate, noteProblem, openLink, reportProblem } from "./support";
import { discardScan, hasDiskAccess, openDiskAccessSettings, startScan, stopScan, type ErrorCode, type FoundFile, type Group, type ScanEvent, type Stage } from "./scan";
import { showReview } from "./review";
import { currentAccount, deleteAccount, signIn, signOut, track, type Account } from "./account";

const app = document.querySelector<HTMLDivElement>("#app")!;
const prefersLight = window.matchMedia("(prefers-color-scheme: light)");

let drives: Drive[] = [];
let selected: string | null = null;
let error: string | null = null;
let update: Update | null = null;
let updateHidden = false;

interface ScanState {
  drive: Drive;
  id: string | null;
  stage: Stage;
  counts: Record<Group, number>;
  total: number;
  bytes: number;
  latest: FoundFile[];
  files: FoundFile[];
  elapsed: number;
  done: boolean;
  stopped: boolean;
  stopping: boolean;
  error: string | null;
  code: ErrorCode | null;
  /** The system's password prompt is open; the scan hasn't started yet. */
  waiting: boolean;
}
let scan: ScanState | null = null;
/** Mac setup screen: G-Rescue needs Full Disk Access before it can read a card. */
let access: { drive: Drive; blocked: boolean } | null = null;
const isMac = /Mac/i.test(navigator.userAgent);
const PENDING = "grescue.pendingDrive";
let accessOnNote = false;
let reviewing = false;
let account: Account | null = null;
let signingIn = false;
let signInError: string | null = null;

const GROUP_LABEL: [Group, string][] = [
  ["photo", "Photos"], ["raw", "RAW photos"], ["video", "Videos"], ["audio", "Audio"],
  ["design", "Design files"], ["document", "Documents"], ["other", "Other files"],
];
const STAGE_TEXT: Record<Stage, [string, string]> = {
  quick_scan: ["Step 1 of 2", "Looking for deleted files and their names"],
  deep_scan: ["Step 2 of 2", "Searching deeper, through every part of the card"],
};

function clock(secs: number): string {
  const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = secs % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function driveDetails(d: Drive): string {
  const parts: string[] = [formatSize(d.size_bytes)];
  const v = d.volumes.find((x) => x.label || x.file_system);
  if (v?.label) parts.push(v.label);
  if (v?.file_system) parts.push(v.file_system);
  if (d.volumes.length === 0) parts.push("No readable format");
  else if (!v) parts.push("Format not recognised");
  return parts.map(esc).join(" · ");
}

function card(d: Drive): string {
  const isSel = d.device_path === selected;
  const warn = d.is_system
    ? `<p class="note warn">${WARN}<span>This computer runs from this drive, so chances are low. Files can't be saved back to it.</span></p>`
    : "";
  return `<li>
    <button class="drive${isSel ? " selected" : ""}" data-path="${esc(d.device_path)}" aria-pressed="${isSel}">
      <span class="drive-icon">${DRIVE_ICON[d.kind]}</span>
      <span class="drive-text">
        <span class="drive-kind">${KIND_LABEL[d.kind]}</span>
        <span class="drive-name">${esc(d.name)}</span>
        <span class="drive-meta">${driveDetails(d)}</span>
      </span>
    </button>${warn}
  </li>`;
}

function renderSignIn(): void {
  const theme = prefersLight.matches ? "light" : "dark";
  app.innerHTML = `<main class="gate">
    ${mark(88, theme)}
    <h1>Welcome to G-Rescue</h1>
    <p class="lead">Free data recovery for photographers, videographers and designers. Sign in once to start.</p>
    ${signInError ? `<p class="note warn" role="alert">${WARN}<span>${esc(signInError)}</span></p>` : ""}
    <button class="primary google" id="google" ${signingIn ? "disabled" : ""}>${signingIn ? "Finish signing in in your browser…" : "Continue with Google"}</button>
    <p class="fine">Opens your browser. G-Rescue keeps your name, email, country and how much you've recovered, to run the free 1 TB. Your files never leave this computer. <a href="#" id="privacy">Privacy</a></p>
  </main>`;
  app.querySelector("#privacy")!.addEventListener("click", async (e) => {
    e.preventDefault();
    if (!inApp) return void window.open("https://g-rescue.web.app/privacy", "_blank");
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl("https://g-rescue.web.app/privacy");
  });
  app.querySelector("#google")!.addEventListener("click", async () => {
    signingIn = true; signInError = null; renderSignIn();
    try {
      account = await signIn();
      track("app_open");
      signingIn = false;
      render(); refresh();
    } catch (e) {
      signingIn = false; signInError = String(e); renderSignIn();
    }
  });
}

function render(): void {
  if (!account) return renderSignIn();
  if (access) return renderAccess(access);
  if (scan) return renderScan(scan);
  const theme = prefersLight.matches ? "light" : "dark";
  const removable = drives.filter((d) => !d.is_system);
  const system = drives.filter((d) => d.is_system);
  const chosen = drives.find((d) => d.device_path === selected);

  const list = drives.length
    ? `<ul class="drives" aria-label="Drives">${[...removable, ...system].map(card).join("")}</ul>`
    : `<div class="empty"><p class="empty-title">Plug in a memory card or drive</p><p>It will appear here by itself.</p></div>`;

  app.innerHTML = `
  <header class="top">
    <div class="brand">${mark(40, theme)}<span class="wordmark"><span class="g">G-</span>Rescue</span></div>
    <div class="top-actions">
      <button class="ghost" id="refresh" aria-label="Look for drives again">${REFRESH}<span>Refresh</span></button>
      ${account ? `<details class="acct"><summary class="ghost" aria-label="Account: ${esc(account.name)}">${esc(account.name.split(" ")[0] || account.email)}</summary>
        <div class="menu"><p class="who">${esc(account.name)}<br><span>${esc(account.email)}</span></p>
        <button class="menu-item" id="report">Report a problem</button>
        <button class="menu-item" id="signout">Sign out</button>
        <button class="menu-item danger" id="delete">Delete my account</button></div></details>` : ""}
    </div>
  </header>
  <main>
    <section class="intro">
      <h1>Where were your files?</h1>
      <p class="lead">Pick the card or drive you lost files from. G-Rescue only reads it and never writes to it.</p>
      <p class="calm"><strong>Stop using the card.</strong> Don't take new photos or format it again: every new file can cover what you lost.</p>
    </section>
    ${update && !updateHidden ? `<div class="note update" role="status"><span><strong>G-Rescue ${esc(update.version)} is out.</strong> ${esc(update.notes || "It has fixes and improvements.")}</span><span class="note-actions"><button class="ghost small" id="get-update">Download</button><button class="ghost small" id="hide-update" aria-label="Hide this notice">Later</button></span></div>` : ""}
    ${accessOnNote ? `<p class="note ok" role="status"><span><strong>Full Disk Access is on.</strong> Pick your card and press Find my files.</span></p>` : ""}
    ${error ? `<p class="note warn" role="alert">${WARN}<span>${esc(error)} <a href="#" class="report-link">Report this problem</a></span></p>` : ""}
    ${list}
  </main>
  <footer class="bar">
    <p class="bar-text">${chosen ? `Selected: <strong>${esc(chosen.name)}</strong>` : "Select a drive to continue"}</p>
    <button class="primary" id="scan" ${chosen ? "" : "disabled"}>Find my files</button>
  </footer>`;

  app.querySelectorAll<HTMLButtonElement>(".drive").forEach((b) =>
    b.addEventListener("click", () => {
      selected = b.dataset.path === selected ? null : b.dataset.path!;
      render();
    }),
  );
  app.querySelector("#refresh")!.addEventListener("click", refresh);
  app.querySelector("#report")?.addEventListener("click", () => { reportProblem(); });
  app.querySelector(".report-link")?.addEventListener("click", (e) => { e.preventDefault(); reportProblem(); });
  app.querySelector("#get-update")?.addEventListener("click", () => { if (update) openLink(update.url); });
  app.querySelector("#hide-update")?.addEventListener("click", () => { updateHidden = true; render(); });
  app.querySelector("#signout")?.addEventListener("click", async () => { await signOut(); account = null; render(); });
  app.querySelector("#delete")?.addEventListener("click", async () => {
    if (!confirm("Delete your G-Rescue account? Your recovered files stay on this computer. Your free 1 TB counter on this computer is kept.")) return;
    try { await deleteAccount(); account = null; render(); } catch (e) { alert(String(e)); }
  });
  app.querySelector("#scan")!.addEventListener("click", () => chosen && begin(chosen));
}

function header(theme: "dark" | "light"): string {
  return `<header class="top"><div class="brand">${mark(40, theme)}<span class="wordmark"><span class="g">G-</span>Rescue</span></div></header>`;
}

function tooFast(st: ScanState): boolean {
  // Reading faster than about 2 GB a second isn't possible for a card:
  // a scan that ended sooner didn't really read it.
  return st.done && !st.stopped && !st.error && st.total === 0 && st.drive.size_bytes > 8e9 && st.elapsed < st.drive.size_bytes / 2e9;
}

function renderScan(st: ScanState): void {
  if (reviewing) return;
  if (st.done && st.code === "no_access") {
    scan = null;
    access = { drive: st.drive, blocked: true };
    return renderAccess(access);
  }
  const theme = prefersLight.matches ? "light" : "dark";
  const [step, what] = STAGE_TEXT[st.stage];
  const fast = tooFast(st);
  const failed = st.done && (!!st.error || fast);
  let title: string;
  let sub: string;
  if (st.waiting) {
    title = isMac ? "Waiting for your permission" : "Starting the scan";
    sub = isMac ? "Type your Mac password in the window that opens. G-Rescue only reads the card and never changes it." : "One moment…";
  } else if (!st.done) {
    title = "Searching your card";
    sub = `<span class="step">${step}</span> ${what}`;
  } else if (st.stopped) {
    title = st.total ? `Found ${st.total.toLocaleString()} file${st.total === 1 ? "" : "s"}` : "Scan stopped";
    sub = "You stopped the scan. Files found so far are kept.";
  } else if (st.code === "card_gone") {
    title = "The card was disconnected";
    sub = "Plug it back in, wait a few seconds, then pick it again. Nothing on it was changed.";
  } else if (failed) {
    title = "The scan couldn't finish";
    sub = fast
      ? `It ended after ${clock(st.elapsed)}, too soon to have read the whole ${formatSize(st.drive.size_bytes)}. Please try again, and report it if it happens again.`
      : `${esc(st.error || "")}`;
  } else if (st.total) {
    title = `Found ${st.total.toLocaleString()} file${st.total === 1 ? "" : "s"}`;
    sub = `Finished in ${clock(st.elapsed)}. Nothing on ${esc(st.drive.name)} was changed.`;
  } else {
    title = "No lost files found";
    sub = `G-Rescue read all of ${esc(st.drive.name)} in ${clock(st.elapsed)} and found nothing it can bring back. Nothing on it was changed.`;
  }
  const counts = GROUP_LABEL.filter(([g]) => st.counts[g] > 0)
    .map(([g, label]) => `<li><span class="n">${st.counts[g].toLocaleString()}</span><span class="l">${label}</span></li>`).join("");
  const latest = st.latest.map((f) => `<li><span class="fname">${esc(f.name)}</span><span class="fsize">${formatSize(f.size_bytes)}</span></li>`).join("");
  const empty = st.done && !failed && !st.stopped && !st.total && st.code !== "card_gone";
  const why = empty
    ? `<div class="why"><h2 class="sub">Why nothing came back</h2><ul>
        <li>New photos or videos recorded after the loss can cover the old ones.</li>
        <li>Some cameras have a full or low-level format that wipes every part of the card. Files after that can't come back.</li>
        <li>Phones and some cameras encrypt the card, so its files can't be read on another device.</li>
      </ul></div>`
    : "";
  const bigCard = !st.done && !st.waiting && st.drive.size_bytes > 64e9
    ? `<p class="calm">A ${formatSize(st.drive.size_bytes)} card takes a while to read, often an hour or more. You can keep using your computer; leave the card in.</p>`
    : "";
  const footText = st.done
    ? (st.total ? "Your files are waiting in a safe folder on this computer." : "Nothing on the card was changed.")
    : st.waiting ? "" : "You can keep working. Don't remove the card.";
  const actions = st.done
    ? `<div class="actions">${failed ? `<button class="ghost" id="report-scan">Report this problem</button>` : ""}<button class="ghost" id="back">${st.total ? "Scan another drive" : "Back to drives"}</button>${
        st.total ? `<button class="primary" id="review">Review and recover</button>` : `<button class="primary" id="again">Scan again</button>`}</div>`
    : st.waiting ? "" : `<button class="ghost" id="stop" ${st.stopping ? "disabled" : ""}>${st.stopping ? "Stopping…" : "Stop scan"}</button>`;

  app.innerHTML = `${header(theme)}
  <main class="scan">
    <p class="crumb">${esc(KIND_LABEL[st.drive.kind])} · ${esc(st.drive.name)}</p>
    <h1 aria-live="polite">${title}</h1>
    <p class="lead">${sub}</p>
    ${st.done ? "" : `<div class="bar-track" role="progressbar" aria-label="Scanning" aria-valuetext="${st.total} files found"><div class="bar-glow" style="animation-delay:-${((Date.now() % 1800) / 1000).toFixed(2)}s"></div></div>`}
    ${st.waiting ? "" : `<div class="stats">
      <div class="big"><span class="n">${st.total.toLocaleString()}</span><span class="l">files found</span></div>
      <div class="big"><span class="n">${formatSize(st.bytes, "0 MB")}</span><span class="l">in total</span></div>
      <div class="big"><span class="n">${clock(st.elapsed)}</span><span class="l">time</span></div>
    </div>`}
    ${bigCard}
    ${counts ? `<ul class="groups" aria-label="Found by type">${counts}</ul>` : ""}
    ${latest ? `<h2 class="sub">${st.done ? "Last files found" : "Just found"}</h2><ul class="latest">${latest}</ul>` : ""}
    ${why}
  </main>
  <footer class="bar">
    <p class="bar-text">${footText}</p>
    ${actions}
  </footer>`;

  app.querySelector("#stop")?.addEventListener("click", async () => {
    if (!st.id) return;
    st.stopping = true;
    renderScan(st);
    await stopScan(st.id);
  });
  app.querySelector("#back")?.addEventListener("click", () => { scan = null; render(); refresh(); });
  app.querySelector("#again")?.addEventListener("click", () => { scan = null; begin(st.drive); });
  app.querySelector("#report-scan")?.addEventListener("click", () => { reportProblem(); });
  app.querySelector("#review")?.addEventListener("click", () => {
    const theme = prefersLight.matches ? "light" : "dark";
    reviewing = true;
    showReview({
      app, header: () => header(theme), drive: st.drive, scanId: st.id || "", files: st.files,
      onFinished: () => { reviewing = false; scan = null; selected = null; drives = []; render(); refresh(); },
    });
  });
}

let accessPoll: number | undefined;
function renderAccess(a: { drive: Drive; blocked: boolean }): void {
  const theme = prefersLight.matches ? "light" : "dark";
  app.innerHTML = `${header(theme)}
  <main class="scan access">
    <p class="crumb">${esc(KIND_LABEL[a.drive.kind])} · ${esc(a.drive.name)}</p>
    <h1>${a.blocked ? "Your Mac blocked G-Rescue from reading the card" : "One setting before G-Rescue can read your card"}</h1>
    <p class="lead">macOS only lets an app read a whole memory card, byte by byte, after you allow it. You do this once.</p>
    <ol class="steps">
      <li><strong>Press Open Privacy &amp; Security</strong> below.</li>
      <li>In <strong>Full Disk Access</strong>, turn on <strong>G-Rescue</strong>. If it isn't in the list, press <strong>+</strong>, open <strong>Applications</strong> and choose <strong>G-Rescue</strong>.</li>
      <li>If your Mac asks, press <strong>Quit &amp; Reopen</strong>, then pick your card again.</li>
    </ol>
    ${a.blocked ? `<p class="calm"><strong>Already on?</strong> Turn G-Rescue off and on again in the list, then press Try again. This is needed after each new version of G-Rescue.</p>` : ""}
    <p class="calm">G-Rescue still only reads the card. Nothing on it is changed, and your files never leave this computer.</p>
  </main>
  <footer class="bar">
    <p class="bar-text" aria-live="polite">Waiting for the setting…</p>
    <div class="actions">
      ${a.blocked ? `<button class="ghost" id="report-access">Report this problem</button>` : ""}
      <button class="ghost" id="access-back">Back</button>
      ${a.blocked ? `<button class="ghost" id="access-retry">Try again</button>` : ""}
      <button class="primary" id="open-settings">Open Privacy &amp; Security</button>
    </div>
  </footer>`;
  try { localStorage.setItem(PENDING, a.drive.device_path); } catch { /* private mode */ }
  app.querySelector("#open-settings")!.addEventListener("click", () => { openDiskAccessSettings(); });
  app.querySelector("#report-access")?.addEventListener("click", () => { reportProblem(); });
  app.querySelector("#access-back")!.addEventListener("click", () => { window.clearInterval(accessPoll); access = null; render(); refresh(); });
  app.querySelector("#access-retry")?.addEventListener("click", () => { window.clearInterval(accessPoll); const d = a.drive; access = null; begin(d, true); });
  window.clearInterval(accessPoll);
  if (!a.blocked) {
    // The moment the switch is on, carry on by itself.
    let checking = false;
    accessPoll = window.setInterval(async () => {
      if (access !== a) return window.clearInterval(accessPoll);
      if (checking) return;
      checking = true;
      const ok = await hasDiskAccess().finally(() => { checking = false; });
      if (ok && access === a) {
        window.clearInterval(accessPoll);
        access = null;
        begin(a.drive);
      }
    }, 2000);
  }
}

let ticker: number | undefined;
let starting = false;
async function begin(drive: Drive, skipCheck = false): Promise<void> {
  // One scan at a time: a second press, or the setup screen noticing the
  // setting while a scan is starting, must not start the same card twice.
  if (starting || (scan && !scan.done)) return;
  starting = true;
  try { await beginScan(drive, skipCheck); } finally { starting = false; }
}

async function beginScan(drive: Drive, skipCheck: boolean): Promise<void> {
  accessOnNote = false;
  if (isMac && !skipCheck && !(await hasDiskAccess())) {
    access = { drive, blocked: false };
    return renderAccess(access);
  }
  try { localStorage.removeItem(PENDING); } catch { /* private mode */ }
  const counts = Object.fromEntries(GROUP_LABEL.map(([g]) => [g, 0])) as Record<Group, number>;
  const st: ScanState = { drive, id: null, stage: "quick_scan", counts, total: 0, bytes: 0, latest: [], files: [], elapsed: 0, done: false, stopped: false, stopping: false, error: null, code: null, waiting: true };
  scan = st;
  renderScan(st);
  let started = Date.now();
  let pending = false;
  const redraw = () => { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; if (scan === st) renderScan(st); }); } };
  window.clearInterval(ticker);
  const finish = () => {
    window.clearInterval(ticker);
    // A scan that found nothing leaves nothing behind on this computer.
    if (!st.total && st.id) discardScan(st.id);
  };
  const onEvent = (e: ScanEvent) => {
    switch (e.type) {
      case "stage": st.stage = e.stage; break;
      case "found":
        st.total++; st.bytes += e.file.size_bytes; st.counts[e.file.group]++;
        st.latest = [e.file, ...st.latest].slice(0, 6);
        st.files.push(e.file);
        break;
      case "error": st.error = e.message; st.code = e.code ?? null; noteProblem(e.code ? `${e.code}: ${e.message}` : e.message); break;
      case "done":
        st.done = true; st.stopped = e.stopped; st.waiting = false;
        st.elapsed = Math.max(st.elapsed, e.elapsed_secs);
        if (tooFast(st)) noteProblem(`scan ended after ${st.elapsed}s on a ${st.drive.size_bytes} byte drive`);
        track(st.error || tooFast(st) ? "scan_failed" : "scan_done", st.total, st.bytes);
        finish();
        break;
    }
    redraw();
  };
  try {
    st.id = await startScan(drive, onEvent);
    // The clock starts once the password is given and the card is being read.
    st.waiting = false;
    started = Date.now();
    ticker = window.setInterval(() => { if (!st.done) { st.elapsed = Math.floor((Date.now() - started) / 1000); redraw(); } }, 1000);
    redraw();
  } catch (err) {
    st.error = String(err);
    st.waiting = false;
    noteProblem(st.error);
    const declined = /Permission wasn't given/i.test(st.error);
    if (!declined) track("scan_failed");
    st.done = true;
    finish();
    if (declined) { scan = null; error = st.error; render(); return; }
    renderScan(st);
  }
}

async function refresh(): Promise<void> {
  try {
    const next = await listDrives();
    error = null;
    if (JSON.stringify(next) !== JSON.stringify(drives)) {
      drives = next;
      let pendingDrive: string | null = null;
      try { pendingDrive = localStorage.getItem(PENDING); } catch { /* private mode */ }
      if (pendingDrive && !selected && drives.some((d) => d.device_path === pendingDrive) && (await hasDiskAccess())) {
        selected = pendingDrive;
        accessOnNote = true;
        try { localStorage.removeItem(PENDING); } catch { /* private mode */ }
      }
      if (selected && !drives.some((d) => d.device_path === selected)) selected = null;
      render();
    }
  } catch (e) {
    error = `G-Rescue couldn't list the drives: ${String(e)}`;
    noteProblem(error);
    render();
  }
}

prefersLight.addEventListener("change", render);
currentAccount().then((a) => {
  account = a;
  if (a) track("app_open");
  render();
  refresh();
});
// Once per launch: is there a newer G-Rescue?
checkUpdate().then((u) => { if (u) { update = u; if (!scan) render(); } });
// New cards appear by themselves: check again every few seconds.
setInterval(() => { if (!scan && !access && account) refresh(); }, 3000);
