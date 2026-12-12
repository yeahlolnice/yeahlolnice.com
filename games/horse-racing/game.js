/* ─────────────────────────────────────────────
   Horse Racing — yeahlolnice games night

   Fairness: every runner is identical under the hood. Each race is a
   little physics simulation where all eight horses draw their pace,
   late kick, wobble and bad luck from the same dice, so each one wins
   1 time in 8. The names, stats, form and gossip on the cards are made
   up and never touch the simulation.
   ───────────────────────────────────────────── */
(() => {
  const $ = id => document.getElementById(id);
  const esc = YLN.esc;
  const N = 8, START = 1000, CHIPS = [10, 50, 100, 500];
  const BET_TYPES = {
    win: { label: 'win', num: 6, den: 1, odds: '6:1' },
    place: { label: 'top 3', num: 3, den: 2, odds: '3:2' },
    last: { label: 'last', num: 6, den: 1, odds: '6:1' },
  };
  const HORSE_M = 2.4;   // one horse length, metres
  const STRIDE = 11;     // metres per gallop cycle (race time is sped up, so strides are long)
  const PHOTO_M = 0.45;  // closer than this at the line = photo finish
  const SLOWMO_M = 1.0;  // closer than this = slow motion over the line

  // ───────────────────────── the race itself ─────────────────────────
  // <sim>
  function simulateRace(L, T, N, rnd) {
    const dt = 1 / 60, base = L / T;
    const amp = 0.75 * Math.min(1, 1100 / L); // keep the pack about as tight in a long race as a short one
    const gauss = () => { let u = 0; while (!u) u = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd()); };
    const H = [];
    for (let i = 0; i < N; i++) H.push({
      jump: 0.05 + rnd() * 0.3 + (rnd() < 0.08 ? 0.4 : 0), // reaction out of the gates (and the odd dozy one)
      style: (rnd() * 2 - 1) * amp, // + goes hard early and tires, − sits back and finishes strong
      kickAt: 0.55 + rnd() * 0.35,  // where they find another gear
      kick: rnd() * 0.07 * amp,
      ou: gauss() * 0.02 * amp,     // moment-to-moment wobble
      surge: 0, stum: 0, v: 0, x: 0, fin: null,
      pullUp: L + 24 + rnd() * 10,  // where they ease down after the line
    });
    const xs = H.map(() => [0]), stumbles = [];
    const stumbleRate = 0.035 / T;  // about a 3.5% chance per horse per race
    const maxSteps = Math.ceil((T * 3 + 10) / dt);
    let t = 0;
    for (let step = 0; step < maxSteps; step++) {
      let running = false;
      for (let i = 0; i < N; i++) {
        const h = H[i], p = Math.min(1, h.x / L);
        h.ou += -0.8 * h.ou * dt + 0.035 * amp * Math.sqrt(dt) * gauss();
        h.surge *= Math.exp(-dt / 1.6);
        h.stum *= Math.exp(-dt / 0.6);
        if (h.fin === null && p > 0.1) {
          if (rnd() < 0.07 * dt) h.surge += (0.04 + rnd() * 0.04) * amp;
          if (p < 0.92 && rnd() < stumbleRate * dt) { h.stum = 0.35; stumbles.push({ t, h: i }); }
        }
        let f = 1 + h.style * 0.045 * Math.cos(Math.PI * p) + h.ou + h.surge - h.stum;
        if (p > h.kickAt) f += h.kick * Math.min(1, (p - h.kickAt) / 0.08);
        let target = t < h.jump ? 0 : base * f;
        if (h.fin !== null) target = base * Math.max(0, Math.min(1, (h.pullUp - h.x) / 30));
        const tau = h.x < base * 0.8 ? 0.45 : 0.25;
        h.v += (target - h.v) * (1 - Math.exp(-dt / tau));
        const px = h.x;
        h.x += h.v * dt;
        if (h.fin === null && h.x >= L) h.fin = t + dt * (L - px) / (h.x - px);
        xs[i].push(h.x);
        if (h.fin === null || t < h.fin + 3) running = true;
      }
      t += dt;
      if (!running) break;
    }
    H.forEach(h => { if (h.fin === null) h.fin = t + (L - h.x) / base + 1; });
    const fin = H.map(h => h.fin);
    const order = [...Array(N).keys()].sort((a, b) => fin[a] - fin[b]);
    return { dt, base, L, T, xs: xs.map(a => Float32Array.from(a)), fin, order, jump: H.map(h => h.jump), stumbles };
  }

  // rank key at frame k: finished horses by finish time, everyone else by distance
  function rankKey(r, i, k) { return r.fin[i] <= k * r.dt ? 1e9 - r.fin[i] : r.xs[i][k]; }

  // lead changes that stick for at least 0.4s, once the leader is past fromP of the trip
  function leadChanges(r, fromP = 0.15) {
    const { xs, dt, L, fin, order } = r, frames = xs[0].length;
    const out = [];
    let cur = -1, cand = -1, held = 0;
    for (let k = 0; k < frames; k++) {
      let best = 0;
      for (let i = 1; i < xs.length; i++) if (rankKey(r, i, k) > rankKey(r, best, k)) best = i;
      if (best === cand) held++; else { cand = best; held = 1; }
      if (held === 24 && cand !== cur) {
        if (cur !== -1 && xs[cand][k] > L * fromP && xs[cand][k] < L) out.push({ t: (k - 23) * dt, h: cand, from: cur });
        cur = cand;
      }
      if (k * dt > fin[order[0]]) break;
    }
    return out;
  }

  // How exciting a race is. It never looks at WHICH horse did what, only at
  // the shape of the race, so picking the most exciting of a few keeps every
  // horse's chance exactly equal.
  function raceDrama(r, rnd) {
    const { fin, order, base } = r;
    const m1 = (fin[order[1]] - fin[order[0]]) * base;
    const m4 = (fin[order[3]] - fin[order[0]]) * base;
    const lc = leadChanges(r).length;
    return Math.min(lc, 6) * 0.7 + (m1 < 0.6 ? 2.5 : m1 < 2 ? 1.5 : m1 < 5 ? 0.6 : 0) + (m4 < 7 ? 1 : 0) + rnd() * 2.5;
  }

  function pickRace(L, T, N, rnd, tries = 8) {
    let best = null, bestScore = -Infinity;
    for (let i = 0; i < tries; i++) {
      const r = simulateRace(L, T, N, rnd);
      const s = raceDrama(r, rnd);
      if (s > bestScore) { bestScore = s; best = r; }
    }
    return best;
  }
  // </sim>

  // ───────────────────────── made-up horses ─────────────────────────
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const rint = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  const ADJ = ['Midnight', 'Thunder', 'Lucky', 'Sneaky', 'Golden', 'Rusty', 'Cheeky', 'Velvet', 'Silent', 'Wobbly', 'Electric', 'Lazy', 'Furious', 'Sparkly', 'Grumpy', 'Turbo', 'Sleepy', 'Royal', 'Dusty', 'Spicy', 'Bold', 'Feral', 'Polite', 'Crispy', 'Secret', 'Cosmic', 'Humble', 'Rowdy', 'Frosty', 'Saucy', 'Mighty', 'Soggy'];
  const NOUN = ['Biscuit', 'Pavlova', 'Wombat', 'Lamington', 'Comet', 'Meat Pie', 'Dropbear', 'Sausage', 'Echidna', 'Tornado', 'Bin Chicken', 'Galah', 'Rocket', 'Pancake', 'Kookaburra', 'Duchess', 'Bandit', 'Pickle', 'Noodle', 'Magpie', 'Cyclone', 'Thong', 'Esky', 'Dingo', 'Mango', 'Possum', 'Ute', 'Damper', 'Quokka', 'Spud', 'Brumby', 'Jaffle'];
  const TITLE = ['Sir', 'Lady', 'Captain', 'Big', 'Little', 'Lord', 'Aunty', 'Professor', 'Old Mate'];
  const SUFFIX = ['Express', 'Supreme', 'Deluxe', 'Junior', 'the Third', 'Returns', 'Unleashed'];
  const WHO = ['Mum', 'Sharon', 'The Boss', 'Kevin', 'Nan', 'Barry', 'Dad', 'Shazza', 'Bazza', 'Davo'];
  const WHOLE = ['No Worries Mate', 'Yeah Nah', 'Sausage Sizzle', 'Arvo Nap', 'Hold My Beer', 'Flat White', 'Big Brekkie', 'Fair Dinkum', 'Servo Pie', 'Budgie Smuggler', 'Full Send', 'Bloody Oath', 'Chuck A Sickie', 'Spare Oar', 'Not Today Mate', 'Shoey', 'Sunburnt Knees', 'Dad Joke', 'Group Chat', 'Second Brekkie', 'Reply All', 'Out Of Office'];
  const JF = ['J.', 'K.', 'M.', 'T.', 'S.', 'R.', 'B.', 'D.', 'A.', 'L.', 'C.', 'P.'];
  const JL = ['McFast', 'Hooves', 'Galloway', 'Saddleworth', 'Trotter', 'Whipsnade', 'Fetlock', 'Stirrup', 'Canter', 'Reins', 'Furlong', 'Bridle', 'Paddock', 'Jumpwell', 'Haybale', 'Gee-Up'];
  const NOTES = [
    'loves a firm track', 'hates getting the feet wet', 'spooked by umbrellas', 'ate a whole esky lid last week',
    'runs faster for carrots', 'once beat a ute in a drag race', 'trainer reckons this is the one', 'sulks unless in front',
    'refused to get on the float twice', 'plays up to the crowd', 'easily distracted by seagulls', 'won a race in 2019. allegedly.',
    'owned by a syndicate of 42 plumbers', 'sneezes at the start', 'prefers going left', 'has never seen the ocean',
    'fresh up after a long spell', 'first time in blinkers', 'very good horse', 'knows exactly what it did',
    'jockey is on a three-race streak', 'bit the vet. twice.', 'got a new haircut for this', 'the punters\' sentimental pick',
    'favourite song: anything by the yard band', 'raced in the bush circuit for years', 'unbeaten in the rain. raced once.', 'looked a bit sleepy in the mounting yard',
  ];
  const TRACKS = ['firm', 'good', 'good', 'good', 'soft', 'heavy'];
  const SPONSOR = ['Servo Pie', 'Sausage Sizzle', 'Backyard Cricket', 'Flat White', 'Big Brekkie', 'Bin Night', 'Dad Joke', 'Group Chat', 'Long Weekend', 'Lost Thong', 'Cold Pizza', 'Spare Room', 'Hills Hoist', 'Arvo Nap'];
  const KIND = ['Cup', 'Stakes', 'Plate', 'Handicap', 'Classic', 'Derby', 'Sprint', 'Quality'];
  // saddle cloth colours by barrier number
  const CLOTH = [['#d6293b', '#fff'], ['#efefe6', '#111'], ['#2f6fd6', '#fff'], ['#f2d43a', '#111'], ['#2f9d4e', '#fff'], ['#151515', '#f2d43a'], ['#f08a2b', '#111'], ['#f07ab4', '#111']];
  const SILK = ['#d6293b', '#2f6fd6', '#f2d43a', '#2f9d4e', '#f2f2ea', '#1a1a1a', '#f08a2b', '#a46bff', '#f07ab4', '#4bc8f0', '#8b1e3f', '#c8f04b', '#123a7a'];
  const PATTERNS = ['solid', 'hoops', 'sash', 'stripes', 'halves'];
  const COATS = [
    { n: 'bay', body: '#7a4220', mane: '#18110d', leg: '#1d1510' },
    { n: 'chestnut', body: '#a3501f', mane: '#7a3512', leg: '#93461b' },
    { n: 'grey', body: '#a9a7a1', mane: '#e4e2dc', leg: '#86847f' },
    { n: 'black', body: '#26201c', mane: '#100c0a', leg: '#1a1512' },
    { n: 'palomino', body: '#c9a050', mane: '#f1e6c8', leg: '#b38b40' },
    { n: 'brown', body: '#4e2e1b', mane: '#1b120c', leg: '#22170f' },
  ];

  function horseName() {
    for (;;) {
      const r = Math.random();
      let n;
      if (r < 0.36) n = `${pick(ADJ)} ${pick(NOUN)}`;
      else if (r < 0.52) n = `${pick(TITLE)} ${pick(NOUN)}`;
      else if (r < 0.62) n = `${pick(NOUN)} ${pick(SUFFIX)}`;
      else if (r < 0.74) n = `${pick(WHO)}'s ${pick(NOUN)}`;
      else if (r < 0.8) n = `Don't Tell ${pick(WHO)}`;
      else n = pick(WHOLE);
      if (n.length <= 20) return n;
    }
  }

  function makeField() {
    const used = new Set(), notes = YLN.shuffle([...NOTES]);
    return [...Array(N)].map((_, i) => {
      let name;
      do name = horseName(); while (used.has(name));
      used.add(name);
      const a = pick(SILK);
      let b; do b = pick(SILK); while (b === a);
      return {
        i, name,
        jockey: `${pick(JF)} ${pick(JL)}`,
        age: rint(3, 8),
        kg: (54 + Math.random() * 6).toFixed(1),
        stats: { speed: rint(3, 10), stamina: rint(3, 10), gate: rint(3, 10), grit: rint(3, 10) },
        form: [...Array(5)].map(() => Math.random() < 0.08 ? 'x' : rint(1, 9)).join('-'),
        note: notes[i],
        cloth: CLOTH[i],
        silk: { a, b, pattern: pick(PATTERNS) },
        coat: pick(COATS),
        socks: [0, 1, 2, 3].filter(() => Math.random() < 0.22),
        seed: Math.random() * 10,
      };
    });
  }

  function silkCss(s) {
    const { a, b } = s;
    switch (s.pattern) {
      case 'hoops': return `repeating-linear-gradient(180deg, ${a} 0 5px, ${b} 5px 10px)`;
      case 'sash': return `linear-gradient(135deg, ${a} 36%, ${b} 36% 60%, ${a} 60%)`;
      case 'stripes': return `repeating-linear-gradient(90deg, ${a} 0 5px, ${b} 5px 10px)`;
      case 'halves': return `linear-gradient(90deg, ${a} 50%, ${b} 50%)`;
      default: return `linear-gradient(180deg, ${b} 0 22%, ${a} 22%)`;
    }
  }

  const badge = h => `<span class="cn" style="--cc:${h.cloth[0]};--ct:${h.cloth[1]}">${h.i + 1}</span>`;
  const nm = h => `${badge(h)}<b>${esc(h.name)}</b>`;

  function marginText(m) {
    if (m < 0.1) return 'a nose';
    if (m < 0.25) return 'a short head';
    if (m < 0.45) return 'a head';
    if (m < 0.75) return 'a neck';
    const l = Math.round(m / HORSE_M * 4) / 4;
    if (l > 12) return 'a long way';
    const whole = Math.floor(l), frac = ['', '¼', '½', '¾'][Math.round((l - whole) * 4)];
    const txt = (whole || '') + frac || '¼';
    return `${txt} length${l > 1 ? 's' : ''}`;
  }

  // ───────────────────────── state ─────────────────────────
  let players = [], cur = 0, chip = 50, bets = {}, lastBets = {};
  let raceNo = 0, totalRaces = 8;
  let field = [], race = null, info = null;
  let phase = 'bet';               // bet | race | done
  let playT = 0, ff = false, calls = [], callIdx = 0, flashAt = -1, photoShown = false;

  const staked = i => Object.values(bets).reduce((s, b) => s + (b[i] || 0), 0);
  const anyBets = () => Object.values(bets).some(b => Object.values(b).some(a => a > 0));

  // ───────────────────────── UI: field cards ─────────────────────────
  function buildField() {
    const f = $('field');
    f.className = 'field';
    f.innerHTML = field.map(h => `
      <div class="horse" data-h="${h.i}" style="--cc:${h.cloth[0]};--ct:${h.cloth[1]}">
        <span class="pos"></span>
        <span class="silk" style="background:${silkCss(h.silk)}" title="silks"></span>
        <div class="hh">
          <span class="cloth">${h.i + 1}</span>
          <div><div class="hn">${esc(h.name)}</div><div class="hj">${esc(h.jockey)} · ${h.age}yo ${h.coat.n} · ${h.kg}kg</div></div>
        </div>
        <div class="stats">
          ${Object.entries(h.stats).map(([k, v]) => `<span>${k}</span><i style="--v:${v}"></i>`).join('')}
        </div>
        <div class="form">form <b>${h.form}</b></div>
        <div class="note">“${esc(h.note)}”</div>
        <div class="betbtns">
          ${Object.entries(BET_TYPES).map(([k, b]) => `<button class="bb" data-key="${k}:${h.i}" title="${b.label} · pays ${b.odds}"><span class="t">${b.label}</span><span class="o">${b.odds}</span><div class="stack"></div></button>`).join('')}
        </div>
      </div>`).join('');
  }

  function renderBets() {
    document.querySelectorAll('.bb').forEach(btn => {
      const b = bets[btn.dataset.key] || {};
      btn.querySelector('.stack').innerHTML = Object.entries(b).filter(([, a]) => a > 0)
        .map(([i, a]) => `<span class="dot" style="background:${players[i].color}" title="${esc(players[i].name)}">${a >= 1000 ? (a / 1000).toFixed(1) + 'k' : a}</span>`).join('');
      btn.disabled = phase !== 'bet';
    });
    const tot = players.reduce((s, _, i) => s + staked(i), 0);
    $('totalOnTable').textContent = tot ? `${tot.toLocaleString()} on the table` : '';
  }

  function renderTop() {
    YLN.scorebar($('scorebar'), players, {
      active: cur,
      score: (p, i) => `${p.chips.toLocaleString()} chips${staked(i) ? ` · ${staked(i)} bet` : ''}`,
      out: (p, i) => p.chips === 0 && !staked(i),
    });
    [...$('scorebar').children].forEach((el, i) => el.onclick = () => select(i));
    $('who').textContent = players[cur]?.name || '';
    $('who').style.color = players[cur]?.color;
    document.querySelectorAll('.chipsel .chip').forEach(c => c.classList.toggle('sel', +c.dataset.v === chip));
    $('raceName').textContent = info ? `race ${raceNo + 1} of ${totalRaces}` : '';
    $('raceInfo').textContent = info ? `${info.name} · ${info.L}m · track ${info.track}` : '';
  }

  function select(i) { if (i < players.length) { cur = i; renderTop(); } }

  function place(key, remove) {
    if (phase !== 'bet') return;
    const p = players[cur];
    bets[key] = bets[key] || {};
    if (remove) {
      p.chips += bets[key][cur] || 0;
      delete bets[key][cur];
    } else {
      const amt = Math.min(chip, p.chips);
      if (amt <= 0) { YLN.toast(`${esc(p.name)} is out of chips 💸`); return; }
      p.chips -= amt;
      bets[key][cur] = (bets[key][cur] || 0) + amt;
    }
    renderBets(); renderTop();
  }

  $('field').addEventListener('click', e => { const b = e.target.closest('.bb'); if (b) place(b.dataset.key, false); });
  $('field').addEventListener('contextmenu', e => { const b = e.target.closest('.bb'); if (b) { e.preventDefault(); place(b.dataset.key, true); } });

  CHIPS.forEach(v => {
    const b = document.createElement('button');
    b.className = `chip c${v}`; b.dataset.v = v; b.textContent = v;
    b.onclick = () => { chip = v; renderTop(); };
    $('chipsel').appendChild(b);
  });

  $('clearMine').onclick = () => {
    if (phase !== 'bet') return;
    Object.values(bets).forEach(b => { if (b[cur]) { players[cur].chips += b[cur]; delete b[cur]; } });
    renderBets(); renderTop();
  };
  $('rebet').onclick = () => {
    if (phase !== 'bet') return;
    const skipped = [];
    Object.entries(lastBets).forEach(([key, b]) => Object.entries(b).forEach(([i, a]) => {
      const p = players[i];
      if (!p) return;
      if (p.chips >= a) { p.chips -= a; bets[key] = bets[key] || {}; bets[key][i] = (bets[key][i] || 0) + a; }
      else if (!skipped.includes(p.name)) skipped.push(p.name);
    }));
    if (skipped.length) YLN.toast(`not enough chips to rebet for ${skipped.map(esc).join(', ')}`);
    renderBets(); renderTop();
  };

  function say(html) {
    const box = $('call');
    const prev = box.querySelector('.now');
    box.innerHTML = `<div class="prev">${prev && !prev.classList.contains('muted') ? prev.innerHTML : ''}</div><div class="now">${html}</div>`;
  }
  function sayQuiet(text) {
    $('call').innerHTML = `<div class="prev"></div><div class="now muted" style="font-size:13px;font-family:'DM Mono',monospace;font-weight:400">${text}</div>`;
  }

  // ───────────────────────── commentary ─────────────────────────
  function buildCalls(r, F) {
    const { xs, dt, L, fin, order, base } = r;
    const frames = xs[0].length;
    const out = [];
    const add = (t, pr, text) => out.push({ t, pr, text });
    const leaderAt = d => { // first time anyone reaches distance d
      for (let k = 0; k < frames; k++) for (let i = 0; i < N; i++) if (xs[i][k] >= d) return k;
      return frames - 1;
    };
    const rankAt = k => [...Array(N).keys()].sort((a, b) => rankKey(r, b, k) - rankKey(r, a, k));

    add(0.15, 3, pick(["And they're off!", "They're away!", "And they jump!", "The gates fly open!"]));
    const slow = r.jump.indexOf(Math.max(...r.jump));
    if (r.jump[slow] > 0.38) add(1.1, 2, `${nm(F[slow])} missed the kick and is giving them a start!`);

    const k1 = Math.round(2.2 / dt), o1 = rankAt(k1);
    add(k1 * dt, 1, `${nm(F[o1[0]])} shows out early from ${nm(F[o1[1]])}.`);

    for (const c of leadChanges(r, 0.08)) add(c.t, 1, pick([
      `${nm(F[c.h])} hits the front!`, `${nm(F[c.h])} takes over!`, `Here's ${nm(F[c.h])} to lead!`,
      `${nm(F[c.h])} grabs it from ${nm(F[c.from])}!`, `${nm(F[c.h])} pokes a nose in front!`,
    ]));
    for (const s of r.stumbles) add(s.t + 0.1, 3, pick([`Oh no! ${nm(F[s.h])} has stumbled!`, `${nm(F[s.h])} nearly goes down!`, `${nm(F[s.h])} clips a heel and loses ground!`]));

    // big movers: up three or more places in 2.5s and now in the top three
    const lastMove = {};
    for (let k = Math.round(4 / dt); k * dt < fin[order[0]] - 1; k += 30) {
      const now = rankAt(k), then = rankAt(k - Math.round(2.5 / dt));
      for (let p = 0; p < 3; p++) {
        const h = now[p], was = then.indexOf(h);
        if (was - p >= 3 && !(lastMove[h] > k * dt - 6)) {
          lastMove[h] = k * dt;
          add(k * dt, 1, pick([`${nm(F[h])} is flying down the outside!`, `Look at ${nm(F[h])} go!`, `${nm(F[h])} storms into it!`, `${nm(F[h])} is making ground fast!`]));
        }
      }
    }

    const kh = leaderAt(L / 2), oh = rankAt(kh);
    add(kh * dt, 2, `Halfway: ${nm(F[oh[0]])} leads ${nm(F[oh[1]])} and ${nm(F[oh[2]])}.`);

    const toGo = L >= 1400 ? 300 : 200;
    const kg = leaderAt(L - toGo), og = rankAt(kg);
    const gap = xs[og[0]][kg] - xs[og[1]][kg];
    add(kg * dt, 2, gap > 6
      ? `${toGo} to go and ${nm(F[og[0]])} has kicked clear! Can they hold on?`
      : `${toGo} to go! ${nm(F[og[0]])}, ${nm(F[og[1]])}, ${nm(F[og[2]])}… anyone's race!`);

    const w = order[0], m1 = (fin[order[1]] - fin[w]) * base;
    let verdictT = fin[w];
    if (m1 < PHOTO_M) {
      add(fin[w], 4, `${nm(F[w])} and ${nm(F[order[1]])} hit the line together! It's a photo!`);
      verdictT = fin[order[1]] + 1.1;
      add(verdictT, 4, `The photo says… ${nm(F[w])} by ${marginText(m1)}!`);
    } else {
      add(fin[w], 4, m1 < 2.5 ? `${nm(F[w])} holds on by ${marginText(m1)}!` : `${nm(F[w])} wins it by ${marginText(m1)}!`);
    }
    const lastH = order[N - 1];
    add(Math.max(fin[lastH], verdictT + 1.8), 3, pick([`…and ${nm(F[lastH])} brings up the rear.`, `${nm(F[lastH])} finally wanders home last.`, `${nm(F[lastH])} gets the wooden spoon.`]));

    out.sort((a, b) => a.t - b.t);
    const keep = [];
    let lastT = -9;
    for (const e of out) {
      if (e.pr >= 3 || e.t - lastT >= 2.2) { keep.push(e); lastT = e.t; }
    }
    return keep;
  }

  // ───────────────────────── the track (canvas) ─────────────────────────
  const cv = $('track'), ctx = cv.getContext('2d');
  let W = 0, H = 0;
  function resize() {
    const w = Math.max(280, Math.floor(cv.parentElement.getBoundingClientRect().width));
    const h = Math.round(Math.max(330, Math.min(540, w * 0.54)));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    W = w; H = h;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    cv.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize);

  function geo() {
    const ppm = Math.max(14, W / 36);
    const trackTop = Math.round(H * 0.33), trackBot = H - 34;
    return { ppm, view: W / ppm, trackTop, trackBot, laneH: (trackBot - trackTop - 8) / N };
  }
  const laneY = (g, i) => g.trackTop + g.laneH * (i + 1) + 1;
  const laneScale = i => 0.84 + 0.16 * i / (N - 1);

  // cheap deterministic hash for the crowd and lights
  const hash = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

  function shade(hex, k) {
    const n = parseInt(hex.slice(1), 16);
    const f = c => Math.max(0, Math.min(255, Math.round(c * k)));
    return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
  }

  function ellipse(x, y, rx, ry, rot = 0) { ctx.beginPath(); ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2); }

  function drawBackground(g, camX, L, nowS) {
    const { trackTop, trackBot, ppm, view } = g;
    const sky = ctx.createLinearGradient(0, 0, 0, trackTop);
    sky.addColorStop(0, '#05070b'); sky.addColorStop(1, '#121821');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, trackTop);

    // floodlight towers (slow parallax)
    const standTop = trackTop * 0.5;
    const p1 = camX * ppm * 0.25, sp = 380;
    for (let k = Math.floor(p1 / sp) - 1; k * sp - p1 < W + sp; k++) {
      const x = k * sp - p1 + 90;
      ctx.strokeStyle = '#1d232c'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(x, standTop + 6); ctx.lineTo(x, 40); ctx.stroke();
      const glow = ctx.createRadialGradient(x, 38, 2, x, 38, 70);
      glow.addColorStop(0, 'rgba(255,250,225,.55)'); glow.addColorStop(1, 'rgba(255,250,225,0)');
      ctx.fillStyle = glow; ctx.fillRect(x - 70, -32, 140, 140);
      ctx.fillStyle = '#fffbe6'; ctx.fillRect(x - 11, 34, 22, 6);
    }

    // grandstand + crowd (medium parallax)
    const p2 = camX * ppm * 0.5;
    ctx.fillStyle = '#0c1016';
    ctx.fillRect(0, standTop, W, trackTop - standTop);
    ctx.fillStyle = '#161c25';
    ctx.beginPath(); ctx.moveTo(0, standTop); ctx.lineTo(W, standTop); ctx.lineTo(W, standTop - 10); ctx.lineTo(0, standTop - 4); ctx.fill();
    const cols = ['#c8f04b', '#f04b8a', '#4bc8f0', '#e8e8e0', '#f0b84b', '#a46bff', '#5a6270', '#3a414c'];
    const rows = Math.max(3, Math.floor((trackTop - standTop - 14) / 7));
    const c0 = Math.floor(p2 / 6);
    for (let c = c0; (c * 6 - p2) < W; c++) {
      const x = c * 6 - p2;
      if (((c % 60) + 60) % 60 < 2) { ctx.fillStyle = '#1b222c'; ctx.fillRect(x, standTop, 3, trackTop - standTop); continue; }
      for (let r = 0; r < rows; r++) {
        const hv = hash(c * 31 + r * 7);
        if (hv < 0.25) continue;
        const bounce = phase === 'race' && hv > 0.85 ? Math.abs(Math.sin(nowS * 9 + hv * 20)) * 2 : 0;
        ctx.fillStyle = cols[Math.floor(hash(c * 13 + r * 3) * cols.length)];
        ctx.globalAlpha = 0.35 + hv * 0.4;
        ctx.fillRect(x, standTop + 6 + r * 7 - bounce, 3, 3);
      }
    }
    ctx.globalAlpha = 1;

    // turf with mowing stripes
    ctx.fillStyle = '#163a1f';
    ctx.fillRect(0, trackTop, W, trackBot - trackTop);
    const sw = 6;
    ctx.fillStyle = '#1b4526';
    for (let m = Math.floor(camX / sw) * sw; m < camX + view + sw; m += sw) {
      if (Math.floor(m / sw) % 2) ctx.fillRect((m - camX) * ppm, trackTop, sw * ppm + 1, trackBot - trackTop);
    }
    const shadeTop = ctx.createLinearGradient(0, trackTop, 0, trackBot);
    shadeTop.addColorStop(0, 'rgba(0,0,0,.35)'); shadeTop.addColorStop(0.3, 'rgba(0,0,0,0)');
    ctx.fillStyle = shadeTop; ctx.fillRect(0, trackTop, W, trackBot - trackTop);

    // far rail with distance boards
    rail(g, camX, trackTop - 9, 0.75);
    for (let d = 100; d < L; d += 100) {
      const x = (L - d - camX) * ppm;
      if (x < -30 || x > W + 30) continue;
      ctx.fillStyle = '#d8d8cc'; ctx.fillRect(x - 1, trackTop - 34, 2, 26);
      ctx.fillStyle = d % 200 ? '#efefe6' : '#c8f04b';
      ctx.fillRect(x - 15, trackTop - 46, 30, 15);
      ctx.fillStyle = '#0e0e0e'; ctx.font = '700 10px "DM Mono", monospace'; ctx.textAlign = 'center';
      ctx.fillText(d, x, trackTop - 35);
    }

    // finish line across the track
    const fx = (L - camX) * ppm;
    if (fx > -40 && fx < W + 40) {
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      ctx.fillRect(fx - 2, trackTop, 4, trackBot - trackTop);
      ctx.fillStyle = '#efefe6'; ctx.fillRect(fx - 2, trackTop - 70, 4, 62);
      ctx.fillStyle = '#d6293b'; ellipse(fx, trackTop - 72, 13, 13); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = '800 8px Syne, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('WIN', fx, trackTop - 69);
    }
  }

  function rail(g, camX, y, alpha) {
    const { ppm, view } = g;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#d9d9cf';
    for (let m = Math.floor(camX / 3) * 3; m < camX + view + 3; m += 3) ctx.fillRect((m - camX) * ppm - 1, y, 2, 11);
    ctx.fillStyle = '#efefe6'; ctx.fillRect(0, y, W, 3);
    ctx.globalAlpha = 1;
  }

  function drawGates(g, camX) {
    const x0 = (-2.2 - camX) * g.ppm, x1 = (0.6 - camX) * g.ppm;
    if (x1 < -10 || x0 > W) return;
    const top = g.trackTop - 22, bot = g.trackBot - 4;
    ctx.fillStyle = '#3a414c'; ctx.fillRect(x0, top, x1 - x0, 7);
    ctx.fillStyle = '#2a3038';
    for (let i = 0; i <= N; i++) {
      const y = g.trackTop + g.laneH * i + 2;
      ctx.fillRect(x0, y - 2, x1 - x0, 3);
    }
    ctx.fillStyle = '#4a525e';
    ctx.fillRect(x0 - 2, top, 4, bot - top);
  }
  function drawGateDoors(g, camX) {
    const x1 = (0.6 - camX) * g.ppm;
    ctx.fillStyle = 'rgba(200,240,75,.85)';
    for (let i = 0; i < N; i++) {
      const y = g.trackTop + g.laneH * i + 4;
      ctx.fillRect(x1 - 3, y, 3, g.laneH - 3);
    }
  }

  function drawLeg(rx, ry, a, bend, front, col, sock) {
    const kx = rx + Math.sin(a) * 20, ky = ry + Math.cos(a) * 20;
    const a2 = a - bend * (front ? 1 : 0.7) + (front ? 0 : 0.18);
    const fx = kx + Math.sin(a2) * 23, fy = ky + Math.cos(a2) * 23;
    ctx.strokeStyle = col; ctx.lineCap = 'round';
    ctx.lineWidth = front ? 7 : 8.5;
    ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(kx, ky); ctx.stroke();
    ctx.lineWidth = 4.2;
    ctx.beginPath(); ctx.moveTo(kx, ky); ctx.lineTo(fx, fy); ctx.stroke();
    if (sock) {
      ctx.strokeStyle = '#ecebe4';
      const sx = kx + (fx - kx) * 0.5, sy = ky + (fy - ky) * 0.5;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(fx, fy); ctx.stroke();
    }
    ctx.fillStyle = '#111';
    ellipse(fx + 1, fy, 3.2, 2.2, a2); ctx.fill();
  }

  // a galloping horse with jockey, facing right, feet at (x, y), s = length in px
  function drawHorse(h, x, y, s, phase_, move, nowS) {
    const u = s / 100;
    const coat = h.coat, silk = h.silk;
    ctx.save();
    ctx.translate(x, y); ctx.scale(u, u);

    ctx.fillStyle = 'rgba(0,0,0,.33)';
    ellipse(2, 1, 44, 5); ctx.fill();

    const bob = move > 0.05 ? -Math.abs(Math.sin(phase_)) * 3.2 * move : Math.sin(nowS * 1.6 + h.seed) * 0.5;
    const legs = [ // rootX, phase offset, front?, far side?, index
      [-20, 0.0, false, true, 0], [21, 2.0, true, true, 1],
      [-15, 0.6, false, false, 2], [25, 2.6, true, false, 3],
    ];
    const legPose = L => {
      const ph = phase_ + L[1];
      const a = move * 0.62 * Math.sin(ph) + (L[2] ? 0.06 : -0.08) * (1 - move);
      const bend = move * Math.max(0, Math.cos(ph)) * 1.25;
      return [a, bend];
    };
    // far legs
    legs.filter(L => L[3]).forEach(L => { const [a, b] = legPose(L); drawLeg(L[0], -44 + bob, a, b, L[2], shade(coat.leg, 0.6), h.socks.includes(L[4])); });

    // tail
    const sway = move > 0.05 ? Math.sin(phase_ * 0.5) * 4 : Math.sin(nowS * 2.3 + h.seed) * 3;
    ctx.strokeStyle = coat.mane; ctx.lineWidth = 6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-31, -55 + bob); ctx.quadraticCurveTo(-46, -55 + bob, -51 - move * 5, -36 + sway - move * 8); ctx.stroke();

    // body
    ctx.fillStyle = coat.body;
    ellipse(0, -51 + bob, 30, 13); ctx.fill();
    ellipse(-19, -52 + bob, 15, 14); ctx.fill();
    ellipse(19, -51 + bob, 15, 14.5); ctx.fill();

    // neck + head (nods with the stride)
    ctx.save();
    ctx.translate(22, -58 + bob);
    ctx.rotate(move * Math.sin(phase_ + 0.6) * 0.07 - move * 0.12);
    ctx.fillStyle = coat.body;
    ctx.beginPath(); ctx.moveTo(-8, -3); ctx.lineTo(6, 12); ctx.lineTo(25, -14); ctx.lineTo(15, -27); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = coat.mane; ctx.lineWidth = 4.5;
    ctx.beginPath(); ctx.moveTo(-6, -5); ctx.lineTo(14, -27); ctx.stroke();
    ctx.save();
    ctx.translate(24, -21); ctx.rotate(0.55);
    ctx.fillStyle = coat.body; ellipse(5, 0, 13.5, 6.4); ctx.fill();
    ctx.fillStyle = shade(coat.body, 0.65); ellipse(15, 1, 4.5, 4.6); ctx.fill();
    ctx.restore();
    ctx.fillStyle = coat.body;
    ctx.beginPath(); ctx.moveTo(16, -28); ctx.lineTo(18, -36); ctx.lineTo(21, -27); ctx.fill();
    ctx.fillStyle = '#0b0b0b'; ellipse(25, -22, 1.6, 1.6); ctx.fill();
    ctx.restore();

    // near legs
    legs.filter(L => !L[3]).forEach(L => { const [a, b] = legPose(L); drawLeg(L[0], -44 + bob, a, b, L[2], coat.leg, h.socks.includes(L[4])); });

    // saddle cloth + number
    ctx.fillStyle = h.cloth[0];
    ctx.fillRect(-12, -63 + bob, 17, 15);
    if (s > 38) {
      ctx.fillStyle = h.cloth[1]; ctx.font = '800 11px Syne, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(h.i + 1, -3.5, -51.5 + bob);
    }

    // jockey: crouched, absorbing most of the bounce
    const jb = bob * 0.35 + (move > 0.05 ? -2 : 0);
    const pump = move * Math.sin(phase_) * 2;
    ctx.fillStyle = '#ecebe4';
    ctx.beginPath(); ctx.moveTo(-6, -72 + jb); ctx.lineTo(7, -67 + jb); ctx.lineTo(1, -58 + jb); ctx.lineTo(-3, -60 + jb); ctx.fill();
    ctx.fillStyle = '#121212'; ctx.fillRect(-1, -62 + jb, 7, 5);
    // torso with silks
    ctx.save();
    ellipse(3, -77 + jb, 11.5, 6.6, -0.14); ctx.fillStyle = silk.a; ctx.fill();
    ctx.clip();
    ctx.fillStyle = silk.b;
    if (silk.pattern === 'hoops') { for (let k = -8; k < 16; k += 6) ctx.fillRect(k, -86 + jb, 3, 20); }
    else if (silk.pattern === 'stripes') { ctx.fillRect(-10, -80 + jb, 26, 2.5); ctx.fillRect(-10, -75 + jb, 26, 2.5); }
    else if (silk.pattern === 'sash') { ctx.beginPath(); ctx.moveTo(-2, -86 + jb); ctx.lineTo(4, -86 + jb); ctx.lineTo(10, -68 + jb); ctx.lineTo(4, -68 + jb); ctx.fill(); }
    else if (silk.pattern === 'halves') { ctx.fillRect(3, -86 + jb, 14, 20); }
    ctx.restore();
    // arm + reins
    ctx.strokeStyle = silk.b; ctx.lineWidth = 3.6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(8, -78 + jb); ctx.lineTo(25 + pump, -70 + jb); ctx.stroke();
    ctx.strokeStyle = 'rgba(20,14,10,.9)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(26 + pump, -70 + jb); ctx.lineTo(50, -73 + bob); ctx.stroke();
    // helmet
    ctx.fillStyle = silk.b; ellipse(15, -83 + jb, 5.4, 5.2); ctx.fill();
    ctx.fillRect(15, -84 + jb, 8, 2);
    ctx.fillStyle = '#e2c4a4'; ellipse(18, -79 + jb, 2.2, 2); ctx.fill();

    ctx.restore();
  }

  // ───────────────────────── playback ─────────────────────────
  function posAt(i, t) {
    const a = race.xs[i], k = t / race.dt, k0 = Math.floor(k);
    if (k0 <= 0) return a[0];
    if (k0 >= a.length - 1) return a[a.length - 1];
    const f = k - k0;
    return a[k0] * (1 - f) + a[k0 + 1] * f;
  }
  function rankNow(t) {
    const k = Math.min(race.xs[0].length - 1, Math.floor(t / race.dt));
    return [...Array(N).keys()].sort((a, b) => rankKey(race, b, k) - rankKey(race, a, k));
  }

  // follow the leader, hold on the post while they cross, then drift on with the stragglers
  function camFor(g, lead, tail) {
    const L = info ? info.L : 1200;
    return Math.max(-0.7 * g.view, Math.min(lead - 0.7 * g.view, Math.max(L - 0.62 * g.view, tail - 0.25 * g.view)));
  }

  function render(nowS) {
    if (!W) resize();
    const g = geo();
    const L = info ? info.L : 1200;
    const running = race && phase !== 'bet';
    const xNow = field.map((_, i) => running ? posAt(i, playT) : 0);
    const lead = Math.max(...xNow);
    const camX = camFor(g, lead, Math.min(...xNow));

    drawBackground(g, camX, L, nowS);
    drawGates(g, camX);

    const backed = field.map(h => players.map((p, pi) => Object.keys(BET_TYPES).some(k => (bets[`${k}:${h.i}`] || {})[pi] > 0) ? p.color : null).filter(Boolean));

    // horses, far lane first
    for (let i = 0; i < field.length; i++) {
      const h = field[i], sc = laneScale(i), s = g.ppm * HORSE_M * sc;
      const x = (xNow[i] - camX) * g.ppm - s * 0.52, y = laneY(g, i); // xNow is the nose; x is mid-body
      let move = 0;
      if (running) {
        const v = (xNow[i] - posAt(i, Math.max(0, playT - 0.1))) / 0.1;
        move = Math.max(0, Math.min(1, v / (race.base * 0.55)));
      }
      if (x > -s * 0.7 && x < W + s * 0.7) {
        drawHorse(h, x, y, s, xNow[i] / STRIDE * Math.PI * 2, move, nowS);
        // number + who's on it, floating above
        const bx = x + s * 0.1, by = y - s * 1.02;
        const r = Math.max(6, s * 0.085);
        ctx.fillStyle = h.cloth[0]; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 1;
        ellipse(bx, by, r, r); ctx.fill(); ctx.stroke();
        ctx.fillStyle = h.cloth[1]; ctx.font = `800 ${Math.round(r * 1.25)}px Syne, sans-serif`; ctx.textAlign = 'center';
        ctx.fillText(h.i + 1, bx, by + r * 0.45);
        backed[i].forEach((c, k) => {
          ctx.fillStyle = c; ellipse(bx + r + 6 + k * 8, by, 3.4, 3.4); ctx.fill();
        });
      } else if (x <= -s * 0.7) {
        // off the back of the screen: little arrow tag in its lane
        const y0 = y - s * 0.45, gap = Math.round(lead - xNow[i]);
        ctx.fillStyle = h.cloth[0]; ctx.fillRect(4, y0 - 8, 22, 15);
        ctx.fillStyle = h.cloth[1]; ctx.font = '700 10px "DM Mono", monospace'; ctx.textAlign = 'center';
        ctx.fillText('‹' + (h.i + 1), 15, y0 + 3);
        ctx.fillStyle = 'rgba(232,232,224,.75)'; ctx.textAlign = 'left'; ctx.font = '400 9px "DM Mono", monospace';
        ctx.fillText(`-${gap}m`, 30, y0 + 3);
        backed[i].forEach((c, k) => { ctx.fillStyle = c; ellipse(60 + k * 8, y0, 3.2, 3.2); ctx.fill(); });
      }
    }

    if (!running) drawGateDoors(g, camX);

    // near rail + ground
    ctx.fillStyle = '#0b0f0c'; ctx.fillRect(0, g.trackBot + 6, W, H - g.trackBot);
    rail(g, camX, g.trackBot + 2, 1);
    const fx = (L - camX) * g.ppm;
    if (fx > -20 && fx < W + 20) { ctx.fillStyle = '#efefe6'; ctx.fillRect(fx - 2, g.trackBot - 24, 4, 38); }

    drawMiniMap(g, xNow, camX, L);
    if (running) drawStandings(g);

    if (flashAt > 0) {
      const a = 1 - (performance.now() - flashAt) / 450;
      if (a > 0) { ctx.fillStyle = `rgba(255,255,255,${a * 0.85})`; ctx.fillRect(0, 0, W, H); }
      else flashAt = -1;
    }
  }

  function drawMiniMap(g, xNow, camX, L) {
    const x0 = 16, x1 = W - 44, y = 13;
    ctx.fillStyle = 'rgba(14,14,14,.6)'; ctx.fillRect(0, 0, W, 30);
    ctx.fillStyle = '#2a2f37'; ctx.fillRect(x0, y - 1, x1 - x0, 2);
    const vx0 = x0 + (x1 - x0) * Math.max(0, camX / L), vx1 = x0 + (x1 - x0) * Math.min(1, (camX + g.view) / L);
    ctx.fillStyle = 'rgba(200,240,75,.12)'; ctx.fillRect(vx0, 3, Math.max(4, vx1 - vx0), 22);
    for (let a = 0; a < 4; a++) for (let b = 0; b < 3; b++) { ctx.fillStyle = (a + b) % 2 ? '#0e0e0e' : '#efefe6'; ctx.fillRect(x1 + 10 + a * 4, y - 6 + b * 4, 4, 4); }
    ctx.fillStyle = '#efefe6'; ctx.fillRect(x1 + 9, y - 6, 1.5, 18);
    const ord = [...Array(field.length).keys()].sort((a, b) => xNow[a] - xNow[b]);
    for (const i of ord) {
      const h = field[i];
      const px = x0 + (x1 - x0) * Math.max(0, Math.min(1, xNow[i] / L));
      const py = y - 6 + i * 1.8;
      ctx.fillStyle = h.cloth[0]; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.lineWidth = 1;
      ellipse(px, py + 5, 6, 6); ctx.fill(); ctx.stroke();
      ctx.fillStyle = h.cloth[1]; ctx.font = '800 8px Syne, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(i + 1, px, py + 8);
    }
  }

  function drawStandings(g) {
    const ord = rankNow(playT);
    const y = H - 13;
    ctx.font = '400 9px "DM Mono", monospace'; ctx.textAlign = 'left';
    let x = 12;
    if (W >= 420) { ctx.fillStyle = '#666'; ctx.fillText('POSITIONS', x, y + 3); x += 70; }
    const gap = Math.min(35, (W - x - 6) / N);
    ord.forEach((i, p) => {
      const h = field[i], x0 = x + p * gap;
      ctx.fillStyle = '#666'; ctx.font = '400 9px "DM Mono", monospace'; ctx.textAlign = 'left';
      ctx.fillText(p + 1, x0, y + 3);
      ctx.fillStyle = h.cloth[0]; ctx.fillRect(x0 + 9, y - 7, 17, 15);
      ctx.fillStyle = h.cloth[1]; ctx.font = '800 10px Syne, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(i + 1, x0 + 17.5, y + 4);
    });
  }

  // ───────────────────────── race flow ─────────────────────────
  let slowFrom = Infinity, slowTo = -Infinity, endT = 0;
  function advance(dtReal) {
    const rate = (playT >= slowFrom && playT <= slowTo) ? 0.28 : ff ? 2 : 1;
    const prevT = playT;
    playT += dtReal * rate;
    while (callIdx < calls.length && calls[callIdx].t <= playT) say(calls[callIdx++].text);
    const wt = race.fin[race.order[0]];
    if (prevT < wt && playT >= wt) {
      const m1 = (race.fin[race.order[1]] - wt) * race.base;
      if (m1 < PHOTO_M) { flashAt = performance.now(); $('photo').style.display = 'block'; photoShown = true; }
    }
    if (phase === 'race' && playT >= endT) finishRace();
  }

  function startRace() {
    if (phase !== 'bet') return;
    if (!anyBets()) { YLN.toast('nobody has bet yet'); return; }
    race = pickRace(info.L, info.T, N, Math.random);
    calls = buildCalls(race, field); callIdx = 0;
    playT = 0; ff = false; photoShown = false;
    const { fin, order, base, xs, dt } = race;
    const m1 = (fin[order[1]] - fin[order[0]]) * base;
    slowFrom = Infinity; slowTo = -Infinity;
    if (m1 < SLOWMO_M) {
      for (let k = 0; k < xs[0].length; k++) if (xs.some(a => a[k] >= info.L - 14)) { slowFrom = k * dt; break; }
      slowTo = fin[order[1]] + 0.15;
    }
    endT = Math.max(fin[order[N - 1]] + 1.2, calls[calls.length - 1].t + 1.2);
    phase = 'race';
    $('go').disabled = true; $('go').textContent = 'racing…';
    $('ff').disabled = false; $('ff').classList.remove('on');
    $('field').classList.add('racing');
    $('results').classList.remove('show');
    renderBets(); renderTop();
    const top = cv.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight * 0.4) window.scrollTo({ top: window.scrollY + top - 90, behavior: 'smooth' });
  }

  function finishRace() {
    phase = 'done';
    $('ff').disabled = true;
    const { order, fin, base } = race;
    const winner = order[0], top3 = order.slice(0, 3), lastH = order[N - 1];
    const wins = { win: h => h === winner, place: h => top3.includes(h), last: h => h === lastH };
    const nets = players.map(() => 0), staked0 = players.map(() => 0);
    const paidKeys = new Set();
    Object.entries(bets).forEach(([key, b]) => {
      const [type, hs] = key.split(':'), h = +hs, bt = BET_TYPES[type];
      const won = wins[type](h);
      if (won) paidKeys.add(key);
      Object.entries(b).forEach(([i, a]) => {
        if (!a) return;
        staked0[i] += a;
        if (won) { const back = a + Math.floor(a * bt.num / bt.den); players[i].chips += back; nets[i] += back - a; }
        else nets[i] -= a;
      });
    });

    // cards: finishing positions + winning bet spots
    const f = $('field');
    f.classList.remove('racing'); f.classList.add('done');
    order.forEach((h, p) => {
      const card = f.querySelector(`.horse[data-h="${h}"]`);
      card.classList.add('p' + (p + 1));
      if (p === N - 1) card.classList.add('plast');
      card.querySelector('.pos').textContent = ['1st', '2nd', '3rd'][p] || `${p + 1}th`;
    });
    document.querySelectorAll('.bb').forEach(b => b.classList.toggle('paid', paidKeys.has(b.dataset.key)));

    const backers = h => players.map((p, pi) => Object.keys(BET_TYPES).some(k => (bets[`${k}:${h}`] || {})[pi] > 0) ? `<span class="dot" style="background:${p.color};min-width:10px;height:10px;padding:0" title="${esc(p.name)}"></span>` : '').join(' ');
    const lines = players.map((p, i) => ({ p, net: nets[i], bet: staked0[i] > 0 })).filter(x => x.bet);
    $('results').innerHTML = `<div class="resgrid">
      <table>${order.map((h, p) => `<tr class="r${p + 1}">
        <td class="pos">${p + 1}</td>
        <td class="nm">${nm(field[h])}${p === N - 1 ? '<span class="spoon">wooden spoon</span>' : ''}</td>
        <td class="who">${backers(h)}</td>
        <td class="mg">${p === 0 ? '' : marginText((fin[h] - fin[order[p - 1]]) * base)}</td>
      </tr>`).join('')}</table>
      <div>
        <div class="label">this race</div>
        <div class="netlist">${lines.length ? lines.map(x => `<span style="color:${x.p.color}">${esc(x.p.name)}</span> <span class="${x.net > 0 ? 'win' : x.net < 0 ? 'lose' : ''}">${x.net > 0 ? '+' : ''}${x.net.toLocaleString()}</span>`).join('<br>') : '<span class="muted">no bets</span>'}</div>
      </div>
    </div>`;
    $('results').classList.add('show');
    setTimeout(() => { $('photo').style.display = 'none'; }, photoShown ? 1500 : 0);

    lastBets = JSON.parse(JSON.stringify(bets));
    bets = {};
    raceNo++;
    renderBets(); renderTop();
    $('raceName').textContent = `race ${raceNo} of ${totalRaces} · result`;
    const over = raceNo >= totalRaces || players.every(p => p.chips === 0);
    $('go').disabled = false;
    $('go').textContent = over ? 'final results →' : 'next race →';
  }

  function nextRace() {
    field = makeField();
    const L = pick([1000, 1200, 1200, 1400, 1600, 2000]);
    info = { L, T: 16 + L * 0.007, track: pick(TRACKS), name: `The ${pick(SPONSOR)} ${pick(KIND)}` };
    race = null; phase = 'bet'; playT = 0;
    $('photo').style.display = 'none';
    $('results').classList.remove('show');
    $('go').disabled = false; $('go').textContent = "they're off →";
    $('ff').disabled = true; $('ff').classList.remove('on'); ff = false;
    buildField(); renderBets(); renderTop();
    sayQuiet(`${esc(info.name)} over ${info.L}m. The horses are in the gates. Get your bets on.`);
  }

  function goClicked() {
    if (phase === 'bet') startRace();
    else if (phase === 'done') {
      if (raceNo >= totalRaces || players.every(p => p.chips === 0)) finish();
      else nextRace();
    }
  }

  function finish() {
    if (phase === 'race') return;
    Object.values(bets).forEach(b => Object.entries(b).forEach(([i, a]) => players[i].chips += a));
    bets = {};
    renderBets(); renderTop();
    YLN.podium('horse-racing', players.map(p => ({ player: p, score: p.chips, display: `${p.chips.toLocaleString()} chips` })), { onAgain: start });
  }

  $('go').onclick = goClicked;
  $('ff').onclick = () => { ff = !ff; $('ff').classList.toggle('on', ff); };
  $('newGame').onclick = () => { if (phase !== 'race') start(); };
  $('endNow').onclick = () => { if (players.length && phase !== 'race') finish(); };

  document.addEventListener('keydown', e => {
    if (document.querySelector('.overlay')) return;
    if (e.target.closest && e.target.closest('input, textarea')) return;
    if (e.key === ' ') { e.preventDefault(); if (!$('go').disabled) goClicked(); }
    if (/^[1-8]$/.test(e.key)) select(+e.key - 1);
  });

  async function start() {
    const { players: ps, settings } = await YLN.setupPlayers({
      game: 'horse-racing', min: 1, max: 8,
      intro: `Everyone starts with ${START.toLocaleString()} chips. Most chips after the last race wins.`,
      options: [{ key: 'races', label: 'how many races?', value: 8, choices: [{ value: 5, label: '5 quick' }, { value: 8, label: '8' }, { value: 12, label: '12 long' }] }],
    });
    totalRaces = settings.races;
    players = ps.map(p => ({ ...p, chips: START }));
    cur = 0; bets = {}; lastBets = {}; raceNo = 0;
    nextRace();
  }

  let last = 0;
  function loop(now) {
    const dt = Math.min(0.1, (now - last) / 1000 || 0);
    last = now;
    if (race && phase !== 'bet') advance(dt);
    render(now / 1000);
    requestAnimationFrame(loop);
  }

  // a field to look at behind the setup screen
  field = makeField();
  info = null;
  resize();
  requestAnimationFrame(loop);
  start();
})();
