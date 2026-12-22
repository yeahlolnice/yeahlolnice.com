/* ─────────────────────────────────────────────
   Four in a Row — drop discs, line up four.
   2 players pass-the-mouse, or one player vs a bot (easy / medium / hard).
   Matches are first to 1, 3 or 5 games; the winner goes in the hall of fame.
   ───────────────────────────────────────────── */
(() => {
  const COLS = 7, ROWS = 6;
  const $ = id => document.getElementById(id);
  const wrap = $('wrap'), boardEl = $('board'), ghost = $('ghost');
  const statusEl = $('status'), afterEl = $('after'), sb = $('scorebar');

  // cells are stored column by column, row 0 at the bottom
  const at = (c, r) => c * ROWS + r;
  const ORDER = [3, 2, 4, 1, 5, 0, 6]; // centre first: better moves get looked at first
  const DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];

  // every line of four on the board, for the bot's scoring
  const WINDOWS = [];
  for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) for (const [dc, dr] of DIRS) {
    const ec = c + dc * 3, er = r + dr * 3;
    if (ec < 0 || ec >= COLS || er < 0 || er >= ROWS) continue;
    WINDOWS.push([0, 1, 2, 3].map(k => at(c + dc * k, r + dr * k)));
  }

  // the four (or more) cells through (c, r) that make a line for `who`, or null
  function winLine(cells, c, r, who) {
    for (const [dc, dr] of DIRS) {
      const line = [at(c, r)];
      for (const s of [1, -1]) {
        let cc = c + dc * s, rr = r + dr * s;
        while (cc >= 0 && cc < COLS && rr >= 0 && rr < ROWS && cells[at(cc, rr)] === who) {
          line.push(at(cc, rr));
          cc += dc * s; rr += dr * s;
        }
      }
      if (line.length >= 4) return line;
    }
    return null;
  }

  // ── bot ──
  const LEVELS = {
    easy:   { label: 'easy',   name: 'Rookie Bot',    depth: 2, random: 0.35, ms: 200 },
    medium: { label: 'medium', name: 'Bot',           depth: 5, random: 0,    ms: 300 },
    hard:   { label: 'hard',   name: 'Big Brain Bot', depth: 12, random: 0,   ms: 550 },
  };
  const WIN = 1e6;
  const TIMEOUT = {};

  function botMove(cells0, heights0, me, level) {
    const L = LEVELS[level];
    const cells = Int8Array.from(cells0), heights = Int8Array.from(heights0);
    const valid = ORDER.filter(c => heights[c] < ROWS);
    if (L.random && Math.random() < L.random) return valid[Math.floor(Math.random() * valid.length)];

    let nodes = 0, deadline = 0;
    const play = (c, who) => { const r = heights[c]++; cells[at(c, r)] = who; return r; };
    const undo = c => { const r = --heights[c]; cells[at(c, r)] = 0; };

    function evaluate(who) {
      const opp = 3 - who;
      let s = 0;
      for (let r = 0; r < ROWS; r++) { const v = cells[at(3, r)]; if (v === who) s += 3; else if (v === opp) s -= 3; }
      for (const w of WINDOWS) {
        let a = 0, b = 0;
        for (let k = 0; k < 4; k++) { const v = cells[w[k]]; if (v === who) a++; else if (v === opp) b++; }
        if (b === 0) { if (a === 3) s += 6; else if (a === 2) s += 2; }
        else if (a === 0) { if (b === 3) s -= 8; else if (b === 2) s -= 2; }
      }
      return s;
    }

    function negamax(depth, alpha, beta, who, ply) {
      if ((++nodes & 255) === 0 && performance.now() > deadline) throw TIMEOUT;
      let any = false;
      for (const c of ORDER) { // win right now?
        if (heights[c] >= ROWS) continue;
        any = true;
        const r = play(c, who);
        const w = winLine(cells, c, r, who);
        undo(c);
        if (w) return WIN - ply;
      }
      if (!any) return 0; // board full: draw
      if (depth === 0) return evaluate(who);
      let best = -Infinity;
      for (const c of ORDER) {
        if (heights[c] >= ROWS) continue;
        play(c, who);
        const v = -negamax(depth - 1, -beta, -alpha, 3 - who, ply + 1);
        undo(c);
        if (v > best) best = v;
        if (best > alpha) alpha = best;
        if (alpha >= beta) break;
      }
      return best;
    }

    function root(depth) {
      const scores = [];
      for (const c of valid) {
        const r = play(c, me);
        const v = winLine(cells, c, r, me) ? WIN : -negamax(depth - 1, -Infinity, Infinity, 3 - me, 1);
        undo(c);
        scores.push([c, v]);
      }
      return scores;
    }

    // look deeper and deeper until the time runs out; keep the last finished answer
    deadline = performance.now() + L.ms;
    let scores = root(1);
    for (let d = 2; d <= L.depth; d++) {
      try { scores = root(d); } catch (e) { if (e === TIMEOUT) break; throw e; }
      if (scores.some(([, v]) => Math.abs(v) > WIN - 100)) {
        // a forced win or loss is in sight; no need to look further if it's a win
        if (scores.some(([, v]) => v > WIN - 100)) break;
      }
    }
    const top = Math.max(...scores.map(([, v]) => v));
    const picks = scores.filter(([, v]) => v === top).map(([c]) => c);
    return picks[0]; // already in centre-first order
  }

  // ── state ──
  let players = [], settings = {}, wins = [0, 0], target = 3;
  let cells = new Int8Array(COLS * ROWS), heights = new Int8Array(COLS);
  let turn = 0, starter = 0, over = true, busy = false, cursor = 3;
  let colEls = [], slotEls = [];
  let gameId = 0;

  // ── layout ──
  function fit() {
    const stage = wrap.parentElement;
    const st = getComputedStyle(stage);
    const stageW = stage.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight);
    const top = wrap.getBoundingClientRect().top + window.scrollY;
    const availH = Math.max(300, window.innerHeight - top - 90);
    // board width = 7 cells + 6 gaps + 2 pads, where gap = pad = cell * 0.16
    // height (incl. the ghost row above) = 7 cells + 5 gaps + 2 pads + 12
    const byW = (Math.min(stageW, 660) - 2) / (7 + 6 * 0.16 + 2 * 0.16);
    const byH = (availH - 14) / (7 + 5 * 0.16 + 2 * 0.16);
    const cell = Math.max(30, Math.floor(Math.min(byW, byH)));
    const gap = Math.round(cell * 0.16);
    wrap.style.setProperty('--cell', cell + 'px');
    wrap.style.setProperty('--gap', gap + 'px');
    wrap.style.setProperty('--pad', gap + 'px');
  }
  window.addEventListener('resize', fit);

  function buildBoard() {
    boardEl.innerHTML = '';
    colEls = []; slotEls = [];
    for (let c = 0; c < COLS; c++) {
      const col = document.createElement('button');
      col.type = 'button';
      col.className = 'col';
      col.setAttribute('aria-label', `column ${c + 1}`);
      for (let r = ROWS - 1; r >= 0; r--) {
        const s = document.createElement('div');
        s.className = 'slot';
        col.appendChild(s);
        slotEls[at(c, r)] = s;
      }
      col.addEventListener('mouseenter', () => { cursor = c; drawGhost(); });
      col.addEventListener('click', () => { cursor = c; humanDrop(c); });
      boardEl.appendChild(col);
      colEls.push(col);
    }
  }

  function drawGhost() {
    const p = players[turn];
    const show = !over && !busy && p && !p.bot;
    ghost.classList.toggle('off', !show);
    if (p) ghost.style.setProperty('--pc', p.color);
    ghost.style.setProperty('--c', cursor);
    colEls.forEach((el, c) => {
      el.classList.toggle('hover', show && c === cursor);
      el.classList.toggle('full', heights[c] >= ROWS);
    });
    boardEl.classList.toggle('locked', !show);
  }

  function drawBar() {
    YLN.scorebar(sb, players, {
      active: over ? -1 : turn,
      score: (p, i) => `${wins[i]} win${wins[i] === 1 ? '' : 's'}${target > 1 ? ` · first to ${target}` : ''}`,
    });
  }

  const nm = p => `<b style="color:${p.color}">${YLN.esc(p.name)}</b>`;
  function setStatus(html) { statusEl.innerHTML = html; }

  // ── play ──
  function newGame() {
    gameId++;
    cells.fill(0); heights.fill(0);
    buildBoard();
    boardEl.classList.remove('done');
    afterEl.innerHTML = '';
    turn = starter;
    starter = 1 - starter; // take turns going first
    over = false;
    cursor = 3;
    drawBar();
    nextTurn();
  }

  async function nextTurn() {
    const p = players[turn];
    const id = gameId;
    drawBar();
    if (p.bot) {
      busy = true;
      drawGhost();
      setStatus(`${nm(p)} is thinking…`);
      await YLN.sleep(320);
      if (id !== gameId) return;
      const c = botMove(cells, heights, turn + 1, p.level);
      cursor = c;
      await drop(c);
    } else {
      busy = false;
      setStatus(`${nm(p)}'s turn${players.some(q => q.bot) ? '' : ' · pass the mouse'}`);
      drawGhost();
    }
  }

  function humanDrop(c) {
    if (over || busy || players[turn].bot) return;
    if (heights[c] >= ROWS) {
      colEls[c].classList.remove('nope'); void colEls[c].offsetWidth; colEls[c].classList.add('nope');
      return;
    }
    drop(c);
  }

  async function drop(c) {
    const id = gameId;
    busy = true;
    drawGhost();
    const r = heights[c]++;
    const who = turn + 1;
    cells[at(c, r)] = who;
    const fall = ROWS - r;
    const dur = 140 + fall * 45;
    const d = document.createElement('i');
    d.className = 'disc drop';
    d.style.setProperty('--pc', players[turn].color);
    d.style.setProperty('--fall', fall);
    d.style.setProperty('--dur', dur + 'ms');
    slotEls[at(c, r)].appendChild(d);
    colEls[c].setAttribute('aria-label', `column ${c + 1}${heights[c] >= ROWS ? ', full' : ''}`);
    await YLN.sleep(dur + 120);
    if (id !== gameId) return;

    const line = winLine(cells, c, r, who);
    if (line) return endGame(turn, line);
    if (heights.every(h => h >= ROWS)) return endGame(-1);
    turn = 1 - turn;
    nextTurn();
  }

  // analytics: one dataLayer event per finished game against the hard bot,
  // from the bot's side: four_row_hard_bot_win / _loss / _tie (picked up by GTM → GA4)
  function trackBotResult(winner) {
    const bot = players.findIndex(p => p.bot);
    if (bot < 0 || players[bot].level !== 'hard') return;
    const result = winner < 0 ? 'tie' : winner === bot ? 'win' : 'loss';
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ event: `four_row_hard_bot_${result}`, bot_level: 'hard', bot_result: result });
  }

  function endGame(winner, line) {
    over = true;
    busy = false;
    trackBotResult(winner);
    drawGhost();
    if (winner < 0) {
      setStatus('board full · <b>draw</b>');
    } else {
      wins[winner]++;
      for (const i of line) slotEls[i].querySelector('.disc').classList.add('win');
      boardEl.classList.add('done');
      setStatus(`${nm(players[winner])} gets four in a row`);
    }
    drawBar();

    const champ = wins.findIndex(w => w >= target);
    if (champ >= 0) {
      setTimeout(() => {
        YLN.podium('four-row', players.map((p, i) => ({ player: p, score: wins[i], display: `${wins[i]} win${wins[i] === 1 ? '' : 's'}` })), {
          onAgain: () => startMatch(),
          note: players[1 - champ].bot && !players[champ].bot ? `beat ${YLN.esc(players[1 - champ].name)} on ${LEVELS[players[1 - champ].level].label}` : '',
        });
      }, 1600);
      return;
    }
    afterEl.innerHTML = '';
    const b = YLN.el('<button class="btn accent big">next game →</button>');
    b.onclick = newGame;
    afterEl.appendChild(b);
  }

  // ── keyboard ──
  document.addEventListener('keydown', e => {
    if (document.querySelector('.overlay')) return;
    if (e.target.closest && e.target.closest('input, textarea')) return;
    const k = e.key;
    if (over) {
      if ((k === ' ' || k === 'Enter') && afterEl.querySelector('button')) { e.preventDefault(); newGame(); }
      return;
    }
    if (k === 'ArrowLeft') { e.preventDefault(); cursor = (cursor + COLS - 1) % COLS; drawGhost(); }
    else if (k === 'ArrowRight') { e.preventDefault(); cursor = (cursor + 1) % COLS; drawGhost(); }
    else if (k === ' ' || k === 'Enter' || k === 'ArrowDown') {
      // a focused column button handles Enter/Space itself as a click
      if (e.target.classList && e.target.classList.contains('col')) return;
      e.preventDefault();
      humanDrop(cursor);
    } else if (/^[1-7]$/.test(k)) { cursor = +k - 1; drawGhost(); humanDrop(cursor); }
  });

  // ── setup ──
  async function setup() {
    gameId++;
    over = true; busy = false;
    drawGhost();
    const res = await YLN.setupPlayers({
      game: 'four-row', min: 1, max: 2,
      intro: 'Two names for a head-to-head, or one name and pick a bot below.',
      options: [
        { key: 'opp', label: 'opponent', value: settings.opp || 'human', choices: [
          { value: 'human', label: '2 players' },
          { value: 'easy', label: 'bot · easy' },
          { value: 'medium', label: 'bot · medium' },
          { value: 'hard', label: 'bot · hard' },
        ] },
        { key: 'target', label: 'match', value: settings.target || 3, choices: [
          { value: 1, label: 'one game' },
          { value: 3, label: 'first to 3' },
          { value: 5, label: 'first to 5' },
        ] },
      ],
    });
    settings = res.settings;
    const humans = res.players;
    if (settings.opp === 'human') {
      players = humans.slice(0, 2);
      if (players.length < 2) {
        players.push({ name: humans[0].name === 'Player 2' ? 'Player 1' : 'Player 2', color: YLN.COLORS.find(c => c !== humans[0].color) });
        YLN.toast('added a second player · pass the mouse');
      }
    } else {
      const L = LEVELS[settings.opp];
      players = [humans[0], { name: L.name, color: '#e8e8e0', bot: true, level: settings.opp }];
      if (humans.length > 1) YLN.toast(`playing ${YLN.esc(humans[0].name)} vs the bot`);
    }
    // two discs the same colour would be unplayable
    if (players[1].color === players[0].color) players[1].color = YLN.COLORS.find(c => c !== players[0].color);
    target = settings.target;
    startMatch();
  }

  function startMatch() {
    wins = [0, 0];
    starter = 0;
    newGame();
  }

  $('newMatch').onclick = setup;

  fit();
  buildBoard();
  setup();
})();
