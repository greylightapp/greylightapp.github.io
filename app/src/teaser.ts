// "Greylight — coming soon": the next app from the makers of G-Rescue.
// A photo that starts grey; a beam of light sweeps across and develops it
// into colour (grey → light, the name). People can drag the beam themselves.
import { openLink } from "./support";

const GREYLIGHT_URL = "https://greylightapp.github.io";

function scene(id: string): string {
  return `<svg viewBox="0 0 400 240" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
    <linearGradient id="sky${id}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2b1f5c"/><stop offset=".45" stop-color="#c2456b"/><stop offset=".75" stop-color="#f39a5b"/><stop offset="1" stop-color="#ffd38a"/>
    </linearGradient>
    <radialGradient id="sun${id}" cx="250" cy="128" r="70" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#fff6d6"/><stop offset=".25" stop-color="#ffd27a"/><stop offset="1" stop-color="#ffd27a" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="sea${id}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#f0a067"/><stop offset=".5" stop-color="#8e3d6b"/><stop offset="1" stop-color="#1c1640"/>
    </linearGradient>
  </defs>
  <rect width="400" height="240" fill="url(#sky${id})"/>
  <circle cx="250" cy="128" r="70" fill="url(#sun${id})"/>
  <circle cx="250" cy="128" r="22" fill="#fff3cf"/>
  <path d="M0 150 L60 96 L104 128 L160 70 L214 132 L262 110 L318 140 L366 100 L400 124 L400 160 L0 160Z" fill="#4a2a64"/>
  <path d="M0 160 L48 128 L96 150 L150 116 L206 152 L270 132 L330 156 L400 138 L400 166 L0 166Z" fill="#2d1c4a"/>
  <rect y="160" width="400" height="80" fill="url(#sea${id})"/>
  <g fill="#fff3cf" opacity=".7"><rect x="232" y="170" width="36" height="3" rx="1.5"/><rect x="240" y="180" width="20" height="2" rx="1"/><rect x="244" y="190" width="12" height="2" rx="1"/></g>
  <g fill="#120e24"><circle cx="96" cy="186" r="6"/><path d="M88 194h16l4 30h-24z"/><rect x="102" y="186" width="12" height="8" rx="2"/></g>
</svg>`;
}

let n = 0;

/** The teaser card. `kind` picks the words: while a scan runs, or after files came back. */
export function greylightTeaser(kind: "wait" | "after" | "popup"): string {
  const id = `gl${n++}`;
  const words = {
    wait: ["While you wait", "Your photos are coming back. Next, make them shine."],
    after: ["What's next", "Your files are back. Give them the edit they deserve."],
    popup: ["From the makers of G-Rescue", "One app to edit RAW photos, design and illustrate."],
  }[kind];
  return `<section class="gl gl-${kind}" data-gl="${id}" aria-label="Greylight, coming soon">
    <div class="gl-photo" data-gl-photo>
      <div class="gl-layer gl-grey">${scene(id + "a")}</div>
      <div class="gl-layer gl-colour">${scene(id + "b")}</div>
      <div class="gl-beam"><i></i></div>
      <span class="gl-hint">Drag to develop</span>
    </div>
    <div class="gl-text">
      <p class="gl-eyebrow">${words[0]}</p>
      <h3 class="gl-name"><span class="gl-grey-word">Grey</span><span class="gl-light-word">light</span> <em>Coming soon</em></h3>
      <p class="gl-line">${words[1]} Photo editing, graphic design and illustration in one free app.</p>
      <div class="gl-actions"><button class="ghost small gl-more" type="button">See Greylight</button>${kind === "popup" ? "" : `<button class="gl-close" type="button" aria-label="Hide Greylight">Hide</button>`}</div>
    </div>
  </section>`;
}

const hidden = new Set<string>();
const starters = new WeakMap<Element, () => void>();

/** Brings every teaser on the page to life: the beam sweeps by itself until someone drags it.
 *  A card moved into a freshly drawn screen keeps its place; call this again to wake it. */
export function bindTeasers(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>(".gl").forEach((card) => {
    const kind = [...card.classList].find((c) => c.startsWith("gl-") && c !== "gl") || "";
    if (hidden.has(kind)) { card.remove(); return; }
    const again = starters.get(card);
    if (again) { again(); return; }
    const photo = card.querySelector<HTMLElement>("[data-gl-photo]")!;
    let manual = false;
    let running = false;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const set = (x: number) => photo.style.setProperty("--x", `${Math.max(0, Math.min(100, x))}%`);
    set(reduce ? 62 : 0);
    // A slow develop, a pause in full colour, then back to grey, timed off the clock.
    const tick = () => {
      if (!card.isConnected) { running = false; return; }
      if (!manual) {
        const t = (performance.now() / 1000) % 7;
        set(t < 3 ? ease(t / 3) * 100 : t < 4.6 ? 100 : t < 6.2 ? (1 - ease((t - 4.6) / 1.6)) * 100 : 0);
      }
      requestAnimationFrame(tick);
    };
    const start = () => { if (!reduce && !running) { running = true; tick(); } };
    starters.set(card, start);
    start();
    const move = (e: PointerEvent) => {
      const r = photo.getBoundingClientRect();
      set(((e.clientX - r.left) / r.width) * 100);
    };
    photo.addEventListener("pointerdown", (e) => { manual = true; photo.classList.add("dragging"); photo.setPointerCapture(e.pointerId); move(e); });
    photo.addEventListener("pointermove", (e) => { if (photo.classList.contains("dragging")) move(e); });
    photo.addEventListener("pointerup", () => photo.classList.remove("dragging"));
    photo.addEventListener("pointerenter", () => { manual = true; });
    photo.addEventListener("pointerleave", () => { if (!photo.classList.contains("dragging")) manual = false; });
    card.querySelector(".gl-more")?.addEventListener("click", () => openLink(GREYLIGHT_URL));
    card.querySelector(".gl-close")?.addEventListener("click", () => {
      hidden.add(kind);
      card.classList.add("gl-leaving");
      setTimeout(() => card.remove(), 300);
    });
  });
}

function ease(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** A pop-up with the teaser, opened from the "Greylight · soon" chip in the header. */
export function openTeaserPopup(): void {
  if (document.querySelector(".gl-modal")) return;
  const back = document.createElement("div");
  back.className = "gl-modal";
  back.innerHTML = `<div class="gl-dialog" role="dialog" aria-modal="true" aria-label="Greylight, coming soon">
    <button class="gl-x" type="button" aria-label="Close">×</button>
    ${greylightTeaser("popup")}
  </div>`;
  document.body.appendChild(back);
  bindTeasers(back);
  const close = () => { back.classList.add("closing"); setTimeout(() => back.remove(), 250); };
  back.addEventListener("click", (e) => { if (e.target === back) close(); });
  back.querySelector(".gl-x")!.addEventListener("click", close);
  document.addEventListener("keydown", function esc(e) { if (e.key === "Escape") { close(); document.removeEventListener("keydown", esc); } });
}
