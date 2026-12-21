// G-Rescue animated guides: a small "video" player made of real app screens,
// a moving pointer, clicks, zooms and captions, synced with a numbered step list.
// No video files, so it loads instantly and stays sharp at any size.

const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerp = (a, b, t) => a + (b - a) * t;
const fmt = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><rect x="6.5" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1" fill="currentColor"/></svg>',
  replay: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/></svg>',
  full: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  cursor: '<svg viewBox="0 0 24 24"><path d="M5 3l14 8.2-6.2 1.4 3.6 6.9-2.6 1.3-3.6-6.9L5 18z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/></svg>',
};

export class GuidePlayer {
  /**
   * @param {HTMLElement} root  element to build the player in
   * @param {{scenes: any[], steps: {title: string, body: string}[], stepsEl?: HTMLElement, label?: string}} opts
   */
  constructor(root, opts) {
    this.root = root;
    this.scenes = opts.scenes;
    this.steps = opts.steps;
    this.stepsEl = opts.stepsEl;
    this.starts = [];
    let t = 0;
    for (const s of this.scenes) { this.starts.push(t); t += s.dur; }
    this.total = t;
    this.time = 0;
    this.playing = false;
    this.sceneIndex = -1;
    this.build(opts.label || 'Guide');
    this.renderSteps();
    this.seek(0);
    this.observe();
  }

  build(label) {
    this.root.classList.add('gp');
    this.root.innerHTML = `
      <div class="gp-screen" role="img" aria-label="${label} animation">
        <div class="gp-cam"><div class="gp-scene"></div><div class="gp-cursor" aria-hidden="true">${ICON.cursor}<i class="gp-ring"></i></div></div>
        <div class="gp-caption" aria-live="polite"></div>
        <button class="gp-big" type="button" aria-label="Play">${ICON.play}</button>
      </div>
      <div class="gp-controls">
        <button class="gp-btn gp-play" type="button" aria-label="Play">${ICON.play}</button>
        <button class="gp-btn gp-replay" type="button" aria-label="Start again">${ICON.replay}</button>
        <div class="gp-bar" role="slider" aria-label="Position" tabindex="0"><div class="gp-ticks"></div><i class="gp-fill"></i></div>
        <span class="gp-time">0:00 / ${fmt(this.total)}</span>
        <button class="gp-btn gp-full" type="button" aria-label="Full screen">${ICON.full}</button>
      </div>`;
    this.cam = this.root.querySelector('.gp-cam');
    this.sceneEl = this.root.querySelector('.gp-scene');
    this.cursor = this.root.querySelector('.gp-cursor');
    this.caption = this.root.querySelector('.gp-caption');
    this.fill = this.root.querySelector('.gp-fill');
    this.timeEl = this.root.querySelector('.gp-time');
    this.playBtn = this.root.querySelector('.gp-play');
    this.big = this.root.querySelector('.gp-big');
    const bar = this.root.querySelector('.gp-bar');
    // one tick per step, so the bar shows chapters
    const ticks = this.root.querySelector('.gp-ticks');
    this.steps.forEach((_, i) => {
      const first = this.scenes.findIndex(s => s.step === i);
      if (first > 0) { const el = document.createElement('i'); el.style.left = `${this.starts[first] / this.total * 100}%`; ticks.appendChild(el); }
    });
    this.playBtn.onclick = () => this.toggle();
    this.big.onclick = () => this.play();
    this.root.querySelector('.gp-replay').onclick = () => { this.seek(0); this.play(); };
    this.root.querySelector('.gp-full').onclick = () => {
      const el = this.root;
      if (document.fullscreenElement) document.exitFullscreen(); else (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
    };
    this.root.querySelector('.gp-screen').addEventListener('click', e => { if (!e.target.closest('.gp-big')) this.toggle(); });
    const seekFromEvent = e => { const r = bar.getBoundingClientRect(); this.seek(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * this.total); };
    bar.addEventListener('pointerdown', e => { seekFromEvent(e); const move = ev => seekFromEvent(ev); bar.setPointerCapture(e.pointerId); bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', () => bar.removeEventListener('pointermove', move), { once: true }); });
    bar.addEventListener('keydown', e => { if (e.key === 'ArrowRight') this.seek(this.time + 5000); if (e.key === 'ArrowLeft') this.seek(this.time - 5000); });
  }

  renderSteps() {
    if (!this.stepsEl) return;
    this.stepsEl.innerHTML = this.steps.map((s, i) => `
      <li class="gs" data-i="${i}">
        <button type="button" class="gs-head"><span class="gs-n">${String(i + 1).padStart(2, '0')}</span><span class="gs-t">${s.title}</span><span class="gs-play" aria-hidden="true">${ICON.play}</span></button>
        <div class="gs-body">${s.body}</div>
      </li>`).join('');
    this.stepsEl.querySelectorAll('.gs-head').forEach(b => b.addEventListener('click', () => {
      const i = Number(b.parentElement.dataset.i);
      const first = this.scenes.findIndex(s => s.step === i);
      if (first >= 0) { this.seek(this.starts[first]); this.play(); this.root.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    }));
  }

  observe() {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !('IntersectionObserver' in window)) return;
    this.io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting && e.intersectionRatio > 0.55 && !this.userPaused && this.time < this.total) this.play();
      else if (!e.isIntersecting || e.intersectionRatio < 0.2) this.pause(true);
    }, { threshold: [0, 0.2, 0.55, 1] });
    this.io.observe(this.root);
  }

