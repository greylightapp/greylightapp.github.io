// The four steps every recovery goes through, shown at the top of each screen.
const STEPS = ["What to recover", "Where it was", "Search", "Recover"];
export function stepper(now: number): string {
  return `<ol class="stepper" aria-label="Step ${now} of 4">${STEPS.map((t, i) =>
    `<li class="${i + 1 < now ? "done" : i + 1 === now ? "now" : ""}"><span class="dot">${i + 1 < now ? "✓" : i + 1}</span><span class="st-label">${t}</span></li>`).join("")}</ol>`;
}
