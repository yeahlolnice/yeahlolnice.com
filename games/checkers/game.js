/* ─────────────────────────────────────────────
   Checkers — yeahlolnice games night
   Classic 8×8 for two (or vs a bot), or a 14×14 cross board for four:
   free-for-all or 2v2 teams (players sitting opposite are partners).
   English draughts rules: men move/jump diagonally forward, kings both ways,
   one square at a time, multi-jumps must be finished, crowning ends the move.
   ───────────────────────────────────────────── */
(() => {
  const $ = id => document.getElementById(id);
  const BOT_NAMES = [
    'Kingme', 'Hopscotch', 'Double Jump', 'Crowned Clive', 'Diag', 'Beep Boop', 'Sir Jumpsalot', 'Nahbot',
    'Triple Hop', 'Corner Carl', 'Back Row Bev', 'Leapy Lou', 'Jumpin Jack', 'Captain Crown', 'Diagonal Dave',
    'King Kev', 'Slide Sally', 'Checkmate Chad', 'Red Rover', 'Chip Chomper', 'The Hopper', 'Lil Leap',
    'Bounce Bot', 'Gary Gambit', 'No Mercy Merv', 'Hop Gun', 'Pieceful Pete', 'Square Sam', 'Zig Zag',
    'Jumpy McJump', 'Crownie', 'Big Leap Barry', 'Flip Flop', 'Toaster', 'Draughty', 'Sneaky Steve',
    'Robo Rita', 'Clanky', 'Hop Dog', 'Dame Diagonal', 'Kingsley', 'Sir Hops', 'Captain Clank', 'Wobbles',
  ];
  const LEVELS = { easy: 'easy', medium: 'medium', hard: 'hard' };
  const ALL_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  // forward for each seat: 0 bottom (heads up), 1 left (heads right), 2 top (heads down), 3 right (heads left)
  const FWD = [[[-1, -1], [-1, 1]], [[-1, 1], [1, 1]], [[1, -1], [1, 1]], [[-1, -1], [1, -1]]];
  const KING_VALUE = 1.5;

  // ── game state ──
  let N = 8, valid = [], board = [], seats = [], players = [], alive = [], outOrder = [];
  let mode = 'classic', forced = true, turn = 0, quiet = 0, lastMove = [], over = true, gameId = 0, botSpeed = 1;
  let moves = [], partial = [], busy = false;
  let pieceEls = new Map();

  const teams = () => mode === 'teams';
  const idx = (r, c) => r * N + c;
  const rc = i => [Math.floor(i / N), i % N];
  const on = (r, c) => r >= 0 && c >= 0 && r < N && c < N && valid[idx(r, c)];
  const enemy = (p, q) => q !== p && !(teams() && q % 2 === p % 2);
  const crowns = (seat, r, c) => seat === 0 ? r === 0 : seat === 1 ? c === N - 1 : seat === 2 ? r === N - 1 : c === 0;
  const val = pc => pc.k ? KING_VALUE : 1;
  const nm = p => `<b style="color:${p.color}">${YLN.esc(p.name)}</b>`;

  // ── board setup ──
  function makeBoard() {
    valid = []; board = [];
    let id = 0;
    if (mode === 'classic') {
      N = 8;
      for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
        const i = idx(r, c);
        valid[i] = true;
        board[i] = null;
        if ((r + c) % 2 === 1) {
          if (r <= 2) board[i] = { id: id++, o: 1, k: false };
          if (r >= 5) board[i] = { id: id++, o: 0, k: false };
        }
      }
      seats = [0, 2];
    } else {
      N = 14;
      const cut = 3, far = N - cut;
      for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
        const i = idx(r, c);
        valid[i] = !((r < cut || r >= far) && (c < cut || c >= far));
        board[i] = null;
        if (!valid[i] || (r + c) % 2 === 0) continue;
        if (r >= far) board[i] = { id: id++, o: 0, k: false };
        else if (c < cut) board[i] = { id: id++, o: 1, k: false };
        else if (r < cut) board[i] = { id: id++, o: 2, k: false };
        else if (c >= far) board[i] = { id: id++, o: 3, k: false };
      }
      seats = [0, 1, 2, 3];
    }
  }

  // home zone owner of a square (for the faint tint on the 4-player board)
  function zoneOf(r, c) {
    if (mode === 'classic') return -1;
    const cut = 3, far = N - cut;
    if (r >= far) return 0;
    if (c < cut) return 1;
    if (r < cut) return 2;
    if (c >= far) return 3;
    return -1;
  }

  // ── move generation ──
  // a move: { path: [squares…], caps: [squares…], promote }
  function genMoves(b, p, mustJump = forced) {
    const jumps = [], steps = [];
    const seat = seats[p];
    for (let i = 0; i < b.length; i++) {
      const pc = b[i];
      if (!pc || pc.o !== p) continue;
      const [r, c] = rc(i);
      const dirs = pc.k ? ALL_DIRS : FWD[seat];
      for (const [dr, dc] of dirs) {
        const tr = r + dr, tc = c + dc;
        if (on(tr, tc) && !b[idx(tr, tc)]) steps.push({ path: [i, idx(tr, tc)], caps: [], promote: !pc.k && crowns(seat, tr, tc) });
      }
      // jumps: lift the piece off its square so it can land back on it in a loop
      const work = b.slice(); work[i] = null;
      jumpFrom(work, p, seat, pc.k, r, c, [i], [], jumps);
    }
    return mustJump && jumps.length ? jumps : jumps.concat(steps);
  }

  function jumpFrom(b, p, seat, king, r, c, path, caps, out) {
    let found = false;
    for (const [dr, dc] of (king ? ALL_DIRS : FWD[seat])) {
      const mr = r + dr, mc = c + dc, lr = r + 2 * dr, lc = c + 2 * dc;
      if (!on(mr, mc) || !on(lr, lc)) continue;
      const mi = idx(mr, mc), li = idx(lr, lc);
      const mid = b[mi];
      if (!mid || !enemy(p, mid.o) || caps.includes(mi) || b[li]) continue;
      found = true;
      const np = [...path, li], nc = [...caps, mi];
      if (!king && crowns(seat, lr, lc)) out.push({ path: np, caps: nc, promote: true }); // crowning ends the move
      else jumpFrom(b, p, seat, king, lr, lc, np, nc, out);
    }
    if (!found && caps.length) out.push({ path, caps, promote: false });
  }

  function applyMove(b, m) {
    const nb = b.slice();
    const pc = nb[m.path[0]];
    nb[m.path[0]] = null;
    m.caps.forEach(i => { nb[i] = null; });
    nb[m.path[m.path.length - 1]] = { ...pc, k: pc.k || m.promote };
    return nb;
  }

  function material(b, p) {
    let s = 0;
    for (const pc of b) if (pc && pc.o === p) s += val(pc);
    return s;
  }
  function counts(p) {
    let men = 0, kings = 0;
    for (const pc of board) if (pc && pc.o === p) pc.k ? kings++ : men++;
    return { men, kings, total: men + kings };
  }

  // ── bots ──
  // two players: negamax with alpha-beta over full moves
  function evalFor(b, p, o) {
    let s = 0;
    for (let i = 0; i < b.length; i++) {
      const pc = b[i];
      if (!pc) continue;
      const [r, c] = rc(i);
      let v = pc.k ? 1.6 : 1;
      if (!pc.k) v += 0.04 * (seats[pc.o] === 0 ? (N - 1 - r) : r); // closer to crowning
      if (c >= 2 && c <= 5 && r >= 2 && r <= 5) v += 0.05;           // middle of the board
      if (!pc.k && (seats[pc.o] === 0 ? r === N - 1 : r === 0)) v += 0.08; // holding the back row
      s += pc.o === p ? v : -v;
    }
    return s;
  }
  function negamax(b, p, o, depth, alpha, beta) {
    const ms = genMoves(b, p);
    if (!ms.length) return -1000 - depth;
    if (depth === 0) return evalFor(b, p, o);
    ms.sort((a, z) => z.caps.length - a.caps.length);
    let best = -Infinity;
    for (const m of ms) {
      const v = -negamax(applyMove(b, m), o, p, depth - 1, -beta, -alpha);
      if (v > best) best = v;
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    return best;
  }
  function bot2(p, ms, level) {
    const o = 1 - p;
    if (level === 'easy' && Math.random() < 0.45) return YLN.shuffle([...ms])[0];
    const depth = level === 'easy' ? 1 : level === 'medium' ? 3 : 6;
    let best = -Infinity, pick = ms[0];
    for (const m of YLN.shuffle([...ms])) {
      const v = -negamax(applyMove(board, m), o, p, depth - 1, -Infinity, Infinity) + Math.random() * 0.01;
      if (v > best) { best = v; pick = m; }
    }
    return pick;
  }

  // four players: grab what you can, don't hang pieces to whoever moves next
  function bot4(p, ms, level) {
    if (level === 'easy') {
      const caps = ms.filter(m => m.caps.length);
      return YLN.shuffle([...(caps.length && Math.random() < 0.7 ? caps : ms)])[0];
    }
    const order = [];
    for (let k = 1; k < players.length; k++) {
      const q = (p + k) % players.length;
      if (alive[q] && enemy(p, q)) order.push(q);
    }
    const threats = level === 'hard' ? order : order.slice(0, 1);
    const mine = (b, q) => b && (b.o === p || (teams() && b.o % 2 === p % 2 && b.o !== q));
    let best = -Infinity, pick = ms[0];
    for (const m of YLN.shuffle([...ms])) {
      const nb = applyMove(board, m);
      let score = m.caps.reduce((s, i) => s + val(board[i]), 0) * 1.1;
      if (m.promote) score += 0.8;
      const [r0, c0] = rc(m.path[0]);
      const [r1, c1] = rc(m.path[m.path.length - 1]);
      if (!board[m.path[0]].k) score += 0.05 * progress(seats[p], r0, c0, r1, c1);
      else score += 0.04 * (nearestEnemy(board, p, r0, c0) - nearestEnemy(nb, p, r1, c1)); // kings go hunting
      let worst = 0;
      for (const q of threats) {
        for (const em of genMoves(nb, q)) {
          const loss = em.caps.reduce((s, i) => s + (mine(nb[i], q) ? val(nb[i]) * (nb[i].o === p ? 1 : 0.7) : 0), 0);
          if (loss > worst) worst = loss;
        }
      }
      score -= worst * 0.9;
      score += Math.random() * 0.05;
      if (score > best) { best = score; pick = m; }
    }
    return pick;
  }
  function nearestEnemy(b, p, r, c) {
    let d = 99;
    b.forEach((pc, i) => {
      if (!pc || !enemy(p, pc.o)) return;
      const [er, ec] = rc(i);
      d = Math.min(d, Math.max(Math.abs(er - r), Math.abs(ec - c)));
    });
    return d;
  }
  function progress(seat, r0, c0, r1, c1) {
    return seat === 0 ? r0 - r1 : seat === 2 ? r1 - r0 : seat === 1 ? c1 - c0 : c0 - c1;
  }

  // ── drawing ──
  function sizeBoard() {
    const el = $('board');
    const room = Math.min(window.innerWidth - (window.innerWidth <= 600 ? 30 : 100), mode === 'classic' ? 600 : 760);
    const cell = Math.max(22, Math.floor(room / N));
    el.style.setProperty('--n', N);
    el.style.setProperty('--cell', cell + 'px');
    el.classList.toggle('cross', mode !== 'classic');
  }

  function buildSquares() {
    const box = $('squares');
    box.innerHTML = '';
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const i = idx(r, c);
      const s = document.createElement('div');
      s.className = 'sq' + (!valid[i] ? ' void' : (r + c) % 2 ? ' d' : '');
      const z = zoneOf(r, c);
      if (z >= 0 && players[z]) s.style.setProperty('--zone', players[z].color);
      s.dataset.i = i;
      box.appendChild(s);
    }
    $('pieces').innerHTML = '';
    pieceEls = new Map();
  }

  // b: board to show, taken: squares of pieces already jumped mid-move
  function drawPieces(b, taken = [], crowned = -1) {
    const layer = $('pieces');
    const seen = new Set();
    b.forEach((pc, i) => {
      if (!pc) return;
      seen.add(pc.id);
      let e = pieceEls.get(pc.id);
      if (!e) {
        e = document.createElement('div');
        e.className = 'pc';
        layer.appendChild(e);
        pieceEls.set(pc.id, e);
      }
      const [r, c] = rc(i);
      e.style.setProperty('--r', r);
      e.style.setProperty('--c', c);
      e.style.setProperty('--col', players[pc.o].color);
      e.classList.toggle('k', pc.k);
      e.classList.toggle('taken', taken.includes(i));
      e.classList.remove('can');
      if (pc.id === crowned) { e.classList.remove('crown'); void e.offsetWidth; e.classList.add('crown'); }
    });
    pieceEls.forEach((e, id) => {
      if (!seen.has(id)) {
        pieceEls.delete(id);
        e.classList.add('gone');
        setTimeout(() => e.remove(), 320);
      }
    });
  }

  function drawSquares() {
    const human = !over && !busy && players[turn] && !players[turn].bot;
    const sqs = $('squares').children;
    const from = partial.length ? partial[partial.length - 1] : -1;
    const targets = human ? nextTargets() : [];
    const movable = human && !partial.length ? new Set(moves.map(m => m.path[0])) : new Set();
    for (let i = 0; i < sqs.length; i++) {
      const s = sqs[i];
      s.classList.toggle('last', lastMove.includes(i));
      s.classList.toggle('sel', human && i === from);
      s.classList.toggle('tgt', targets.includes(i));
      s.classList.toggle('can', movable.has(i));
    }
    if (human && !partial.length) {
      moves.forEach(m => { const pc = board[m.path[0]]; const e = pc && pieceEls.get(pc.id); if (e) e.classList.add('can'); });
    }
    if (players[turn]) $('board').style.setProperty('--pc', players[turn].color);
  }

  function drawBar() {
    YLN.scorebar($('scorebar'), players, {
      active: over ? -1 : turn,
      out: (p, i) => !alive[i],
      score: (p, i) => {
        if (!alive[i]) return 'knocked out';
        const k = counts(i);
        const team = teams() ? `team ${i % 2 ? 'B' : 'A'} · ` : '';
        return `${team}${k.total} piece${k.total === 1 ? '' : 's'}${k.kings ? ` · ${k.kings} ♛` : ''}`;
      },
    });
  }

  function setStatus(html) { $('status').innerHTML = html; }

  // ── human input ──
  function candidates() {
    return moves.filter(m => partial.every((sq, k) => m.path[k] === sq));
  }
  function nextTargets() {
    if (!partial.length) return [];
    const t = new Set();
    candidates().forEach(m => { if (m.path.length > partial.length) t.add(m.path[partial.length]); });
    return [...t];
  }

  function showPartial() {
    const cand = candidates()[0];
    const steps = partial.length - 1;
    if (steps <= 0) { drawPieces(board); drawSquares(); return; }
    const b = board.slice();
    const pc = b[partial[0]];
    b[partial[0]] = null;
    b[partial[partial.length - 1]] = pc;
    drawPieces(b, cand.caps.slice(0, steps));
    drawSquares();
  }

  $('squares').addEventListener('click', e => {
    const s = e.target.closest('.sq');
    if (!s || over || busy || players[turn].bot) return;
    const i = +s.dataset.i;
    const midJump = partial.length > 1;
    if (nextTargets().includes(i)) {
      partial.push(i);
      const done = candidates().find(m => m.path.length === partial.length);
      if (done) { commit(done, partial.length - 1); return; }
      showPartial();
      return;
    }
    if (midJump) { YLN.toast('keep jumping · you have to finish the jump'); return; }
    if (moves.some(m => m.path[0] === i)) { partial = partial[0] === i ? [] : [i]; showPartial(); return; }
    if (board[i] && board[i].o === turn) {
      YLN.toast(forced && moves.some(m => m.caps.length) ? 'you have a jump to take' : 'that piece is stuck');
    }
    partial = []; showPartial();
  });

  // ── turns ──
  async function commit(m, shown = 0) {
    busy = true;
    const g = gameId;
    // animate any steps the player hasn't already clicked through
    for (let k = Math.max(1, shown + 1); k < m.path.length; k++) {
      const b = board.slice();
      const pc = b[m.path[0]];
      b[m.path[0]] = null;
      b[m.path[k]] = pc;
      drawPieces(b, m.caps.slice(0, k));
      await YLN.sleep(k === 1 ? 160 : 230);
      if (g !== gameId) return;
    }
    const movedId = board[m.path[0]].id;
    const wasMan = !board[m.path[0]].k;
    board = applyMove(board, m);
    lastMove = m.path;
    quiet = m.caps.length || wasMan ? 0 : quiet + 1;
    partial = [];
    drawPieces(board, [], m.promote ? movedId : -1);
    if (m.promote) YLN.toast(`${nm(players[turn])} got crowned ♛`, 1400);
    busy = false;
    advance();
  }

  function advance() {
    turn = (turn + 1) % players.length;
    nextTurn();
  }

  function liveSides() {
    const live = players.map((_, i) => i).filter(i => alive[i]);
    if (!teams()) return live.map(i => [i]);
    const sides = {};
    live.forEach(i => { (sides[i % 2] = sides[i % 2] || []).push(i); });
    return Object.values(sides);
  }

  function knockOut(p, why) {
    alive[p] = false;
    outOrder.push(p);
    board = board.map(pc => (pc && pc.o === p ? null : pc));
    drawPieces(board);
    YLN.toast(`${nm(players[p])} is out · ${why}`, 2400);
  }

  async function nextTurn() {
    if (over) return;
    const g = gameId;
    // skip anyone already out
    let guard = 0;
    while (!alive[turn] && guard++ < players.length) turn = (turn + 1) % players.length;

    if (liveSides().length <= 1) return finish('wipeout');
    const liveCount = players.filter((_, i) => alive[i]).length;
    if (quiet >= 40 * liveCount) return finish('stall');

    moves = genMoves(board, turn);
    if (!moves.length) {
      const k = counts(turn);
      knockOut(turn, k.total ? 'no moves left' : 'no pieces left');
      drawBar();
      if (players.length === 2 || liveSides().length <= 1) return finish('wipeout');
      await YLN.sleep(500);
      if (g !== gameId) return;
      return advance();
    }

    const p = players[turn];
    partial = [];
    drawBar();
    drawSquares();
    const mustJump = forced && moves[0].caps.length;
    if (p.bot) {
      setStatus(`${nm(p)} is thinking…`);
      await YLN.sleep(450 * botSpeed);
      if (g !== gameId || over) return;
      const m = players.length === 2 ? bot2(turn, moves, p.level) : bot4(turn, moves, p.level);
      commit(m);
    } else {
      const others = players.filter(q => !q.bot).length > 1;
      setStatus(`${nm(p)}'s turn${mustJump ? ' · <span class="warn">you have to jump</span>' : ''}${others ? ' · pass the mouse' : ''}`);
    }
  }

  function finish(how) {
    over = true;
    moves = []; partial = [];
    drawSquares();
    const sides = liveSides();
    let winners;
    if (how === 'wipeout') winners = sides.length ? sides[0] : [];
    else {
      // called on material
      const sideMat = sides.map(s => s.reduce((t, i) => t + material(board, i), 0));
      const best = Math.max(...sideMat);
      winners = sides.filter((s, k) => sideMat[k] === best).flat();
    }
    // teams: the whole winning team wins, even a partner who got knocked out
    if (teams() && winners.length) winners = players.map((_, i) => i).filter(i => i % 2 === winners[0] % 2);
    drawBar();
    const results = players.map((pl, i) => {
      const win = winners.includes(i);
      const k = counts(i);
      const outAt = outOrder.indexOf(i);
      const score = win ? 1000 : alive[i] ? 500 + material(board, i) : outAt;
      const display = win ? (alive[i] ? `winner · ${k.total} left` : 'winner') : alive[i] ? `${k.total} pieces left` : 'knocked out';
      return { player: pl, score, display };
    });
    const names = winners.map(i => YLN.esc(players[i].name));
    let note = how === 'stall' ? 'nobody took a piece for 40 turns each, so it was called on pieces left (kings count 1.5)' : '';
    let title;
    if (teams() && winners.length === 2) title = `team <span style="color:${players[winners[0]].color}">${names[0]}</span> &amp; <span style="color:${players[winners[1]].color}">${names[1]}</span> win`;
    const bots = players.filter(q => q.bot);
    if (players.length === 2 && bots.length === 1 && winners.length === 1 && !players[winners[0]].bot) note = note || `beat the ${bots[0].level} bot`;
    setStatus(winners.length === 1 ? `${nm(players[winners[0]])} wins` : winners.length ? 'game over' : 'draw');
    setTimeout(() => {
      YLN.podium('checkers', results, { onAgain: () => startGame(), note, title });
    }, 900);
  }

  function startGame() {
    gameId++;
    makeBoard();
    alive = players.map(() => true);
    outOrder = [];
    turn = 0; quiet = 0; lastMove = []; partial = []; moves = [];
    over = false; busy = false;
    sizeBoard();
    buildSquares();
    drawPieces(board);
    drawBar();
    setStatus('');
    nextTurn();
  }

  // ── setup ──
  async function setup() {
    gameId++;
    over = true;
    const res = await YLN.setupPlayers({
      game: 'checkers', min: 1, max: 4,
      intro: 'Add the humans in seat order. Empty seats get filled with bots 🤖. In teams, players 1 &amp; 3 play players 2 &amp; 4.',
      options: [
        { key: 'mode', label: 'board', value: 'classic', choices: [
          { value: 'classic', label: 'classic · 2 players' },
          { value: 'ffa', label: '4 players · free-for-all' },
          { value: 'teams', label: '4 players · 2v2 teams' },
        ] },
        { key: 'level', label: 'bots', value: 'medium', choices: [
          { value: 'easy', label: 'easy' },
          { value: 'medium', label: 'medium' },
          { value: 'hard', label: 'hard' },
        ] },
        { key: 'forced', label: 'captures', value: true, choices: [
          { value: true, label: 'forced (proper rules)' },
          { value: false, label: 'optional' },
        ] },
        { key: 'speed', label: 'bot speed', value: 1, choices: [
          { value: 1.6, label: 'chill' },
          { value: 1, label: 'normal' },
          { value: 0.3, label: 'zoom' },
        ] },
      ],
    });
    const { settings } = res;
    mode = settings.mode;
    forced = settings.forced;
    botSpeed = settings.speed;
    const seatsWanted = mode === 'classic' ? 2 : 4;
    let humans = res.players;
    if (humans.length > seatsWanted) {
      YLN.toast(`classic is two players · ${YLN.esc(humans[0].name)} vs ${YLN.esc(humans[1].name)}`);
      humans = humans.slice(0, seatsWanted);
    }
    const names = YLN.shuffle([...BOT_NAMES]);
    const all = humans.map(h => ({ ...h }));
    while (all.length < seatsWanted) all.push({ name: '🤖 ' + names.pop(), color: '', bot: true, level: settings.level });
    // every seat needs its own colour
    const used = new Set();
    all.forEach(p => {
      if (!p.color || used.has(p.color)) p.color = YLN.COLORS.find(c => !used.has(c));
      used.add(p.color);
    });
    players = all;
    startGame();
  }

  $('newGame').onclick = setup;
  let rt;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (players.length) sizeBoard(); }, 120); });
  setup();
})();