  toggle() { this.playing ? this.pause() : this.play(); }
  play() {
    if (this.time >= this.total) this.seek(0);
    this.playing = true; this.userPaused = false;
    this.root.classList.add('is-playing');
    this.playBtn.innerHTML = ICON.pause; this.playBtn.setAttribute('aria-label', 'Pause');
    this.last = performance.now();
    cancelAnimationFrame(this.raf);
    const tick = now => {
      if (!this.playing) return;
      this.time = Math.min(this.total, this.time + (now - this.last)); this.last = now;
      this.update();
      if (this.time >= this.total) { this.pause(true); this.root.classList.add('is-ended'); return; }
      this.raf = requestAnimationFrame(tick);
    };
    this.root.classList.remove('is-ended');
    this.raf = requestAnimationFrame(tick);
  }
  pause(auto) {
    this.playing = false; if (!auto) this.userPaused = true;
    cancelAnimationFrame(this.raf);
    this.root.classList.remove('is-playing');
    this.playBtn.innerHTML = ICON.play; this.playBtn.setAttribute('aria-label', 'Play');
  }
  seek(ms) {
    this.time = Math.max(0, Math.min(this.total, ms));
    this.sceneIndex = -1; // rebuild the scene without transitions
    this.root.classList.remove('is-ended');
    this.update(true);
  }

  enterScene(i, instant) {
    const s = this.scenes[i];
    this.sceneIndex = i;
    const frame = s.frame ? `gp-frame gp-frame-${s.frame}` : '';
    const content = s.img
      ? `<img src="${s.img}" alt="" draggable="false">`
      : (s.html || '');
    this.sceneEl.className = `gp-scene ${s.cls || ''}`;
    this.sceneEl.innerHTML = `<div class="${frame}">${s.frame ? `<div class="gp-chrome"><b></b><b></b><b></b><span>${s.title || ''}</span></div>` : ''}<div class="gp-content">${content}</div></div>` +
      (s.layers || []).map((l, k) => `<div class="gp-layer ${l.cls || ''}" data-k="${k}" style="${l.style || ''}">${l.html || ''}</div>`).join('');
    this.layerEls = [...this.sceneEl.querySelectorAll('.gp-layer')];
    this.clicked = new Set();
    if (instant) { this.root.classList.add('gp-instant'); requestAnimationFrame(() => requestAnimationFrame(() => this.root.classList.remove('gp-instant'))); }
    else { this.sceneEl.classList.add('gp-enter'); }
    this.caption.innerHTML = s.caption ? `<span>${s.caption}</span>` : '';
    this.caption.classList.toggle('on', !!s.caption);
    this.cursor.style.display = s.cursor ? '' : 'none';
    this.resolve(s);
    // step list
    if (this.stepsEl) this.stepsEl.querySelectorAll('.gs').forEach(el => {
      const n = Number(el.dataset.i);
      el.classList.toggle('active', n === s.step);
      el.classList.toggle('done', n < s.step);
    });
  }

