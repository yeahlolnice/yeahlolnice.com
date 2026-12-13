/* ─────────────────────────────────────────────
   yeahlolnice toolbox — theme switch
   Load in <head> so the saved theme applies before the page paints.
   Adds a "clear view" / "classic view" button to the top bar.
   ───────────────────────────────────────────── */
(function () {
  // Clear view is the default. The key changed from 'yln.theme' when that happened, so
  // everyone starts on clear view; only someone who picks classic again keeps it.
  var KEY = 'yln.view';
  var root = document.documentElement;
  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) { /* private mode */ }

  // Atkinson Hyperlegible: a typeface drawn for readability (distinct 0/O and 1/l/I shapes).
  var fontsLoaded = false;
  function loadFonts() {
    if (fontsLoaded) return;
    fontsLoaded = true;
    var l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = 'https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible+Next:wght@400;600;700&family=Atkinson+Hyperlegible+Mono:wght@400;600&display=swap';
    (document.head || root).appendChild(l);
  }
  if (saved !== 'classic') { root.setAttribute('data-theme', 'clear'); loadFonts(); }

  var btn;
  function isClear() { return root.getAttribute('data-theme') === 'clear'; }
  function label() {
    if (!btn) return;
    btn.textContent = isClear() ? 'classic view' : 'clear view';
    btn.setAttribute('aria-pressed', isClear() ? 'true' : 'false');
    btn.title = isClear() ? 'Back to the classic yeahlolnice look' : 'Plain, light and easier to read';
  }
  function set(clear) {
    if (clear) { root.setAttribute('data-theme', 'clear'); loadFonts(); } else root.removeAttribute('data-theme');
    try { localStorage.setItem(KEY, clear ? 'clear' : 'classic'); } catch (e) { /* private mode */ }
    label();
  }
  function mount() {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'theme-toggle';
    btn.onclick = function () { set(!isClear()); };
    var bar = document.querySelector('.topbar');
    if (bar) {
      var right = document.createElement('div');
      right.className = 'tb-right';
      var crumb = bar.querySelector('.crumb');
      if (crumb) right.appendChild(crumb);
      right.appendChild(btn);
      bar.appendChild(right);
    } else {
      var header = document.querySelector('header');
      btn.classList.add('floating');
      (header || document.body).appendChild(btn);
    }
    label();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
