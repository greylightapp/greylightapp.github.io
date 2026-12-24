// The Feedback button: ideas, problems and questions go straight to the
// "User reports" section of the G-Rescue admin website.
import { inApp } from "./drives";
import { lastProblemText, reportProblem } from "./support";

export type FeedbackKind = "suggestion" | "problem" | "question" | "other";

export const FEEDBACK_BTN = `<button class="ghost fb-btn" id="feedback-btn" type="button" aria-label="Send feedback"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1 1 21 12Z"/><path d="M8.5 11h.01M12 11h.01M15.5 11h.01"/></svg><span>Feedback</span></button>`;

const ic = (d: string) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

const KINDS: { id: FeedbackKind; title: string; sub: string; icon: string; placeholder: string }[] = [
  { id: "suggestion", title: "Idea", sub: "Something to add or improve", icon: ic('<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1.1 2l.1.7h4.8l.1-.7c.1-.8.5-1.5 1.1-2A6 6 0 0 0 12 3Z"/>'), placeholder: "What would make G-Rescue better for you?" },
  { id: "problem", title: "Problem", sub: "Something didn't work", icon: ic('<path d="M8 8V6a4 4 0 0 1 8 0v2"/><rect x="6" y="8" width="12" height="12" rx="6"/><path d="M12 12v4M3 13h3M18 13h3M4 8l2 2M20 8l-2 2M4 19l2-2M20 19l-2-2"/>'), placeholder: "What happened, and what were you doing? Which card or drive was it (for example: SanDisk 64 GB SD card)?" },
  { id: "question", title: "Question", sub: "Not sure how something works", icon: ic('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.2a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.2-2.5 3.9M12 17h.01"/>'), placeholder: "What would you like to know?" },
  { id: "other", title: "Something else", sub: "Praise, thoughts, anything", icon: ic('<path d="M12 20.5s-7.5-4.4-7.5-10A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.9c0 5.6-7.5 10-7.5 10Z"/>'), placeholder: "Tell us anything. We read every message." },
];
const MOODS = ["", "Not good", "Could be better", "It's okay", "Good", "Love it"];
const MAX = 4000;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

async function send(kind: FeedbackKind, message: string, rating: number, problem: string): Promise<void> {
  if (!inApp) { await new Promise((r) => setTimeout(r, 900)); return; }
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("send_feedback", { kind, message, rating: rating || null, problem: problem || null, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "" });
}

