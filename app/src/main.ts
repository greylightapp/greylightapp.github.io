import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/sora/400.css";
import "@fontsource/sora/600.css";
import "./styles.css";

import { mark } from "./logo";
import { DRIVE_ICON, REFRESH, WARN } from "./icons";
import { Drive, KIND_LABEL, formatSize, listDrives } from "./drives";

const app = document.querySelector<HTMLDivElement>("#app")!;
const prefersLight = window.matchMedia("(prefers-color-scheme: light)");

let drives: Drive[] = [];
let selected: string | null = null;
let error: string | null = null;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function driveDetails(d: Drive): string {
  const parts: string[] = [formatSize(d.size_bytes)];
  const v = d.volumes.find((x) => x.label || x.file_system);
  if (v?.label) parts.push(v.label);
  if (v?.file_system) parts.push(v.file_system);
  if (d.volumes.length === 0) parts.push("No readable format");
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

function render(): void {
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
    <button class="ghost" id="refresh" aria-label="Look for drives again">${REFRESH}<span>Refresh</span></button>
  </header>
  <main>
    <section class="intro">
      <h1>Where were your files?</h1>
      <p class="lead">Pick the card or drive you lost files from. G-Rescue only reads it and never writes to it.</p>
      <p class="calm"><strong>Stop using the card.</strong> Don't take new photos or format it again: every new file can cover what you lost.</p>
    </section>
    ${error ? `<p class="note warn" role="alert">${WARN}<span>${esc(error)}</span></p>` : ""}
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
  app.querySelector("#scan")!.addEventListener("click", () => {
    // Week 2: starts the quick scan, then the deep scan.
    alert("Scanning arrives in week 2 of the build.");
  });
}

async function refresh(): Promise<void> {
  try {
    const next = await listDrives();
    error = null;
    if (JSON.stringify(next) !== JSON.stringify(drives)) {
      drives = next;
      if (selected && !drives.some((d) => d.device_path === selected)) selected = null;
      render();
    }
  } catch (e) {
    error = `G-Rescue couldn't list the drives: ${String(e)}`;
    render();
  }
}

prefersLight.addEventListener("change", render);
render();
refresh();
// New cards appear by themselves: check again every few seconds.
setInterval(refresh, 3000);
