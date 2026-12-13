/* ─────────────────────────────────────────────
   yeahlolnice toolbox — shared kit
   TK.calc() builds a live calculator from a list of fields and a compute
   function. Inputs are remembered in this browser (localStorage).
   ───────────────────────────────────────────── */
const TK = (() => {
  // every unit is a factor to the base unit (metres, km, m², kg, m³)
  const UNITS = {
    length: { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048, yd: 0.9144 },
    dist: { km: 1, mi: 1.609344 },
    area: { 'm²': 1, ha: 10000, 'ft²': 0.09290304, 'yd²': 0.83612736, acre: 4046.8564224 },
    weight: { g: 0.001, kg: 1, t: 1000, oz: 0.028349523125, lb: 0.45359237 },
    volume: { L: 0.001, 'm³': 1, 'ft³': 0.028316846592, 'yd³': 0.764554857984 },
  };

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function load(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; }
    catch { return fallback; }
  }
  function save(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* private mode */ }
  }

  /** Parse a number a person typed: allows commas as thousands separators and spaces. */
  function num(v) {
    if (typeof v === 'number') return v;
    const s = String(v ?? '').replace(/[,\s$]/g, '');
    if (s === '' || s === '-' || s === '.') return NaN;
    return Number(s);
  }
  const ok = n => typeof n === 'number' && isFinite(n);

  /** Format a number for people: up to dp decimals, thousands separators. */
  function fmt(n, dp = 2, minDp = 0) {
    if (!ok(n)) return '–';
    return n.toLocaleString('en-AU', { maximumFractionDigits: dp, minimumFractionDigits: minDp });
  }
  const money = n => ok(n) ? (n < 0 ? '−$' : '$') + fmt(Math.abs(n), 2, 2) : '–';
  /** Hours as "3 h 25 min" */
  function dur(hours) {
    if (!ok(hours)) return '–';
    const neg = hours < 0;
    let m = Math.round(Math.abs(hours) * 60);
    const d = Math.floor(m / 1440); m -= d * 1440;
    const h = Math.floor(m / 60); m -= h * 60;
    const parts = [];
    if (d) parts.push(d + ' d');
    if (h || d) parts.push(h + ' h');
    parts.push(m + ' min');
    return (neg ? '−' : '') + parts.join(' ');
  }

  function toast(msg) {
    document.querySelectorAll('.toast').forEach(t => t.remove());
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 1800);
  }

  async function copy(text, msg = 'Copied') {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch { /* nothing else to try */ }
      ta.remove();
    }
    toast(msg);
  }

  // ── share links ──
  // A share link carries a tool's saved data in the URL #fragment (browsers never send that part
  // to the server), so what you set up on your phone opens the same on your computer.
  const b64u = bytes => {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const unb64u = str => {
    const s = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    return b;
  };
  async function squeeze(bytes, Stream) {
    const out = new Blob([bytes]).stream().pipeThrough(new Stream('deflate-raw'));
    return new Uint8Array(await new Response(out).arrayBuffer());
  }
  async function packShare(obj) {
    const raw = new TextEncoder().encode(JSON.stringify(obj));
    if (typeof CompressionStream === 'function') {
      try { return 'z' + b64u(await squeeze(raw, CompressionStream)); } catch { /* fall through to plain */ }
    }
    return 'j' + b64u(raw);
  }
  async function unpackShare(str) {
    const bytes = unb64u(str.slice(1));
    const raw = str[0] === 'z' ? await squeeze(bytes, DecompressionStream) : bytes;
    return JSON.parse(new TextDecoder().decode(raw));
  }
  async function shareLink(key, data) {
    return location.origin + location.pathname + '#share=' + await packShare({ k: key, d: data });
  }
  /** Share (phone share sheet) or copy a link that opens this tool with `data` loaded. */
  async function share(key, data) {
    let url;
    try { url = await shareLink(key, data); } catch (e) { console.error(e); toast('Could not make a link'); return; }
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: document.title.split('|')[0].trim(), url }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    copy(url, 'Link copied. Open it on your other device');
  }
  let shared = null;
  /** Promise of the data a share link brought for `key`, or null. Takes it out of the address bar. */
  function takeShare(key) {
    const m = location.hash.match(/share=([A-Za-z0-9_-]+)/);
    if (!m && !shared) return Promise.resolve(null);
    if (!shared) {
      shared = unpackShare(m[1]).catch(() => null);
      history.replaceState(null, '', location.pathname + location.search);
    }
    return shared.then(p => (p && p.k === key ? p.d : null));
  }

  // ── field markup ──
  function fieldHtml(f) {
    const id = 'f-' + f.k;
    const cls = `field${f.half ? ' half' : ''}`;
    const hint = f.hint ? `<div class="hint">${f.hint}</div>` : '';
    const lab = f.label ? `<label for="${id}">${esc(f.label)}</label>` : '';
    switch (f.type) {
      case 'head':
        return `<div class="field sec" data-f="${esc(f.k || '')}"><span class="label">${esc(f.label)}</span>${hint}</div>`;
      case 'seg':
        return `<div class="${cls}" data-f="${f.k}"><span class="label">${esc(f.label)}</span><div class="seg" role="group">${f.choices.map(([v, l]) => `<button type="button" data-v="${esc(v)}">${esc(l)}</button>`).join('')}</div>${hint}</div>`;
      case 'select':
        return `<div class="${cls}" data-f="${f.k}">${lab}<select id="${id}">${f.choices.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select>${hint}</div>`;
      case 'check':
        return `<div class="${cls}" data-f="${f.k}"><label class="check"><input type="checkbox" id="${id}"> ${esc(f.label)}</label>${hint}</div>`;
      case 'text': case 'time': case 'date':
        return `<div class="${cls}" data-f="${f.k}">${lab}<input type="${f.type}" id="${id}" placeholder="${esc(f.placeholder || '')}">${hint}</div>`;
      case 'textarea':
        return `<div class="${cls}" data-f="${f.k}">${lab}<textarea id="${id}" rows="${f.rows || 6}" placeholder="${esc(f.placeholder || '')}" spellcheck="false"></textarea>${hint}</div>`;
      default: { // num
        let after = '';
        if (f.units) {
          const list = f.only || Object.keys(UNITS[f.units]);
          after = `<select data-unit aria-label="${esc(f.label)} unit">${list.map(u => `<option>${u}</option>`).join('')}</select>`;
        } else if (f.suffix) {
          after = `<span class="suffix">${esc(f.suffix)}</span>`;
        }
        return `<div class="${cls}" data-f="${f.k}">${lab}<div class="combo"><input type="text" inputmode="decimal" autocomplete="off" id="${id}" placeholder="${esc(f.placeholder || '')}">${after}</div>${hint}</div>`;
      }
    }
  }

  /**
   * Build a live calculator.
   *  fields: [{ k, label, type: num|seg|select|check|text|time|date|textarea|head,
   *             value, units, u, only, suffix, choices: [[value,label]], half, hint, show: v => bool }]
   *  compute(v) → { tiles: [{label, value, unit, sub, alt}], rows: [[label, value]], notes: [html], html, text }
   *              (text, if given, is what the copy button copies)
   *              or a string (shown as a message) or null (shows the empty message)
   *  num fields arrive in v already converted to the base unit; v.unit(k) gives the picked unit.
   */
  function calc({ id, el, fields, compute, empty = 'Fill in the numbers to see results.', resultsTitle = 'results', inputsTitle = 'inputs' }) {
    const root = typeof el === 'string' ? document.querySelector(el) : el;
    const KEY = 'tk.' + id;
    const saved = load(KEY, {});
    const defaults = {};
    fields.forEach(f => {
      if (!f.k || f.type === 'head') return;
      defaults[f.k] = f.value ?? (f.type === 'check' ? false : '');
      if (f.units) defaults[f.k + '@u'] = f.u || (f.only || Object.keys(UNITS[f.units]))[0];
    });
    const state = { ...defaults };
    const adopt = src => Object.keys(defaults).forEach(k => {
      if (!(k in src)) return;
      const f = fields.find(x => x.k === k);
      if (f && (f.type === 'seg' || f.type === 'select') && !f.choices.some(c => String(c[0]) === String(src[k]))) return;
      state[k] = src[k];
    });
    adopt(saved);

    root.innerHTML = `<div class="tool">
      <div class="panel"><h3>${esc(inputsTitle)}<span class="spacer"></span><button class="btn small" data-share title="Copy a link that opens these inputs on another device">share</button><button class="btn small" data-reset>reset</button></h3><div class="fields"></div></div>
      <div class="panel"><h3>${esc(resultsTitle)}<span class="spacer"></span><button class="btn small" data-copy>copy</button></h3><div class="res" aria-live="polite"></div></div>
    </div>`;
    const box = root.querySelector('.fields');
    const res = root.querySelector('.res');
    box.innerHTML = fields.map(fieldHtml).join('');

    function fill() {
      fields.forEach(f => {
        if (!f.k || f.type === 'head') return;
        const wrap = box.querySelector(`[data-f="${f.k}"]`);
        if (f.type === 'seg') {
          wrap.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === String(state[f.k])));
        } else if (f.type === 'check') {
          wrap.querySelector('input').checked = !!state[f.k];
        } else {
          wrap.querySelector('input, select, textarea').value = state[f.k];
          if (f.units) wrap.querySelector('[data-unit]').value = state[f.k + '@u'];
        }
      });
    }

    function values() {
      const v = { raw: state, unit: k => state[k + '@u'] };
      fields.forEach(f => {
        if (!f.k || f.type === 'head') return;
        const s = state[f.k];
        if (!f.type || f.type === 'num') {
          const n = num(s);
          v[f.k] = f.units ? n * UNITS[f.units][state[f.k + '@u']] : n;
        } else v[f.k] = s;
      });
      return v;
    }

    let last = null;
    function update() {
      save(KEY, state);
      const v = values();
      fields.forEach(f => {
        if (!f.show || !f.k) return;
        const node = box.querySelector(`[data-f="${f.k}"]`);
        if (node) node.style.display = f.show(v) ? '' : 'none';
      });
      let out;
      try { out = compute(v); } catch (e) { console.error(e); out = null; }
      last = out;
      if (!out) { res.innerHTML = `<p class="empty">${empty}</p>`; return; }
      if (typeof out === 'string') { res.innerHTML = `<p class="err">${out}</p>`; return; }
      res.innerHTML = renderOut(out);
    }

    box.addEventListener('input', e => {
      const w = e.target.closest('[data-f]'); if (!w) return;
      const k = w.dataset.f;
      if (e.target.matches('[data-unit]')) state[k + '@u'] = e.target.value;
      else if (e.target.type === 'checkbox') state[k] = e.target.checked;
      else state[k] = e.target.value;
      update();
    });
    box.addEventListener('click', e => {
      const b = e.target.closest('.seg button'); if (!b) return;
      state[b.closest('[data-f]').dataset.f] = b.dataset.v;
      fill(); update();
    });
    root.querySelector('[data-reset]').onclick = () => { Object.assign(state, defaults); fill(); update(); };
    root.querySelector('[data-copy]').onclick = () => {
      if (!last || typeof last === 'string') return;
      copy(outText(last), 'Results copied');
    };

    root.querySelector('[data-share]').onclick = () => share(KEY, state);

    fill(); update();
    takeShare(KEY).then(d => {
      if (!d || typeof d !== 'object') return;
      adopt(d); fill(); update();
      toast('Loaded the shared version');
    });
    return { update, state, values };
  }

  function renderOut(o) {
    let h = '';
    if (o.tiles && o.tiles.length) {
      h += `<div class="tiles">${o.tiles.map(t => `<div class="tile${t.alt ? ' alt' : ''}"><div class="label">${esc(t.label)}</div><div class="v">${esc(t.value)}${t.unit ? `<small>${esc(t.unit)}</small>` : ''}</div>${t.sub ? `<div class="s">${t.sub}</div>` : ''}</div>`).join('')}</div>`;
    }
    if (o.rows && o.rows.length) {
      h += `<table class="out">${o.rows.map(r => r[0] === '—' ? `<tr><th colspan="2">${esc(r[1])}</th></tr>` : `<tr${r[2] ? ' class="hl"' : ''}><td>${esc(r[0])}</td><td class="r"><b>${esc(r[1])}</b></td></tr>`).join('')}</table>`;
    }
    if (o.html) h += o.html;
    if (o.notes && o.notes.length) h += `<div class="notes">${o.notes.map(n => `<p>${n}</p>`).join('')}</div>`;
    return h;
  }

  function outText(o) {
    if (o.text) return o.text;
    const lines = [document.title.split('|')[0].trim()];
    (o.tiles || []).forEach(t => lines.push(`${t.label}: ${t.value}${t.unit ? ' ' + t.unit : ''}${t.sub ? ' (' + t.sub.replace(/<[^>]+>/g, '') + ')' : ''}`));
    (o.rows || []).forEach(r => lines.push(r[0] === '—' ? `\n${r[1]}` : `${r[0]}: ${r[1]}`));
    return lines.join('\n');
  }

  /** Simple tab strip: tabs(el, [['json','JSON'],...], key, onChange) */
  function tabs(el, list, key, onChange) {
    const root = typeof el === 'string' ? document.querySelector(el) : el;
    let cur = load('tk.tab.' + key, list[0][0]);
    if (!list.some(t => t[0] === cur)) cur = list[0][0];
    const fromHash = location.hash.slice(1);
    if (list.some(t => t[0] === fromHash)) cur = fromHash;
    root.className = 'tabs';
    root.innerHTML = list.map(([k, l]) => `<button type="button" data-t="${k}">${esc(l)}</button>`).join('');
    function set(k) {
      cur = k; save('tk.tab.' + key, k);
      root.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.t === k));
      onChange(k);
    }
    root.onclick = e => { const b = e.target.closest('button'); if (b) { set(b.dataset.t); history.replaceState(null, '', '#' + b.dataset.t); } };
    set(cur);
  }

  return { UNITS, esc, load, save, num, ok, fmt, money, dur, toast, copy, calc, renderOut, tabs, share, shareLink, takeShare };
})();