  /** Turns "@name" targets into positions, measured from the scene's own elements. */
  resolve(s) {
    const needs = k => typeof k[1] === 'string';
    if (!(s.cursor || []).some(needs) && !(s.zoom || []).some(needs)) { s._cursor = s.cursor; s._zoom = s.zoom; return; }
    const screen = this.root.querySelector('.gp-screen');
    const prev = this.cam.style.transform;
    this.cam.style.transform = 'none';
    this.root.classList.add('gp-measure');
    const sr = screen.getBoundingClientRect();
    const at = name => {
      const el = this.sceneEl.querySelector(`[data-t="${name.slice(1)}"]`);
      if (!el || !sr.width) return [50, 50];
      const r = el.getBoundingClientRect();
      return [(r.left + r.width / 2 - sr.left) / sr.width * 100, (r.top + r.height / 2 - sr.top) / sr.height * 100];
    };
    const map = k => needs(k) ? (() => { const [x, y] = at(k[1]); return [k[0], x + (k[4] || 0), y + (k[5] || 0), k[3] ?? k[2]]; })() : k;
    s._cursor = s.cursor && s.cursor.map(k => { const m = map(k); return needs(k) ? [m[0], m[1], m[2], k[3]] : m; });
    s._zoom = s.zoom && s.zoom.map(k => { if (!needs(k)) return k; const [x, y] = at(k[1]); return [k[0], x, y, k[3]]; });
    this.root.classList.remove('gp-measure');
    this.cam.style.transform = prev;
  }

  update(instant) {
    let i = this.starts.findIndex((st, k) => this.time >= st && this.time < st + this.scenes[k].dur);
    if (i < 0) i = this.scenes.length - 1;
    if (i !== this.sceneIndex) this.enterScene(i, instant);
    const s = this.scenes[i];
    const t = this.time - this.starts[i];

    // camera zoom: keyframes [ms, x%, y%, scale]
    const z = s._zoom || s.zoom || [[0, 50, 50, 1]];
    const [zx, zy, zs] = interp(z, t);
    this.cam.style.transformOrigin = `${zx}% ${zy}%`;
    this.cam.style.transform = `scale(${zs})`;

    // pointer: keyframes [ms, x%, y%, click?]
    let cx = 50, cy = 50;
    if (s.cursor) {
      [cx, cy] = interp(s._cursor || s.cursor, t);
      this.cursor.style.left = `${cx}%`; this.cursor.style.top = `${cy}%`;
      for (const k of s._cursor || s.cursor) {
        if (k[3] && t >= k[0] && !this.clicked.has(k[0])) {
          this.clicked.add(k[0]);
          if (!instant && t - k[0] < 400) { this.cursor.classList.remove('click'); void this.cursor.offsetWidth; this.cursor.classList.add('click'); }
        }
      }
    }

    // layers appear between `at` and `until`; typing layers fill in letter by letter
    (s.layers || []).forEach((l, k) => {
      const el = this.layerEls[k];
      const on = t >= (l.at || 0) && t < (l.until ?? Infinity);
      el.classList.toggle('on', on);
      if (l.follow) { el.style.left = `${cx}%`; el.style.top = `${cy}%`; }
      if (l.type) {
        const p = Math.max(0, Math.min(1, (t - (l.at || 0)) / (l.dur || 1000)));
        if (l.type === 'typing') { const target = el.querySelector('[data-type]'); if (target) target.textContent = l.text.slice(0, Math.round(l.text.length * p)); }
        if (l.type === 'progress') { const bar = el.querySelector('[data-progress]'); if (bar) bar.style.width = `${p * 100}%`; }
        if (l.type === 'count') { const n = el.querySelector('[data-count]'); if (n) n.textContent = Math.round(lerp(l.from || 0, l.to, ease(p))).toLocaleString('en'); }
      }
    });

    this.fill.style.width = `${this.time / this.total * 100}%`;
    this.timeEl.textContent = `${fmt(this.time)} / ${fmt(this.total)}`;
  }
}

function interp(keys, t) {
  if (t <= keys[0][0]) return keys[0].slice(1);
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const a = keys[i - 1], b = keys[i];
      const p = ease((t - a[0]) / Math.max(1, b[0] - a[0]));
      return [lerp(a[1], b[1], p), lerp(a[2], b[2], p), a.length > 3 && typeof a[3] === 'number' ? lerp(a[3], b[3], p) : a[3]];
    }
  }
  return keys[keys.length - 1].slice(1);
}

/** Tabs that pick the right guide for this computer. */
export function guessDevice() {
  const ua = navigator.userAgent || '';
  if (/Windows/i.test(ua)) return /ARM64|aarch64/i.test(ua) ? 'win-arm' : 'win';
  if (/iPhone|iPad/i.test(ua)) return 'phone';
  if (/Android/i.test(ua)) return 'phone';
  if (/Mac/i.test(ua)) return 'mac';
  return 'mac';
}
