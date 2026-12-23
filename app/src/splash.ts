// The opening animation: the G draws itself from grey into light, its point
// of light pops, the name rises, then the whole screen opens up into the app.

const reduce = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function showSplash(ready: Promise<unknown>): Promise<void> {
  const light = window.matchMedia("(prefers-color-scheme: light)").matches;
  const stops = light
    ? '<stop offset="0" stop-color="#B4B4BA"/><stop offset="0.5" stop-color="#6A6A70"/><stop offset="1" stop-color="#141416"/>'
    : '<stop offset="0" stop-color="#4A4A50"/><stop offset="0.55" stop-color="#A9A9AF"/><stop offset="1" stop-color="#F4F4F6"/>';
  const el = document.createElement("div");
  el.className = "splash";
  el.setAttribute("role", "status");
  el.setAttribute("aria-label", "Opening G-Rescue by Greylight");
  el.innerHTML = `
    <div class="splash-card">
      <svg class="splash-mark" viewBox="0 0 200 200" width="132" height="132" aria-hidden="true">
        <defs>
          <linearGradient id="spg" x1="30" y1="40" x2="170" y2="150" gradientUnits="userSpaceOnUse">${stops}</linearGradient>
          <radialGradient id="spw" cx="104" cy="100" r="44" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="${light ? "#141416" : "#fff"}" stop-opacity=".55"/><stop offset="1" stop-color="${light ? "#141416" : "#fff"}" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <circle class="sp-glow" cx="104" cy="100" r="44" fill="url(#spw)"/>
        <path class="sp-g" pathLength="1" d="M141.49 53.93 A62 62 0 1 0 162 100 L108 100" fill="none" stroke="url(#spg)" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/>
        <circle class="sp-dot" cx="104" cy="100" r="9" fill="${light ? "#141416" : "#fff"}"/>
        <circle class="sp-ring" cx="104" cy="100" r="16" fill="none" stroke="${light ? "#141416" : "#fff"}" stroke-width="2"/>
      </svg>
      <div class="splash-name" aria-hidden="true">${"G-Rescue".split("").map((c, i) => `<span style="--i:${i}">${c}</span>`).join("")}</div>
      <p class="splash-by">by Greylight</p>
      <p class="splash-tag">Deleted isn't gone.</p>
      <div class="splash-load"><i></i></div>
    </div>`;
  document.body.appendChild(el);
  document.body.classList.add("opening");
  const minTime = new Promise((r) => setTimeout(r, reduce() ? 300 : 1900));
  return Promise.all([minTime, ready.catch(() => {})]).then(
    () =>
      new Promise<void>((done) => {
        el.classList.add("out");
        document.body.classList.remove("opening");
        document.body.classList.add("opened");
        setTimeout(() => {
          el.remove();
          document.body.classList.remove("opened");
          done();
        }, reduce() ? 150 : 650);
      }),
  );
}
