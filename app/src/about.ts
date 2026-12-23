// About G-Rescue by Greylight: who made it, the version, and where to find help.
import { mark } from "./logo";
import { inApp } from "./drives";
import { openLink } from "./support";

export const OWNER = "Taha Kota";
export const ABOUT_BTN = `<button class="ghost about-btn" id="about-btn" type="button" aria-label="About G-Rescue">About</button>`;

async function appVersion(): Promise<string> {
  if (!inApp) return "2.1.0";
  try {
    const { getVersion } = await import("@tauri-apps/api/app");
    return await getVersion();
  } catch { return ""; }
}

export async function openAbout(): Promise<void> {
  if (document.querySelector(".about-modal")) return;
  const light = matchMedia("(prefers-color-scheme: light)").matches;
  const version = await appVersion();
  const back = document.createElement("div");
  back.className = "gl-modal about-modal";
  back.innerHTML = `<div class="gl-dialog about-dialog" role="dialog" aria-modal="true" aria-labelledby="about-title">
    <button class="gl-x" type="button" aria-label="Close">×</button>
    <div class="about-head">
      ${mark(72, light ? "light" : "dark")}
      <div>
        <h2 id="about-title">G-Rescue <span>by Greylight</span></h2>
        <p class="about-ver">${version ? `Version ${version}` : ""}</p>
      </div>
    </div>
    <p class="about-lead">Free data recovery for photographers, videographers and designers.</p>
    <dl class="about-facts">
      <div><dt>Created by</dt><dd>${OWNER}</dd></div>
      <div><dt>Owner</dt><dd>${OWNER}</dd></div>
      <div><dt>Published by</dt><dd>Greylight</dd></div>
      <div><dt>Your files</dt><dd>Never leave this computer</dd></div>
    </dl>
    <p class="about-credit"><span class="sig">${OWNER}</span><span>Photographer, videographer and designer · creator of G-Rescue</span></p>
    <div class="about-links">
      <button class="ghost small" data-href="https://g-rescue.web.app">Website</button>
      <button class="ghost small" data-href="https://g-rescue.web.app/recover">How to recover</button>
      <button class="ghost small" data-href="https://g-rescue.web.app/privacy">Privacy</button>
      <button class="ghost small" data-href="mailto:greylightcompany53@gmail.com?subject=G-Rescue">Contact</button>
    </div>
    <p class="about-fine">© 2026 ${OWNER}. G-Rescue by Greylight is free and open source (GPL-3.0-or-later). It uses PhotoRec and The Sleuth Kit.</p>
  </div>`;
  document.body.appendChild(back);
  const close = () => { back.classList.add("closing"); setTimeout(() => back.remove(), 250); };
  back.addEventListener("click", (e) => { if (e.target === back) close(); });
  back.querySelector(".gl-x")!.addEventListener("click", close);
  back.querySelectorAll<HTMLButtonElement>("[data-href]").forEach((b) => b.addEventListener("click", () => openLink(b.dataset.href!)));
  document.addEventListener("keydown", function esc(e) { if (e.key === "Escape") { close(); document.removeEventListener("keydown", esc); } });
  (back.querySelector(".gl-x") as HTMLElement).focus();
}
