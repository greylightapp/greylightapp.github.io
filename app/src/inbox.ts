// "News from Greylight": announcements sent from the admin site, plus new
// G-Rescue versions. A bell in the header with an unread count, a list,
// a pop-up for important ones, and a system notification for anything new.
import { inApp } from "./drives";
import { openLink, type Update } from "./support";

export interface News { id: string; title: string; body: string; link: string; kind: string; important: boolean; at: number }

const READ_KEY = "grescue.news.readAt";      // everything at or before this time is read
const SEEN_KEY = "grescue.news.notified";    // ids already announced with a notification
const POPPED_KEY = "grescue.news.popped";     // important ids already shown as a pop-up

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string): void { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

let items: News[] = [];
let update: Update | null = null;
let onUpdateClick: (() => void) | null = null;

function readAt(): number {
  const v = Number(store.get(READ_KEY));
  if (v) return v;
  // First time: show the last two weeks of news as new.
  const start = Date.now() - 14 * 864e5;
  store.set(READ_KEY, String(start));
  return start;
}

export function unreadCount(): number {
  const r = readAt();
  return items.filter((n) => n.at > r).length + (update ? 1 : 0);
}

const BELL = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10.3 20a1.9 1.9 0 0 0 3.4 0"/></svg>`;

/** The bell button for the header; its badge is kept current by refreshBadges(). */
export function inboxBtn(): string {
  const n = unreadCount();
  return `<button class="ghost inbox-btn${n ? " has" : ""}" id="inbox-btn" type="button" aria-label="News from Greylight${n ? `, ${n} new` : ""}">${BELL}<span class="badge"${n ? "" : " hidden"}>${n > 9 ? "9+" : n}</span></button>`;
}

export function refreshBadges(): void {
  const n = unreadCount();
  document.querySelectorAll<HTMLButtonElement>(".inbox-btn").forEach((b) => {
    b.classList.toggle("has", n > 0);
    b.setAttribute("aria-label", `News from Greylight${n ? `, ${n} new` : ""}`);
    const badge = b.querySelector<HTMLElement>(".badge")!;
    badge.hidden = !n; badge.textContent = n > 9 ? "9+" : String(n);
  });
}

// ------------------------------------------------------------------ system notifications
let permission: boolean | null = null;
export async function notify(title: string, body: string): Promise<void> {
  if (!inApp) return;
  try {
    const n = await import("@tauri-apps/plugin-notification");
    if (permission === null) permission = (await n.isPermissionGranted()) || (await n.requestPermission()) === "granted";
    if (permission) n.sendNotification({ title, body });
  } catch { /* notifications switched off */ }
}

async function fetchNews(): Promise<News[]> {
  if (!inApp) {
    if (!location.search.includes("demo-news")) return [];
    const now = Date.now();
    return [
      { id: "d1", title: "Greylight is coming", body: "Our all-in-one photo, design and illustration app for creators. Follow @greylight for the first look.", link: "https://g-rescue.web.app/", kind: "greylight", important: true, at: now - 36e5 },
      { id: "d2", title: "Tip: stop using the card", body: "Every new photo can cover a lost one. Scan first, shoot later.", link: "", kind: "tip", important: false, at: now - 3 * 864e5 },
    ];
  }
  try { const { invoke } = await import("@tauri-apps/api/core"); return await invoke<News[]>("news"); } catch { return []; }
}

/** Tells the user a new version is ready, as a system notification. Called once
 *  each time G-Rescue opens (and once more if a newer version appears while it's open). */
export function notifyUpdate(u: Update): void {
  notify(`G-Rescue ${u.version} is ready`, `${u.notes || "Fixes and improvements."} Press Update now: it takes under a minute.`);
}

/** Gets the latest news (and the update, if any), announces what is new, and
 *  returns the important unread message to show as a pop-up, if there is one. */
export async function refreshInbox(u: Update | null, openUpdatePop: () => void): Promise<News | null> {
  update = u; onUpdateClick = openUpdatePop;
  const fresh = await fetchNews();
  if (fresh.length || !items.length) items = fresh;
  const seen = new Set((store.get(SEEN_KEY) || "").split(",").filter(Boolean));
  const r = readAt();
  const firstRun = !store.get(SEEN_KEY);
  for (const n of items) {
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    if (!firstRun && n.at > r) notify(n.title, n.body || "Open G-Rescue to read it.");
  }
  store.set(SEEN_KEY, [...seen].slice(-200).join(",") || "-");
  refreshBadges();
  const popped = (store.get(POPPED_KEY) || "").split(",");
  return items.find((n) => n.important && n.at > r && !popped.includes(n.id)) ?? null;
}

const KIND: Record<string, [string, string]> = {
  update: ["Update", "⬆️"], news: ["News", "📣"], greylight: ["Greylight", "✨"], tip: ["Tip", "💡"],
};

function itemHtml(n: News, unread: boolean): string {
  const [label, icon] = KIND[n.kind] || KIND.news;
  const when = new Date(n.at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return `<article class="ib-item${unread ? " unread" : ""}"><span class="ib-ico" aria-hidden="true">${icon}</span><div>
    <p class="ib-meta"><span>${label}</span> · ${esc(when)}${unread ? ' <b class="ib-new">New</b>' : ""}</p>
    <h3>${esc(n.title)}</h3>${n.body ? `<p class="ib-body">${esc(n.body)}</p>` : ""}
    ${n.link ? `<button class="ghost small ib-link" data-link="${esc(n.link)}" type="button">Open</button>` : ""}</div></article>`;
}

/** The list of messages. Opening it marks everything as read. */
export function openInbox(): void {
  if (document.querySelector(".ib-modal")) return;
  const r = readAt();
  const back = document.createElement("div");
  back.className = "gl-modal ib-modal";
  back.innerHTML = `<div class="gl-dialog ib-dialog" role="dialog" aria-modal="true" aria-labelledby="ib-title">
    <button class="gl-x" type="button" aria-label="Close">×</button>
    <div class="ib-top"><span class="ib-bell" aria-hidden="true">${BELL}</span><div><h2 id="ib-title">News from Greylight</h2><p>Updates, new features and what we're building next.</p></div></div>
    <div class="ib-list">
      ${update ? `<article class="ib-item unread ib-update"><span class="ib-ico" aria-hidden="true">⬆️</span><div><p class="ib-meta"><span>Update</span> · ready now <b class="ib-new">New</b></p><h3>G-Rescue ${esc(update.version)} is ready</h3><p class="ib-body">${esc(update.notes || "Fixes and improvements.")}</p><button class="primary small" id="ib-update" type="button">Update now</button></div></article>` : ""}
      ${items.map((n) => itemHtml(n, n.at > r)).join("")}
      ${!update && !items.length ? `<div class="ib-empty"><p>You're all caught up.</p><span>New versions and news from Greylight will show up here, and you'll get a notification.</span></div>` : ""}
    </div>
  </div>`;
  document.body.appendChild(back);
  store.set(READ_KEY, String(Math.max(Date.now(), ...items.map((n) => n.at))));
  refreshBadges();
  const close = () => { document.removeEventListener("keydown", onKey); back.classList.add("closing"); setTimeout(() => back.remove(), 250); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  back.addEventListener("click", (e) => { if (e.target === back) close(); });
  back.querySelector(".gl-x")!.addEventListener("click", close);
  back.querySelector("#ib-update")?.addEventListener("click", () => { close(); setTimeout(() => onUpdateClick?.(), 260); });
  back.querySelectorAll<HTMLButtonElement>(".ib-link").forEach((b) => b.addEventListener("click", () => openLink(b.dataset.link!)));
}

/** A pop-up for one important message. */
export function openNewsPop(n: News): void {
  if (document.querySelector(".gl-modal")) return;
  const [label, icon] = KIND[n.kind] || KIND.news;
  const back = document.createElement("div");
  back.className = "gl-modal np-modal";
  back.innerHTML = `<div class="gl-dialog np-dialog" role="dialog" aria-modal="true" aria-labelledby="np-title">
    <button class="gl-x" type="button" aria-label="Close">×</button>
    <div class="np-ico" aria-hidden="true">${icon}</div>
    <p class="up-badge">${esc(label)} from Greylight</p>
    <h2 id="np-title">${esc(n.title)}</h2>
    ${n.body ? `<p class="np-body">${esc(n.body)}</p>` : ""}
    <div class="up-actions"><button class="ghost" type="button" id="np-close">Close</button>${n.link ? `<button class="primary" type="button" id="np-open">Open</button>` : `<button class="primary" type="button" id="np-all">See all news</button>`}</div>
  </div>`;
  document.body.appendChild(back);
  const close = () => { document.removeEventListener("keydown", onKey); back.classList.add("closing"); setTimeout(() => back.remove(), 250); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  back.addEventListener("click", (e) => { if (e.target === back) close(); });
  back.querySelector(".gl-x")!.addEventListener("click", close);
  back.querySelector("#np-close")!.addEventListener("click", close);
  back.querySelector("#np-open")?.addEventListener("click", () => { openLink(n.link); close(); });
  back.querySelector("#np-all")?.addEventListener("click", () => { close(); setTimeout(openInbox, 260); });
  // Shown once as a pop-up is enough; it stays unread in the list until opened.
  store.set(POPPED_KEY, [...(store.get(POPPED_KEY) || "").split(",").filter(Boolean), n.id].slice(-100).join(","));
}
