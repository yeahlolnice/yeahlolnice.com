/* ─────────────────────────────────────────────
   yeahlolnice toolbox — theme switch
   Load in <head> so the saved theme applies before the page paints.
   Adds a "clear view" / "classic view" button to the top bar.
   ───────────────────────────────────────────── */
(function () {
  var KEY = 'yln.theme';
  var root = document.documentElement;
  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) { /* private mode */ }
  if (saved === 'clear') root.setAttribute('data-theme', 'clear');

  var btn;
  function isClear() { return root.getAttribute('data-theme') === 'clear'; }
  function label() {
    if (!btn) return;
    btn.textContent = isClear() ? 'classic view' : 'clear view';
    btn.setAttribute('aria-pressed', isClear() ? 'true' : 'false');
    btn.title = isClear() ? 'Back to the classic yeahlolnice look' : 'Plain, light and easier to read';
  }
  function set(clear) {
    if (clear) root.setAttribute('data-theme', 'clear'); else root.removeAttribute('data-theme');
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
