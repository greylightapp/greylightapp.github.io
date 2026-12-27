// Shared by every page: the phone menu, and the latest version shown in the footer and hero.
(function () {
  var btn = document.querySelector('.menu-btn'), menu = document.getElementById('mnav'), nav = document.querySelector('.nav');
  function setOpen(open) {
    if (!btn || !menu) return;
    btn.setAttribute('aria-expanded', String(open));
    btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    menu.hidden = !open;
    if (nav) nav.classList.toggle('menu-on', open);
    document.documentElement.classList.toggle('menu-open', open);
  }
  if (btn && menu) {
    btn.addEventListener('click', function () { setOpen(btn.getAttribute('aria-expanded') !== 'true'); });
    menu.addEventListener('click', function (e) { if (e.target.closest('a')) setOpen(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') setOpen(false); });
    window.addEventListener('resize', function () { if (window.innerWidth > 980) setOpen(false); });
  }
  // Show the version people will actually download.
  fetch('/version.json', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (v) {
    if (!v || !/^\d+(\.\d+)*$/.test(v.latest || '')) return;
    // Only move forward: never replace the built-in number with an older one.
    function newer(a, b) { a = a.split('.').map(Number); b = b.split('.').map(Number); for (var i = 0; i < Math.max(a.length, b.length); i++) { var d = (a[i] || 0) - (b[i] || 0); if (d) return d > 0; } return false; }
    document.querySelectorAll('[data-latest]').forEach(function (el) { if (newer(v.latest, el.textContent.trim())) el.textContent = v.latest; });
  }).catch(function () {});
})();
