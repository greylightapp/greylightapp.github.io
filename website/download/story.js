// G-Rescue by Greylight: interactive parts of the home page.
(function () {
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var IO = 'IntersectionObserver' in window;

  // ---- new blocks rise in like the rest of the page ----
  var sel = '.moment, .word, .scan-card, .picker, .phone, .cells, .flow, .ticks li, .creator-meta, .nw';
  var rio = IO ? new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); rio.unobserve(e.target); } });
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 }) : null;
  document.querySelectorAll(sel).forEach(function (el) {
    el.setAttribute('data-reveal', '');
    var sibs = Array.prototype.filter.call(el.parentElement.children, function (c) { return c.matches(sel); });
    el.style.setProperty('--k', Math.max(0, sibs.indexOf(el)));
    rio ? rio.observe(el) : el.classList.add('in');
  });
  document.querySelectorAll('.sig, .scan-vis.quick').forEach(function (el) { rio ? rio.observe(el) : el.classList.add('in'); });

  // ---- reading progress line ----
  var pl = document.querySelector('.progressline');
  if (pl && !reduce) {
    var onScroll = function () {
      var h = document.documentElement.scrollHeight - innerHeight;
      pl.style.transform = 'scaleX(' + (h > 0 ? Math.min(1, scrollY / h) : 0) + ')';
    };
    addEventListener('scroll', onScroll, { passive: true }); onScroll();
  }

  // ---- the video ----
  var v = document.getElementById('reel'), phone = document.querySelector('.phone');
  if (v && phone) {
    var btn = phone.querySelector('.play-btn');
    btn.addEventListener('click', function () { v.play(); });
    v.addEventListener('play', function () { phone.classList.add('playing'); v.controls = true; });
    v.addEventListener('pause', function () { if (v.currentTime < 0.2 || v.ended) phone.classList.remove('playing'); });
    v.addEventListener('ended', function () { phone.classList.remove('playing'); });
  }

  // ---- the one rule: lost photos sit on the card until new ones cover them ----
  var grid = document.querySelector('.cells-grid');
  if (grid) {
    var N = innerWidth < 620 ? 60 : 72, cells = [];
    for (var i = 0; i < N; i++) { var c = document.createElement('i'); grid.appendChild(c); cells.push(c); }
    var lost = [], seed = 7;
    function rnd() { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; }
    for (var j = 0; j < N; j++) if (rnd() < 0.55) lost.push(j);
    function reset() { cells.forEach(function (c, k) { c.className = lost.indexOf(k) >= 0 ? 'lost' : ''; }); }
    reset();
    if (!reduce) {
      var running = false, timer;
      function cycle() {
        reset();
        var order = lost.slice().sort(function () { return rnd() - 0.5; });
        var overwrite = order.slice(0, Math.round(order.length * 0.35)), save = order.slice(Math.round(order.length * 0.35));
        var t = 600;
        overwrite.forEach(function (k, n) { setTimeout(function () { cells[k].className = 'new'; }, t + n * 140); });
        t += overwrite.length * 140 + 900;
        save.forEach(function (k, n) { setTimeout(function () { cells[k].className = 'saved'; }, t + n * 45); });
        timer = setTimeout(cycle, t + save.length * 45 + 3200);
      }
      if (IO) new IntersectionObserver(function (es) {
        if (es[0].isIntersecting && !running) { running = true; cycle(); }
        else if (!es[0].isIntersecting && running) { running = false; clearTimeout(timer); }
      }).observe(grid);
    } else {
      lost.forEach(function (k, n) { cells[k].className = n % 3 ? 'saved' : 'new'; });
    }
  }

  // ---- the four screens: auto-advance like stories, with a pointer tapping ----
  var flow = document.querySelector('[data-flow]');
  if (flow) {
    var tabs = flow.querySelectorAll('[role=tab]'), imgs = flow.querySelectorAll('.frames img'), cur = flow.querySelector('.cursor');
    var taps = [[78, 43], [28, 41], [55, 58], [88, 93]];   // where each screen's button is, in %
    var idx = 0, DUR = 4200, start = 0, raf, live = false, paused = false;
    function show(i, user) {
      idx = i;
      tabs.forEach(function (t, k) { t.setAttribute('aria-selected', k === i ? 'true' : 'false'); t.querySelector('.bar').style.transform = 'scaleX(' + (k < i ? 1 : 0) + ')'; });
      imgs.forEach(function (im, k) { im.classList.toggle('on', k === i); });
      if (cur) {
        cur.classList.remove('tap');
        cur.style.left = taps[i][0] + '%'; cur.style.top = taps[i][1] + '%';
        setTimeout(function () { cur.classList.add('tap'); }, 1100);
      }
      start = performance.now();
      if (user) paused = true;
    }
    tabs.forEach(function (t) { t.addEventListener('click', function () { show(+t.dataset.i, true); }); });
    function tick(now) {
      if (live && !paused && !reduce) {
        var p = Math.min(1, (now - start) / DUR);
        tabs[idx].querySelector('.bar').style.transform = 'scaleX(' + p + ')';
        if (p >= 1) show((idx + 1) % tabs.length);
      }
      raf = requestAnimationFrame(tick);
    }
    show(0);
    if (IO) new IntersectionObserver(function (es) { live = es[0].isIntersecting; if (live) start = performance.now(); }, { threshold: 0.3 }).observe(flow);
    else live = true;
    flow.addEventListener('mouseleave', function () { paused = false; start = performance.now(); });
    raf = requestAnimationFrame(tick);
  }

  // ---- which download do I need? ----
  var pk = document.querySelector('[data-picker]');
  if (pk) {
    var q2 = pk.querySelector('.q2'), ans = pk.querySelector('.answer');
    var Q = {
      mac: { q: 'Which chip does your Mac have?', how: 'Click the <b>Apple menu </b> at the top left of your screen, then <b>About This Mac</b>. Look at the line that says <b>Chip</b> or <b>Processor</b>.',
        opts: [['apple', 'Apple M1, M2, M3, M4…'], ['intel', 'Intel']] },
      win: { q: 'What kind of processor does your PC have?', how: 'Open <b>Settings › System › About</b>. Look at <b>System type</b>. Most PCs say <b>x64-based processor</b>.',
        opts: [['x64', 'x64-based (most PCs)'], ['arm', 'ARM-based']] }
    };
    var A = {
      apple: ['/download/mac-apple', 'Download for Mac', 'Apple chip (M1 and newer)', 'Your Mac has an <b>Apple chip</b>. This is the one for you.'],
      intel: ['/download/mac-intel', 'Download for Mac', 'Intel chip', 'Your Mac has an <b>Intel chip</b>. This is the one for you.'],
      x64: ['/download/windows', 'Download for Windows', 'Windows 10 and 11 (x64)', 'Your PC is <b>x64</b>, like most Windows computers. This is the one for you.'],
      arm: ['/download/windows-arm', 'Download for Windows', 'Windows on ARM', 'Your PC is <b>ARM-based</b> (like a Surface Pro X or a Snapdragon laptop). This is the one for you.']
    };
    pk.querySelectorAll('.q:first-child [data-os]').forEach(function (b) {
      b.addEventListener('click', function () {
        pk.querySelectorAll('.q:first-child button').forEach(function (x) { x.classList.toggle('on', x === b); });
        var d = Q[b.dataset.os];
        q2.querySelector('.q2-text').textContent = d.q;
        q2.querySelector('.how-check').innerHTML = d.how;
        var o = q2.querySelector('.opts2'); o.innerHTML = '';
        d.opts.forEach(function (op) {
          var bt = document.createElement('button'); bt.type = 'button'; bt.textContent = op[1];
          bt.addEventListener('click', function () {
            o.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === bt); });
            var a = A[op[0]];
            ans.querySelector('.a-text').innerHTML = a[3];
            var ab = ans.querySelector('.a-btn'); ab.href = a[0];
            ab.querySelector('span').firstChild.nodeValue = a[1];
            ab.querySelector('small').textContent = a[2];
            ans.hidden = false;
          });
          o.appendChild(bt);
        });
        q2.hidden = false; ans.hidden = true;
      });
    });
    pk.querySelector('.restart').addEventListener('click', function () {
      q2.hidden = true; ans.hidden = true; pk.querySelectorAll('button.on').forEach(function (x) { x.classList.remove('on'); });
    });
  }
})();
