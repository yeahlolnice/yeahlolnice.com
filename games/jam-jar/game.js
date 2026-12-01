/* ─────────────────────────────────────────────
   Jam Jar — drop fruit, merge matching pairs, don't overflow.
   Physics by Matter.js (vendored, matter.min.js). Fruit are drawn in code.
   Best score + top 5 are saved in this browser.
   ───────────────────────────────────────────── */
(() => {
  const { Engine, Bodies, Body, Composite, Events } = Matter;

  // ── world (logical units; the canvas scales to fit) ──
  const W = 420;           // jar inner width
  const H = 640;           // jar floor y
  const PAD = 10;          // drawn margin around the jar
  const VW = W + PAD * 2;
  const VH = H + PAD;
  const RIM_Y = 146;       // jar rim: fruit sitting above it too long = overflow
  const HOLD_Y = 58;       // where the held fruit hangs
  const STEP = 1000 / 120; // fixed physics step (ms)
  const DROP_COOLDOWN = 480;
  const OVER_AFTER = 1700; // ms of overflow before the game ends
  const SETTLE_GRACE = 1100; // fresh fruit can poke above the rim this long
  const CHAIN_WINDOW = 650;  // merges this close together build a chain
  const MAX_SHAKES = 2;
  const SHAKE_EVERY = 1500;

  const FRUIT = [
    { name: 'blueberry',  r: 15,  c: '#5a6cf0', d: '#2a3290', h: '#b4bcff', f: 'crown' },
    { name: 'lime',       r: 21,  c: '#8fd14f', d: '#4a8420', h: '#dcf7a8', f: 'speck' },
    { name: 'plum',       r: 29,  c: '#a44fc4', d: '#561f6e', h: '#e6b0f8', f: 'plum' },
    { name: 'lemon',      r: 35,  c: '#f7d84a', d: '#c3920e', h: '#fff5b8', f: 'lemon' },
    { name: 'orange',     r: 43,  c: '#f7902f', d: '#b4500a', h: '#ffd6a8', f: 'orange' },
    { name: 'apple',      r: 52,  c: '#e8413e', d: '#8a171c', h: '#ffaaa6', f: 'apple' },
    { name: 'peach',      r: 62,  c: '#ffa985', d: '#dc5a4a', h: '#ffe6d8', f: 'peach' },
    { name: 'grapefruit', r: 72,  c: '#f86b6f', d: '#b8303a', h: '#ffc6be', f: 'grapefruit' },
    { name: 'coconut',    r: 82,  c: '#8a5a34', d: '#43280f', h: '#d0a271', f: 'coconut' },
    { name: 'mango',      r: 96,  c: '#ffbe2e', d: '#e0542a', h: '#fff2a8', f: 'mango' },
    { name: 'melon',      r: 110, c: '#bfe486', d: '#669a3a', h: '#f2ffdc', f: 'melon' },
  ];
  const LAST = FRUIT.length - 1;
  const SPAWN_WEIGHTS = [24, 24, 22, 18, 12]; // only the five smallest drop in
  const points = tier => tier * (tier + 1) / 2;  // made a lime = 1 … made a melon = 55
  const JAM_POINTS = 100;

  // seeded little random so each fruit's spots/fibres are stable
  function seeded(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
  const SPOTS = FRUIT.map((_, i) => {
    const rnd = seeded(97 + i * 131);
    return Array.from({ length: 26 }, () => ({ a: rnd() * Math.PI * 2, d: Math.sqrt(rnd()) * 0.86, s: 0.5 + rnd() }));
  });

  // ── dom ──
  const $ = id => document.getElementById(id);
  const canvas = $('jar');
  const ctx = canvas.getContext('2d');
  const jarWrap = $('jarWrap');
  const nextCv = $('nextCv');
  const nextCtx = nextCv.getContext('2d');

  const KEY_BEST = 'yln.jamjar.best';
  const KEY_TOP = 'yln.jamjar.top';
  const KEY_MUTE = 'yln.jamjar.muted';

  // ── sound (all synthesised, nothing to download) ──
  const sfx = (() => {
    let ac = null;
    let muted = !!YLN.load(KEY_MUTE, false);
    function audio() {
      if (!ac) {
        try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
      }
      if (ac.state === 'suspended') ac.resume();
      return ac;
    }
    function tone(f1, f2, dur, type = 'sine', vol = 0.2, delay = 0) {
      if (muted) return;
      const a = audio(); if (!a) return;
      const t = a.currentTime + delay;
      const o = a.createOscillator(), g = a.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f1, t);
      o.frequency.exponentialRampToValueAtTime(f2, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(a.destination);
      o.start(t); o.stop(t + dur + 0.03);
    }
    function noise(dur, vol, freq) {
      if (muted) return;
      const a = audio(); if (!a) return;
      const buf = a.createBuffer(1, Math.floor(a.sampleRate * dur), a.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < ch.length; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / ch.length);
      const src = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
      src.buffer = buf; f.type = 'lowpass'; f.frequency.value = freq; g.gain.value = vol;
      src.connect(f).connect(g).connect(a.destination);
      src.start();
    }
    let lastMerge = 0;
    return {
      unlock: audio,
      get muted() { return muted; },
      toggle() { muted = !muted; YLN.save(KEY_MUTE, muted); if (!muted) audio(); return muted; },
      drop() { tone(620, 320, 0.09, 'triangle', 0.1); },
      merge(tier, chain) {
        const now = performance.now();
        if (now - lastMerge < 30) return; // don't stack ten pops in one frame
        lastMerge = now;
        const base = 980 * Math.pow(0.87, tier) * Math.pow(1.122, Math.min(chain - 1, 8));
        tone(base * 0.55, base * 1.35, 0.13, 'sine', 0.24);
        tone(base * 1.5, base * 2.1, 0.07, 'triangle', 0.06, 0.03);
      },
      jam() { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, f * 1.01, 0.22, 'triangle', 0.12, i * 0.07)); },
      shake() { noise(0.5, 0.35, 380); tone(90, 60, 0.4, 'sine', 0.2); },
      shakeGain() { tone(700, 1400, 0.15, 'triangle', 0.08); tone(1050, 2100, 0.15, 'triangle', 0.06, 0.08); },
      over() { tone(440, 330, 0.25, 'square', 0.05); tone(330, 220, 0.28, 'square', 0.05, 0.22); tone(220, 90, 0.6, 'square', 0.05, 0.48); },
      best() { [392, 523, 659, 784, 1047].forEach((f, i) => tone(f, f, 0.2, 'triangle', 0.1, 0.9 + i * 0.09)); },
    };
  })();

  // ── state ──
  let engine, fruits, mergeQ;
  let held, next, heldPopAt, canDropAt;
  let aimX = W / 2;
  let score, best = YLN.load(KEY_BEST, 0) || 0;
  let shakes, nextShakeAt, maxTier, chain, lastMergeT, dangerT, culprit;
  let over, simTime;
  let particles = [], texts = [];
  let overOverlay = null;

  function randTier() {
    const total = SPAWN_WEIGHTS.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    for (let i = 0; i < SPAWN_WEIGHTS.length; i++) { r -= SPAWN_WEIGHTS[i]; if (r < 0) return i; }
    return 0;
  }

  function buildWorld() {
    engine = Engine.create({ positionIterations: 10, velocityIterations: 8 });
    engine.gravity.y = 1.5;
    const wallOpts = { isStatic: true, friction: 0.3, restitution: 0.1, label: 'wall' };
    Composite.add(engine.world, [
      Bodies.rectangle(W / 2, H + 50, W + 400, 100, wallOpts),           // floor
      Bodies.rectangle(-50, H / 2 - 600, 100, H + 1600, wallOpts),       // left
      Bodies.rectangle(W + 50, H / 2 - 600, 100, H + 1600, wallOpts),    // right
    ]);
    Events.on(engine, 'collisionStart', onCollide);
    Events.on(engine, 'collisionActive', onCollide);
  }

  function addFruit(tier, x, y, startScale = 1) {
    const F = FRUIT[tier];
    const b = Bodies.circle(x, y, F.r * startScale, {
      restitution: 0.15, friction: 0.25, frictionStatic: 0.5, frictionAir: 0.008, density: 0.0012,
    });
    b.tier = tier;
    b.targetR = F.r;
    b.born = simTime;
    b.blinkAt = performance.now() + 1500 + Math.random() * 5000;
    b.happyUntil = 0;
    Composite.add(engine.world, b);
    fruits.add(b);
    return b;
  }

  function removeFruit(b) {
    Composite.remove(engine.world, b);
    fruits.delete(b);
  }

  function onCollide(e) {
    for (const p of e.pairs) {
      const a = p.bodyA, b = p.bodyB;
      if (a.tier === undefined || b.tier === undefined) continue;
      if (a.tier !== b.tier || a.merging || b.merging) continue;
      a.merging = b.merging = true;
      mergeQ.push([a, b]);
    }
  }

  function processMerges() {
    if (!mergeQ.length) return;
    const q = mergeQ; mergeQ = [];
    for (const [a, b] of q) {
      if (!fruits.has(a) || !fruits.has(b)) continue;
      const t = a.tier;
      const x = (a.position.x + b.position.x) / 2;
      const y = (a.position.y + b.position.y) / 2;
      const vx = (a.velocity.x + b.velocity.x) / 2;
      const vy = (a.velocity.y + b.velocity.y) / 2;
      removeFruit(a); removeFruit(b);

      chain = simTime - lastMergeT < CHAIN_WINDOW ? chain + 1 : 1;
      lastMergeT = simTime;

      let base, label, col;
      if (t === LAST) {
        base = JAM_POINTS;
        burst(x, y, LAST, 60, 1.8);
        burst(x, y, 9, 30, 1.4);
        sfx.jam();
        YLN.confetti('#bfe486');
        YLN.toast('🫙 <strong>JAM!</strong> two melons, squashed. +' + JAM_POINTS);
        label = 'JAM'; col = '#c8f04b';
      } else {
        const nt = t + 1;
        const nb = addFruit(nt, x, y, 0.55);
        Body.setVelocity(nb, { x: vx * 0.5, y: Math.min(vy, 0) * 0.5 });
        nb.happyUntil = simTime + 800;
        base = points(nt);
        burst(x, y, t, 10 + t * 2, 1);
        sfx.merge(nt, chain);
        col = FRUIT[nt].h;
        if (nt > maxTier) {
          maxTier = nt;
          drawRing();
          if (nt >= 6) YLN.toast(`new this game: <strong>${FRUIT[nt].name}</strong>`);
        }
      }
      const bonus = chain >= 2 ? Math.round(base * (chain - 1) * 0.5) : 0;
      addScore(base + bonus);
      texts.push({ x, y, txt: (label ? label + ' ' : '') + '+' + (base + bonus), col, life: 950, t0: performance.now(), size: 14 + Math.min(t, 8) * 1.6 });
      if (chain >= 2) comboFlash(chain);
    }
  }

  function addScore(n) {
    score += n;
    while (score >= nextShakeAt) {
      nextShakeAt += SHAKE_EVERY;
      if (shakes < MAX_SHAKES) {
        shakes++;
        sfx.shakeGain();
        YLN.toast('+1 shake earned');
      }
    }
    updateHud();
  }

  function burst(x, y, tier, n, power) {
    const F = FRUIT[tier];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (0.06 + Math.random() * 0.22) * power;
      particles.push({
        x: x + Math.cos(a) * F.r * 0.5, y: y + Math.sin(a) * F.r * 0.5,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 0.08 * power,
        r: Math.max(1.5, F.r * (0.06 + Math.random() * 0.08)),
        col: Math.random() < 0.6 ? F.c : F.h,
        life: 450 + Math.random() * 500, age: 0,
      });
    }
  }

  let comboEl = null;
  function comboFlash(n) {
    if (comboEl) comboEl.remove();
    comboEl = YLN.el(`<div class="combo-flash">chain ×${n}${n >= 4 ? '!!' : '!'}</div>`);
    jarWrap.appendChild(comboEl);
    const me = comboEl;
    setTimeout(() => me.remove(), 950);
  }

  // ── actions ──
  const clampAim = (x, tier) => { const r = FRUIT[tier].r; return Math.max(r + 1, Math.min(W - r - 1, x)); };

  function drop() {
    if (over || held === null || simTime < canDropAt) return;
    const x = clampAim(aimX, held);
    const b = addFruit(held, x, HOLD_Y);
    Body.setVelocity(b, { x: 0, y: 1 });
    held = null;
    canDropAt = simTime + DROP_COOLDOWN;
    sfx.drop();
  }

  function shake() {
    if (over || shakes <= 0) return;
    shakes--;
    for (const b of fruits) {
      const k = 1 - b.tier * 0.045;
      Body.setVelocity(b, { x: (Math.random() - 0.5) * 7 * k, y: -(2.5 + Math.random() * 3.5) * k });
      Body.setAngularVelocity(b, (Math.random() - 0.5) * 0.25);
    }
    dangerT = 0;
    // give everything a moment to fall back before the rim counts again
    for (const b of fruits) b.born = Math.max(b.born, simTime - SETTLE_GRACE + 900);
    canvas.classList.remove('shake');
    void canvas.offsetWidth;
    canvas.classList.add('shake');
    sfx.shake();
    updateHud();
  }

  // ── sim ──
  function stepSim() {
    simTime += STEP;
    Engine.update(engine, STEP);
    processMerges();

    // merged fruit grow into their full size
    for (const b of fruits) {
      if (b.circleRadius < b.targetR - 0.05) {
        const f = Math.min(1.05, b.targetR / b.circleRadius);
        Body.scale(b, f, f);
      }
    }

    // overflow check
    let worst = null;
    for (const b of fruits) {
      if (simTime - b.born < SETTLE_GRACE) continue;
      if (b.position.y - b.circleRadius < RIM_Y && (!worst || b.position.y < worst.position.y)) worst = b;
    }
    culprit = worst;
    dangerT = worst ? dangerT + STEP : Math.max(0, dangerT - STEP * 3);
    if (dangerT >= OVER_AFTER) gameOver();

    if (held === null && simTime >= canDropAt && !over) {
      held = next;
      next = randTier();
      heldPopAt = performance.now();
      drawNext();
    }
  }

  // ── input ──
  const keys = { left: false, right: false };
  let pointerDown = false;

  function toWorldX(clientX) {
    const rect = canvas.getBoundingClientRect();
    return (clientX - rect.left) / rect.width * VW - PAD;
  }

  canvas.addEventListener('pointerdown', e => {
    sfx.unlock();
    if (over) return;
    e.preventDefault();
    pointerDown = true;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* fine */ }
    aimX = toWorldX(e.clientX);
  });
  window.addEventListener('pointermove', e => {
    if (pointerDown) { aimX = toWorldX(e.clientX); return; }
    if (e.pointerType !== 'mouse') return;
    // mouse aims while it's level with the jar (ignores stray moves from scrolling etc.)
    const rect = canvas.getBoundingClientRect();
    if (e.clientY >= rect.top - 60 && e.clientY <= rect.bottom) aimX = toWorldX(e.clientX);
  });
  canvas.addEventListener('pointerup', e => {
    if (!pointerDown) return;
    pointerDown = false;
    aimX = toWorldX(e.clientX);
    drop();
  });
  canvas.addEventListener('pointercancel', () => { pointerDown = false; });
  canvas.addEventListener('contextmenu', e => e.preventDefault());

  window.addEventListener('keydown', e => {
    if (e.target.closest && e.target.closest('input, textarea')) return;
    if (overOverlay) return;
    const k = e.key.toLowerCase();
    if (k === 'arrowleft' || k === 'a') { keys.left = true; e.preventDefault(); }
    else if (k === 'arrowright' || k === 'd') { keys.right = true; e.preventDefault(); }
    else if (k === ' ' || k === 'enter' || k === 'arrowdown') { e.preventDefault(); sfx.unlock(); if (!e.repeat) drop(); }
    else if (k === 's') { sfx.unlock(); shake(); }
    else if (k === 'm') toggleMute();
  });
  window.addEventListener('keyup', e => {
    const k = e.key.toLowerCase();
    if (k === 'arrowleft' || k === 'a') keys.left = false;
    if (k === 'arrowright' || k === 'd') keys.right = false;
  });

  $('shakeBtn').onclick = () => { sfx.unlock(); shake(); };
  $('newGame').onclick = () => newGame();
  $('muteBtn').onclick = () => toggleMute();
  function toggleMute() { sfx.toggle(); syncMute(); }
  function syncMute() {
    $('muteBtn').textContent = sfx.muted ? 'sound off' : 'sound on';
    $('muteBtn').classList.toggle('on', !sfx.muted);
  }

  // ── drawing ──
  function drawFruit(c, tier, x, y, r, ang, mood = {}) {
    const F = FRUIT[tier];
    c.save();
    c.translate(x, y);

    // bits that stick out past the round body (rotate with the fruit)
    c.save();
    c.rotate(ang);
    if (F.f === 'lemon') {
      c.fillStyle = F.c;
      for (const s of [-1, 1]) { c.beginPath(); c.ellipse(s * r * 0.96, 0, r * 0.2, r * 0.15, 0, 0, Math.PI * 2); c.fill(); }
    }
    if (F.f === 'crown') {
      c.fillStyle = F.d;
      c.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 5;
        const rr = i % 2 ? r * 0.16 : r * 0.36;
        c.lineTo(Math.cos(a) * rr, -r * 0.86 + Math.sin(a) * rr * 0.7);
      }
      c.closePath(); c.fill();
    }
    if (F.f === 'apple' || F.f === 'peach' || F.f === 'plum' || F.f === 'mango' || F.f === 'orange') {
      // stem
      c.strokeStyle = '#5a3a1e';
      c.lineWidth = Math.max(1.5, r * 0.07);
      c.lineCap = 'round';
      c.beginPath(); c.moveTo(0, -r * 0.82); c.quadraticCurveTo(r * 0.02, -r * 1.05, r * 0.1, -r * 1.12); c.stroke();
      if (F.f !== 'plum') {
        c.fillStyle = '#5fb83a';
        c.beginPath(); c.ellipse(r * 0.28, -r * 1.0, r * 0.24, r * 0.1, -0.5, 0, Math.PI * 2); c.fill();
      }
    }
    c.restore();

    // body: lit from the top-left no matter how it spins
    const g = c.createRadialGradient(-r * 0.35, -r * 0.42, r * 0.08, 0, 0, r);
    g.addColorStop(0, F.h);
    g.addColorStop(0.5, F.c);
    g.addColorStop(1, F.d);
    c.fillStyle = g;
    c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.fill();

    // surface detail + face
    c.save();
    c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.clip();
    c.rotate(ang);
    const spots = SPOTS[tier];
    if (F.f === 'speck' || F.f === 'orange' || F.f === 'grapefruit' || F.f === 'lemon') {
      c.fillStyle = F.f === 'speck' ? 'rgba(255,255,255,.35)' : 'rgba(0,0,0,.09)';
      for (const s of spots.slice(0, F.f === 'speck' ? 10 : 22)) {
        c.beginPath(); c.arc(Math.cos(s.a) * s.d * r, Math.sin(s.a) * s.d * r, Math.max(0.6, r * 0.028 * s.s), 0, Math.PI * 2); c.fill();
      }
    }
    if (F.f === 'grapefruit') {
      const bl = c.createRadialGradient(r * 0.3, r * 0.35, 0, r * 0.3, r * 0.35, r * 0.8);
      bl.addColorStop(0, 'rgba(255,200,90,.35)'); bl.addColorStop(1, 'rgba(255,200,90,0)');
      c.fillStyle = bl; c.fillRect(-r, -r, r * 2, r * 2);
    }
    if (F.f === 'plum' || F.f === 'peach') {
      c.strokeStyle = F.f === 'plum' ? 'rgba(40,0,60,.35)' : 'rgba(180,60,50,.35)';
      c.lineWidth = Math.max(1, r * 0.05);
      c.beginPath(); c.moveTo(0, -r * 0.95); c.bezierCurveTo(-r * 0.45, -r * 0.4, -r * 0.45, r * 0.2, -r * 0.55, r * 0.85); c.stroke();
    }
    if (F.f === 'mango') {
      const bl = c.createRadialGradient(r * 0.45, -r * 0.45, 0, r * 0.45, -r * 0.45, r * 0.9);
      bl.addColorStop(0, 'rgba(240,60,60,.55)'); bl.addColorStop(1, 'rgba(240,60,60,0)');
      c.fillStyle = bl; c.fillRect(-r, -r, r * 2, r * 2);
    }
    if (F.f === 'coconut') {
      c.strokeStyle = 'rgba(230,190,140,.22)';
      c.lineWidth = Math.max(1, r * 0.02);
      for (const s of spots) {
        const px = Math.cos(s.a) * s.d * r, py = Math.sin(s.a) * s.d * r;
        c.beginPath(); c.moveTo(px, py); c.lineTo(px + Math.cos(s.a * 3) * r * 0.16, py + Math.sin(s.a * 3) * r * 0.16); c.stroke();
      }
    }
    if (F.f === 'melon') {
      c.strokeStyle = 'rgba(255,255,235,.32)';
      c.lineWidth = Math.max(1, r * 0.018);
      for (let i = -3; i <= 3; i++) {
        c.beginPath(); c.ellipse(0, 0, Math.abs(i) * r * 0.3 + r * 0.05, r * 1.02, 0, 0, Math.PI * 2); c.stroke();
      }
      for (let i = -3; i <= 3; i++) {
        c.beginPath(); c.moveTo(-r, i * r * 0.28); c.quadraticCurveTo(0, i * r * 0.28 + r * 0.12, r, i * r * 0.28); c.stroke();
      }
    }
    drawFace(c, r, mood);
    c.restore();

    // gloss + rim
    c.fillStyle = 'rgba(255,255,255,.32)';
    c.beginPath(); c.ellipse(-r * 0.4, -r * 0.45, r * 0.24, r * 0.13, -0.65, 0, Math.PI * 2); c.fill();
    c.strokeStyle = mood.danger ? '#f04b8a' : 'rgba(0,0,0,.28)';
    c.lineWidth = mood.danger ? 3 : Math.max(1, r * 0.03);
    c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.stroke();
    c.restore();
  }

  function drawFace(c, r, mood) {
    const ex = r * 0.3, ey = -r * 0.02, er = Math.max(1.4, r * 0.085);
    const ink = '#161212';
    c.fillStyle = ink; c.strokeStyle = ink;
    c.lineCap = 'round';
    c.lineWidth = Math.max(1.1, r * 0.05);
    // cheeks
    c.fillStyle = 'rgba(255,90,120,.28)';
    for (const s of [-1, 1]) { c.beginPath(); c.ellipse(s * r * 0.5, r * 0.18, r * 0.13, r * 0.08, 0, 0, Math.PI * 2); c.fill(); }
    c.fillStyle = ink;
    // eyes
    for (const s of [-1, 1]) {
      if (mood.happy) {
        c.beginPath(); c.arc(s * ex, ey + er * 0.4, er * 1.1, Math.PI * 1.15, Math.PI * 1.85); c.stroke();
      } else if (mood.blink) {
        c.beginPath(); c.moveTo(s * ex - er, ey); c.lineTo(s * ex + er, ey); c.stroke();
      } else {
        c.beginPath(); c.arc(s * ex, ey, er, 0, Math.PI * 2); c.fill();
        c.fillStyle = 'rgba(255,255,255,.85)';
        c.beginPath(); c.arc(s * ex - er * 0.3, ey - er * 0.35, er * 0.35, 0, Math.PI * 2); c.fill();
        c.fillStyle = ink;
      }
    }
    // mouth
    const my = r * 0.2;
    if (mood.worried) {
      c.beginPath(); c.ellipse(0, my + r * 0.04, r * 0.07, r * 0.09, 0, 0, Math.PI * 2); c.fill();
    } else if (mood.happy) {
      c.beginPath(); c.arc(0, my - r * 0.02, r * 0.14, 0, Math.PI); c.closePath(); c.fill();
    } else {
      c.beginPath(); c.arc(0, my - r * 0.06, r * 0.12, Math.PI * 0.2, Math.PI * 0.8); c.stroke();
    }
  }

  let scale = 1, dpr = 1;
  function render(now) {
    const s = scale * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(s, 0, 0, s, PAD * s, 0);

    // background
    ctx.fillStyle = '#121212';
    ctx.fillRect(-PAD, 0, VW, VH);
    // jar glass
    const glass = ctx.createLinearGradient(0, 0, W, 0);
    glass.addColorStop(0, 'rgba(255,255,255,.05)');
    glass.addColorStop(0.15, 'rgba(255,255,255,.015)');
    glass.addColorStop(0.85, 'rgba(255,255,255,.015)');
    glass.addColorStop(1, 'rgba(255,255,255,.05)');
    ctx.fillStyle = glass;
    roundRectPath(0, RIM_Y, W, H - RIM_Y, 18);
    ctx.fill();
    // grid
    ctx.save();
    roundRectPath(0, RIM_Y, W, H - RIM_Y, 18); ctx.clip();
    ctx.strokeStyle = 'rgba(255,255,255,.025)';
    ctx.lineWidth = 1;
    for (let x = 24; x < W; x += 24) { ctx.beginPath(); ctx.moveTo(x, RIM_Y); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = RIM_Y + 24; y < H; y += 24) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    ctx.restore();

    // drop guide
    if (held !== null && !over) {
      const x = clampAim(aimX, held);
      ctx.strokeStyle = 'rgba(232,232,224,.14)';
      ctx.setLineDash([4, 6]);
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, HOLD_Y + FRUIT[held].r); ctx.lineTo(x, H); ctx.stroke();
      ctx.setLineDash([]);
    }

    // fruit
    const danger = dangerT / OVER_AFTER;
    for (const b of fruits) {
      if (b.blinkAt + 130 < now) b.blinkAt = now + 2000 + Math.random() * 5000;
      const top = b.position.y - b.circleRadius;
      drawFruit(ctx, b.tier, b.position.x, b.position.y, b.circleRadius, b.angle, {
        blink: now >= b.blinkAt,
        happy: b.happyUntil > simTime,
        worried: top < RIM_Y + 30 && simTime - b.born > 600,
        danger: b === culprit && danger > 0.15 && Math.floor(now / 140) % 2 === 0,
      });
    }

    // held fruit
    if (held !== null && !over) {
      const t = Math.min(1, (now - heldPopAt) / 180);
      const pop = 1 - Math.pow(1 - t, 3);
      const sway = Math.sin(now / 420) * 0.08;
      drawFruit(ctx, held, clampAim(aimX, held), HOLD_Y, FRUIT[held].r * (0.4 + 0.6 * pop), sway, { blink: Math.floor(now / 2600) % 3 === 0 && now % 2600 < 130 });
    }

    // particles
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, 1 - p.age / p.life);
      ctx.fillStyle = p.col;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // jar walls + rim
    ctx.strokeStyle = 'rgba(232,232,224,.28)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-1.5, RIM_Y - 14);
    ctx.lineTo(-1.5, H - 18);
    ctx.quadraticCurveTo(-1.5, H + 1.5, 18, H + 1.5);
    ctx.lineTo(W - 18, H + 1.5);
    ctx.quadraticCurveTo(W + 1.5, H + 1.5, W + 1.5, H - 18);
    ctx.lineTo(W + 1.5, RIM_Y - 14);
    ctx.stroke();
    // rim / overflow line
    const flash = danger > 0 && Math.floor(now / (danger > 0.6 ? 110 : 220)) % 2 === 0;
    ctx.strokeStyle = danger > 0 ? (flash ? '#f04b8a' : 'rgba(240,75,138,.4)') : 'rgba(240,75,138,.35)';
    ctx.lineWidth = danger > 0 ? 3 : 2;
    ctx.setLineDash([10, 8]);
    ctx.beginPath(); ctx.moveTo(0, RIM_Y); ctx.lineTo(W, RIM_Y); ctx.stroke();
    ctx.setLineDash([]);
    if (danger > 0.05 && !over) {
      ctx.fillStyle = '#f04b8a';
      ctx.font = '700 13px "DM Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`OVERFLOW ${((OVER_AFTER - dangerT) / 1000).toFixed(1)}s`, W - 8, RIM_Y - 8);
    }

    // floating score text
    ctx.textAlign = 'center';
    for (const t of texts) {
      const age = now - t.t0;
      const k = age / t.life;
      ctx.globalAlpha = Math.max(0, 1 - k * k);
      ctx.font = `800 ${t.size}px Syne, sans-serif`;
      ctx.fillStyle = t.col;
      ctx.strokeStyle = 'rgba(0,0,0,.6)';
      ctx.lineWidth = 3;
      const yy = t.y - age * 0.05;
      ctx.strokeText(t.txt, t.x, yy);
      ctx.fillText(t.txt, t.x, yy);
    }
    ctx.globalAlpha = 1;

    if (over) {
      ctx.fillStyle = 'rgba(8,8,8,.45)';
      ctx.fillRect(-PAD, 0, VW, VH);
    }
  }

  function roundRectPath(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + h - r);
    ctx.quadraticCurveTo(x, y + h, x + r, y + h);
    ctx.lineTo(x + w - r, y + h);
    ctx.quadraticCurveTo(x + w, y + h, x + w, y + h - r);
    ctx.lineTo(x + w, y);
    ctx.closePath();
  }

  function drawNext() {
    const c = nextCtx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, nextCv.width, nextCv.height);
    const sz = nextCv.width;
    // show relative size a bit: smallest still readable, biggest spawn fills the box
    const rr = sz * (0.22 + 0.06 * next);
    drawFruit(c, next, sz / 2, sz / 2 + sz * 0.05, rr, 0, {});
    $('nextName').textContent = FRUIT[next].name;
  }

  const ringCanvases = [];
  function buildRing() {
    const box = $('ring');
    FRUIT.forEach((F, i) => {
      const cv = document.createElement('canvas');
      cv.width = cv.height = 88;
      cv.title = F.name;
      box.appendChild(cv);
      ringCanvases.push(cv);
    });
    box.appendChild(YLN.el('<div class="arrowcell" title="two melons make jam">→ 🫙</div>'));
  }
  function drawRing() {
    ringCanvases.forEach((cv, i) => {
      const c = cv.getContext('2d');
      c.clearRect(0, 0, 88, 88);
      c.globalAlpha = i <= maxTier ? 1 : 0.22;
      drawFruit(c, i, 44, 47, 22 + i * 1.6, 0, {});
      c.globalAlpha = 1;
    });
  }

  function updateHud() {
    $('score').textContent = score.toLocaleString();
    $('best').textContent = Math.max(best, score).toLocaleString();
    $('pips').textContent = '●'.repeat(shakes) + '○'.repeat(MAX_SHAKES - shakes);
    $('shakeBtn').disabled = shakes <= 0 || over;
  }

  // ── layout ──
  function resize() {
    const mobile = matchMedia('(max-width: 760px)').matches;
    const jj = document.querySelector('.jj');
    const hud = document.querySelector('.hud');
    const availW = mobile ? jj.clientWidth : Math.min(560, jj.clientWidth - 284);
    // desktop: fit the whole jar below the title. phone: fit it under the hud
    // (the page scrolls the title away once on load, see below)
    const jarTop = jarWrap.getBoundingClientRect().top + window.scrollY;
    const availH = mobile ? window.innerHeight - hud.offsetHeight - 32 : window.innerHeight - jarTop - 20;
    const cssW = Math.max(220, Math.min(availW, Math.max(320, availH) * VW / VH));
    const cssH = cssW * VH / VW;
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    scale = cssW / VW;
  }
  window.addEventListener('resize', resize);

  // ── game over ──
  function gameOver() {
    if (over) return;
    over = true;
    held = null;
    sfx.over();
    const isBest = score > best;
    if (isBest) { best = score; YLN.save(KEY_BEST, best); sfx.best(); }
    const top = YLN.load(KEY_TOP, []);
    const entry = { score, fruit: maxTier, at: Date.now() };
    const list = (Array.isArray(top) ? top : []).concat(entry).sort((a, b) => b.score - a.score).slice(0, 5);
    YLN.save(KEY_TOP, list);
    updateHud();
    setTimeout(() => showOver(isBest, list, entry), 900);
  }

  function showOver(isBest, list, entry) {
    if (isBest && score > 0) YLN.confetti('#c8f04b');
    const fmt = ts => new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    const o = YLN.el(`<div class="overlay"><div class="box">
      <p class="eyebrow" style="opacity:1;animation:none;text-align:center">// jam jar · overflow</p>
      <h2 style="text-align:center">${isBest && score > 0 ? 'new <span>best!</span>' : 'the jar <span>overflowed</span>'}</h2>
      <div class="over-score">${score.toLocaleString()}</div>
      <p class="over-sub">biggest fruit: <strong style="color:${FRUIT[maxTier].c}">${FRUIT[maxTier].name}</strong></p>
      <div class="label" style="margin-bottom:6px">your top 5 (this browser)</div>
      <table class="tops">${list.map((r, i) => `<tr class="${r === entry ? 'me' : ''}"><td>${i + 1}.</td><td>${r.score.toLocaleString()}</td><td>${YLN.esc(FRUIT[r.fruit] ? FRUIT[r.fruit].name : '')} · ${fmt(r.at)}</td></tr>`).join('')}</table>
      <div class="row" style="justify-content:center">
        <a class="btn" href="/games/" style="text-decoration:none">← all games</a>
        <button class="btn accent big" data-again>play again →</button>
      </div>
      <p class="muted" style="text-align:center;font-size:10px;letter-spacing:.2em;text-transform:uppercase;margin-top:16px">space to play again</p>
    </div></div>`);
    document.body.appendChild(o);
    overOverlay = o;
    const again = () => { document.removeEventListener('keydown', onKey, true); newGame(); };
    const onKey = e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); again(); } };
    o.querySelector('[data-again]').onclick = again;
    setTimeout(() => document.addEventListener('keydown', onKey, true), 400);
  }

  // ── setup ──
  function newGame() {
    if (overOverlay) { overOverlay.remove(); overOverlay = null; }
    if (engine) { Events.off(engine); Composite.clear(engine.world, false); Engine.clear(engine); }
    fruits = new Set();
    mergeQ = [];
    simTime = 0;
    buildWorld();
    score = 0; shakes = 1; nextShakeAt = SHAKE_EVERY; maxTier = 0;
    chain = 0; lastMergeT = -1e9; dangerT = 0; culprit = null; over = false;
    particles = []; texts = [];
    held = randTier() % 3; // start small
    next = randTier();
    heldPopAt = performance.now();
    canDropAt = 0;
    drawNext(); drawRing(); updateHud();
  }

  let last = performance.now(), acc = 0;
  function frame(now) {
    const dt = Math.min(50, now - last);
    last = now;
    if (!over) {
      const dir = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
      if (dir) aimX = Math.max(0, Math.min(W, aimX + dir * 0.42 * dt));
      acc += dt;
      while (acc >= STEP) { stepSim(); acc -= STEP; if (over) { acc = 0; break; } }
    }
    for (const p of particles) { p.age += dt; p.vy += 0.0007 * dt; p.x += p.vx * dt; p.y += p.vy * dt; }
    particles = particles.filter(p => p.age < p.life);
    texts = texts.filter(t => now - t.t0 < t.life);
    render(now);
    requestAnimationFrame(frame);
  }

  buildRing();
  syncMute();
  resize();
  if (matchMedia('(max-width: 760px)').matches) {
    // on a phone, bring the hud + jar into view so the whole jar fits on screen
    setTimeout(() => {
      const hudTop = document.querySelector('.hud').getBoundingClientRect().top + window.scrollY;
      if (window.scrollY < 4) window.scrollTo({ top: hudTop - 8, behavior: 'smooth' });
    }, 350);
  }
  newGame();
  requestAnimationFrame(frame);
})();
