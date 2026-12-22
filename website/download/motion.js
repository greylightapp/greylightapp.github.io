// G-Rescue site motion. Decoration only: the page is complete without it.
(function () {
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.documentElement.classList.add('js');

  // ---- sections rise into view ----
  var sel = ['section h2', 'section .eyebrow', 'section .intro', '.step', '.feat', '.dev', '.open > div', '.faq details', '.final h2', '.final .cta'];
  document.querySelectorAll(sel.join(',')).forEach(function (el) {
    el.setAttribute('data-reveal', '');
    var sibs = el.parentElement ? Array.prototype.filter.call(el.parentElement.children, function (c) { return c.matches(sel.join(',')); }) : [];
    el.style.setProperty('--k', Math.max(0, sibs.indexOf(el)));
  });
  var io = 'IntersectionObserver' in window ? new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 }) : null;
  document.querySelectorAll('[data-reveal]').forEach(function (el) { io ? io.observe(el) : el.classList.add('in'); });

  // ---- file types roll past ----
  var f = document.querySelector('.formats');
  if (f && !reduce) {
    var track = document.createElement('div'); track.className = 'track';
    track.innerHTML = f.innerHTML + f.innerHTML;
    f.innerHTML = ''; f.appendChild(track); f.classList.add('marquee');
    track.querySelectorAll('span').forEach(function (s, i) { if (i >= track.children.length / 2) s.setAttribute('aria-hidden', 'true'); });
  }

  // ---- the hero window runs a scan: blocks develop, the count climbs ----
  var shot = document.querySelector('.shot');
  if (shot) {
    var line = document.createElement('div'); line.className = 'scanline'; shot.appendChild(line);
    var big = shot.querySelector('.big'), bar = shot.querySelector('.prog i'), tiles = shot.querySelectorAll('.grid6 div');
    var TOTAL = 2481, CYCLE = 9000;
    var t0 = performance.now();
    function frame(now) {
      var t = ((now - t0) % CYCLE) / CYCLE;              // 0..1 through one scan
      var p = Math.min(1, t / 0.82);                      // the scan itself, then a pause
      var e = 1 - Math.pow(1 - p, 2.2);
      big.textContent = Math.round(TOTAL * e).toLocaleString('en-US') + ' files found';
      bar.style.width = (e * 100).toFixed(1) + '%';
      tiles.forEach(function (d, i) { d.classList.toggle('got', p > (i + 0.6) / (tiles.length + 0.4)); });
      if (!document.hidden) requestAnimationFrame(frame); else setTimeout(function () { requestAnimationFrame(frame); }, 500);
    }
    if (reduce) { big.textContent = TOTAL.toLocaleString('en-US') + ' files found'; bar.style.width = '68%'; tiles.forEach(function (d) { d.classList.add('got'); }); }
    else requestAnimationFrame(frame);
    // the window leans toward the pointer
    var hero = document.querySelector('.hero');
    if (hero && !reduce && matchMedia('(pointer: fine)').matches) {
      hero.addEventListener('pointermove', function (ev) {
        var r = shot.getBoundingClientRect();
        var x = (ev.clientX - (r.left + r.width / 2)) / innerWidth, y = (ev.clientY - (r.top + r.height / 2)) / innerHeight;
        shot.style.animation = 'none'; shot.style.opacity = 1;
        shot.style.transform = 'perspective(1200px) rotateY(' + (-4 + x * 8).toFixed(2) + 'deg) rotateX(' + (2 - y * 6).toFixed(2) + 'deg)';
      });
    }
  }

  // ---- the hero's field: grey data blocks drift; the beam lights them up ----
  var hero2 = document.querySelector('.hero');
  if (hero2 && !reduce && document.createElement('canvas').getContext) {
    var c = document.createElement('canvas'); c.className = 'hero-field'; c.setAttribute('aria-hidden', 'true');
    hero2.insertBefore(c, hero2.firstChild);
    var ctx = c.getContext('2d'), W, H, dpr = Math.min(2, devicePixelRatio || 1), pts = [];
    function size() { W = hero2.clientWidth; H = hero2.clientHeight; c.width = W * dpr; c.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
    size(); addEventListener('resize', size);
    for (var i = 0; i < 90; i++) pts.push({ x: Math.random(), y: Math.random(), s: 2 + Math.random() * 4, v: 0.004 + Math.random() * 0.01, lit: 0 });
    var visible = true;
    if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { visible = es[0].isIntersecting; }).observe(hero2);
    var last = performance.now();
    (function draw(now) {
      var dt = Math.min(0.05, (now - last) / 1000); last = now;
      if (visible) {
        ctx.clearRect(0, 0, W, H);
        var beam = ((now / 1000) % 7) / 7 * 1.4 - 0.2;   // a slow diagonal sweep
        for (var k = 0; k < pts.length; k++) {
          var q = pts[k];
          q.y -= q.v * dt; if (q.y < -0.05) { q.y = 1.05; q.x = Math.random(); }
          var d = Math.abs((q.x * 0.8 + (1 - q.y) * 0.2) - beam);
          if (d < 0.03) q.lit = 1; else q.lit = Math.max(0, q.lit - dt * 0.6);
          var a = 0.06 + q.lit * 0.55;
          ctx.fillStyle = 'rgba(244,244,246,' + a.toFixed(3) + ')';
          ctx.fillRect(q.x * W, q.y * H, q.s, q.s * 1.3);
        }
      }
      requestAnimationFrame(draw);
    })(last);
  }
})();