/** Opens the feedback window. `email` is shown on the thank-you screen. */
export function openFeedback(start: FeedbackKind | null = null, email = ""): void {
  if (document.querySelector(".fb-modal")) return;
  let kind: FeedbackKind | null = start;
  let rating = 0;
  const problem = lastProblemText();
  const back = document.createElement("div");
  back.className = "gl-modal fb-modal";
  back.innerHTML = `<div class="gl-dialog fb-dialog" role="dialog" aria-modal="true" aria-labelledby="fb-title">
    <button class="gl-x" type="button" aria-label="Close">×</button>
    <form class="fb-form" novalidate>
      <div class="fb-top">
        <span class="fb-bubble" aria-hidden="true"><i></i><i></i><i></i></span>
        <div><h2 id="fb-title">Tell us what you think</h2><p class="fb-lead">Ideas, problems or questions: the G-Rescue team reads every message.</p></div>
      </div>
      <p class="fb-label"><span class="fb-n">1</span>What's it about?</p>
      <div class="fb-kinds" role="radiogroup" aria-label="What's it about?">${KINDS.map((k, i) => `<button type="button" class="fb-kind" role="radio" aria-checked="false" data-kind="${k.id}" style="--i:${i}"><span class="fb-kicon">${k.icon}</span><span class="fb-ktitle">${k.title}</span><span class="fb-ksub">${k.sub}</span></button>`).join("")}</div>
      <p class="fb-label"><span class="fb-n">2</span>How do you like G-Rescue so far? <em>Optional</em></p>
      <div class="fb-rate"><div class="fb-stars" role="radiogroup" aria-label="Rating">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="fb-star" role="radio" aria-checked="false" data-n="${n}" aria-label="${n} of 5: ${MOODS[n]}"><svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.2 2.7 5.5 6 .9-4.35 4.25 1 6-5.35-2.8-5.35 2.8 1-6L3.3 9.6l6-.9Z"/></svg></button>`).join("")}</div><span class="fb-mood" aria-live="polite"></span></div>
      <label class="fb-label" for="fb-msg"><span class="fb-n">3</span>Your message</label>
      <div class="fb-box"><textarea id="fb-msg" rows="5" maxlength="${MAX}" placeholder="Pick what it's about first, then write here."></textarea><span class="fb-count">0 / ${MAX}</span></div>
      ${problem ? `<label class="fb-check" hidden><input type="checkbox" id="fb-problem" checked><span>Add the last error message the app showed, so we can fix it faster: <code>${esc(problem.slice(0, 90))}${problem.length > 90 ? "…" : ""}</code></span></label>` : ""}
      <p class="fb-privacy"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>Sent with your name, email, app version and computer type so we can reply. Never your files or file names.</p>
      <p class="fb-err" role="alert" hidden></p>
      <div class="fb-actions"><button type="button" class="ghost" id="fb-cancel">Cancel</button><button type="submit" class="primary" id="fb-send" disabled><span>Send feedback</span></button></div>
    </form>
    <div class="fb-thanks" hidden>
      <svg class="fb-tick" viewBox="0 0 80 80" width="88" height="88" aria-hidden="true"><circle cx="40" cy="40" r="34" pathLength="1"/><path d="M26 41l10 10 19-21" pathLength="1"/></svg>
      <h2>Thank you!</h2>
      <p class="fb-thx-text"></p>
      <button type="button" class="primary" id="fb-done">Done</button>
    </div>
  </div>`;
  document.body.appendChild(back);

  const $ = <T extends HTMLElement>(s: string) => back.querySelector(s) as T;
  const msg = $<HTMLTextAreaElement>("#fb-msg");
  const sendBtn = $<HTMLButtonElement>("#fb-send");
  const err = $<HTMLParagraphElement>(".fb-err");
  const ready = () => { sendBtn.disabled = !kind || msg.value.trim().length < 3; };

  const pickKind = (k: FeedbackKind) => {
    kind = k;
    back.querySelectorAll<HTMLButtonElement>(".fb-kind").forEach((b) => { const on = b.dataset.kind === k; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); });
    msg.placeholder = KINDS.find((x) => x.id === k)!.placeholder;
    const check = back.querySelector<HTMLElement>(".fb-check");
    if (check) check.hidden = k !== "problem";
    ready();
  };
  const setRating = (n: number) => {
    rating = rating === n ? 0 : n;
    back.querySelectorAll<HTMLButtonElement>(".fb-star").forEach((b) => { const v = Number(b.dataset.n); b.classList.toggle("on", v <= rating); b.setAttribute("aria-checked", String(v === rating)); });
    $<HTMLSpanElement>(".fb-mood").textContent = MOODS[rating];
  };
  back.querySelectorAll<HTMLButtonElement>(".fb-kind").forEach((b) => b.addEventListener("click", () => { pickKind(b.dataset.kind as FeedbackKind); msg.focus(); }));
  back.querySelectorAll<HTMLButtonElement>(".fb-star").forEach((b) => b.addEventListener("click", () => setRating(Number(b.dataset.n))));
  msg.addEventListener("input", () => { $<HTMLSpanElement>(".fb-count").textContent = `${msg.value.length} / ${MAX}`; ready(); });
  if (kind) pickKind(kind);

  const close = () => { document.removeEventListener("keydown", onKey); back.classList.add("closing"); setTimeout(() => back.remove(), 250); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  back.addEventListener("click", (e) => { if (e.target === back) close(); });
  $(".gl-x").addEventListener("click", close);
  $("#fb-cancel").addEventListener("click", close);
  $("#fb-done").addEventListener("click", close);

  $<HTMLFormElement>(".fb-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!kind || sendBtn.disabled) return;
    sendBtn.disabled = true;
    sendBtn.classList.add("busy");
    sendBtn.querySelector("span")!.textContent = "Sending…";
    err.hidden = true;
    const withProblem = kind === "problem" && back.querySelector<HTMLInputElement>("#fb-problem")?.checked ? problem : "";
    try {
      await send(kind, msg.value, rating, withProblem);
      $(".fb-form").hidden = true;
      $<HTMLParagraphElement>(".fb-thx-text").textContent = kind === "question" || kind === "problem"
        ? `Your message reached the G-Rescue team. We'll reply to ${email || "your email"} as soon as we can.`
        : "Your message reached the G-Rescue team. Ideas like yours shape the next version.";
      $(".fb-thanks").hidden = false;
      ($("#fb-done") as HTMLButtonElement).focus();
    } catch (x) {
      err.innerHTML = `${esc(String(x).replace(/^Error:\s*/, ""))} <a href="#" class="fb-mail">Send it by email instead</a>`;
      err.hidden = false;
      err.querySelector(".fb-mail")!.addEventListener("click", (ev) => { ev.preventDefault(); reportProblem(msg.value); });
      sendBtn.classList.remove("busy");
      sendBtn.querySelector("span")!.textContent = "Try again";
      ready();
    }
  });
  (kind ? msg : back.querySelector<HTMLElement>(".fb-kind")!).focus();
}
