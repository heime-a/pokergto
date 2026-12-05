const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

// Load index.html and extract inline <script>
const html = fs.readFileSync(__dirname + '/index.html', 'utf8');
const match = html.match(/<script>([\s\S]*?)<\/script>/);
assert(match, 'Could not find inline <script> in index.html');

// Verify PWA tags and files
assert(html.includes('rel="manifest" href="manifest.json"'), 'Missing manifest link');
assert(html.includes("serviceWorker.register('./sw.js')"), 'Missing SW registration');
const manifest = JSON.parse(fs.readFileSync(__dirname + '/manifest.json', 'utf8'));
assert.strictEqual(manifest.id, '/pokergto/');
assert.strictEqual(manifest.display, 'fullscreen');
assert(fs.existsSync(__dirname + '/sw.js'), 'Missing sw.js');
assert(fs.existsSync(__dirname + '/icon-192.png'), 'Missing icon-192.png');
assert(fs.existsSync(__dirname + '/icon-512.png'), 'Missing icon-512.png');

// Minimal DOM stub for running index.html script in Node
function makeEl(id) {
  return {
    id,
    textContent: '',
    innerHTML: '',
    className: '',
    value: 'full',
    style: {},
    dataset: {},
    classList: {
      set: new Set(),
      add(c) { this.set.add(c); },
      remove(c) { this.set.delete(c); },
      toggle(c, f) { if (f === undefined) { this.set.has(c) ? this.set.delete(c) : this.set.add(c); } else if (f) this.set.add(c); else this.set.delete(c); },
      contains(c) { return this.set.has(c); }
    },
    querySelectorAll() { return []; },
    onclick: null,
    onchange: null
  };
}

const els = {};
const store = {};
const cssVars = {};
const sandbox = {
  console,
  Math,
  Date,
  Set,
  Int8Array,
  Float64Array,
  JSON,
  parseInt,
  parseFloat,
  Number,
  localStorage: {
    getItem: k => store[k] ?? null,
    setItem: (k, v) => { store[k] = String(v); }
  },
  document: {
    documentElement: {
      style: {
        setProperty(k, v) { cssVars[k] = v; }
      }
    },
    getElementById(id) {
      if (!els[id]) els[id] = makeEl(id);
      return els[id];
    },
    addEventListener() {}
  },
  navigator: {},
  window: {
    addEventListener() {}
  }
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(match[1], sandbox);

const G = sandbox.window.PokerGTO;
assert(G, 'window.PokerGTO not exported');

const R = { '2':0,'3':1,'4':2,'5':3,'6':4,'7':5,'8':6,'9':7,'T':8,'J':9,'Q':10,'K':11,'A':12 };
const S = { s:0, h:1, d:2, c:3 };
const C = str => G.makeCard(R[str[0]], S[str[1]]);

// 1. Exact 7-Card Hand Evaluator Tests
console.log('Testing 7-card evaluator...');
const royal = G.evaluateBest(['As','Ks','Qs','Js','Ts','2h','3d'].map(C));
assert.strictEqual(royal.cat, 8);
assert.strictEqual(royal.name, 'Royal Flush');

const wheelSF = G.evaluateBest(['5h','4h','3h','2h','Ah','Kc','Qd'].map(C));
assert.strictEqual(wheelSF.cat, 8);
assert(royal.score > wheelSF.score);

const quads = G.evaluateBest(['9s','9h','9d','9c','Ks','Ah','2d'].map(C));
assert.strictEqual(quads.cat, 7);
assert.strictEqual(quads.score & 0xF000, 12 << 12, 'Quads kicker must be Ace');

const fh = G.evaluateBest(['Ks','Kh','Kd','Qc','Qs','Jd','Jh'].map(C));
assert.strictEqual(fh.cat, 6);
assert(quads.score > fh.score);

const flush = G.evaluateBest(['As','Js','8s','4s','2s','Kd','Kc'].map(C));
assert.strictEqual(flush.cat, 5);
assert(fh.score > flush.score);

const wheel = G.evaluateBest(['As','2d','3c','4h','5s','Kd','9c'].map(C));
assert.strictEqual(wheel.cat, 4);
const sixHi = G.evaluateBest(['6s','2d','3c','4h','5s','Kd','9c'].map(C));
assert.strictEqual(sixHi.cat, 4);
assert(sixHi.score > wheel.score);

// 3-pair kicker edge case: AA KK QQ 2 -> Two Pair A & K with Q kicker (NOT 2!)
const threePairs = G.evaluateBest(['As','Ah','Kd','Kc','Qs','Qh','2d'].map(C));
const twoPairLowKicker = G.evaluateBest(['As','Ah','Kd','Kc','Js','9h','2d'].map(C));
assert.strictEqual(threePairs.cat, 2);
assert(threePairs.score > twoPairLowKicker.score, '3-pair board must pick 3rd pair rank as kicker');

// 2. Preflop GTO Chart Monotonicity & Sum-to-100 Tests
console.log('Testing 169-combo preflop GTO charts...');
const RANKS = ['2','3','4','5','6','7','8','9','T','J','Q','K','A'];
const keys169 = [];
for (let i = 0; i < 13; i++) {
  for (let j = 0; j < 13; j++) {
    if (i === j) keys169.push(RANKS[i] + RANKS[j]);
    else if (i > j) keys169.push(RANKS[i] + RANKS[j] + 's');
    else keys169.push(RANKS[j] + RANKS[i] + 'o');
  }
}

const rfiAvg = {};
for (const pos of ['UTG', 'HJ', 'CO', 'BTN', 'SB']) {
  let sumOpen = 0;
  for (const k of keys169) {
    const r = G.getPreflopRFI(pos, k);
    assert.strictEqual(r.open + r.fold, 100, `RFI ${pos} ${k} must sum to 100`);
    sumOpen += r.open;
  }
  rfiAvg[pos] = sumOpen / 169;
  assert.strictEqual(G.getPreflopRFI(pos, 'AA').open, 100);
  assert.strictEqual(G.getPreflopRFI(pos, 'AKs').open, 100);
}
assert(rfiAvg.UTG < rfiAvg.HJ && rfiAvg.HJ < rfiAvg.CO && rfiAvg.CO < rfiAvg.BTN,
  `RFI frequencies must widen by position: ${JSON.stringify(rfiAvg)}`);
assert.strictEqual(G.getPreflopRFI('UTG', '72o').open, 0, '72o must fold UTG');

for (const k of keys169) {
  const v1 = G.getPreflopVsOpen('BB', 'BTN', k);
  assert.strictEqual(v1.raise + v1.call + v1.fold, 100, `BB vs BTN ${k} sum != 100`);
  const v2 = G.getPreflopVs3Bet(true, k);
  assert.strictEqual(v2.raise + v2.call + v2.fold, 100, `vs3B ${k} sum != 100`);
  const v3 = G.getPreflopVs4Bet(k);
  assert.strictEqual(v3.jam + v3.call + v3.fold, 100, `vs4B ${k} sum != 100`);
}

// 3. Equity Sanity Tests (Heads-Up + Multi-Way)
console.log('Testing Monte Carlo, Multi-Way & River exact equity...');
const aaVsKK = G.calcEquity([C('As'), C('Ah')], [], [{ c1: C('Ks'), c2: C('Kh'), w: 100 }], 400);
assert(aaVsKK > 0.72 && aaVsKK < 0.92, `AA vs KK equity out of range: ${aaVsKK}`);

const aa3Way = G.calcMultiwayEquity(
  [C('As'), C('Ah')],
  [],
  [[{ c1: C('Ks'), c2: C('Kh'), w: 100 }], [{ c1: C('Qs'), c2: C('Qh'), w: 100 }]],
  450
);
assert(aa3Way > 0.55 && aa3Way < aaVsKK, `AA 3-way (${aa3Way}) should be lower than HU (${aaVsKK}) and >55%`);

const riverNut = G.calcEquity(
  [C('As'), C('Ks')],
  [C('Qs'), C('Js'), C('Ts'), C('2d'), C('3c')],
  [{ c1: C('Ah'), c2: C('Ad'), w: 100 }, { c1: C('9s'), c2: C('8s'), w: 100 }]
);
assert.strictEqual(riverNut, 1.0, 'Royal flush on river must have 100% equity');

// 3b. Multi-Way Side-Pot Calculation Test
console.log('Testing multi-way side-pot splits...');
// P0 (short all-in 20bb) has Royal Flush; P1 (100bb) has Trip Aces; P2 (100bb) has Pair of Kings
const spBoard = ['Qs','Js','Ts','2d','3c'].map(C);
const spPlayers = [
  { idx: 0, folded: false, totalCommit: 20, cards: ['As','Ks'].map(C) },
  { idx: 1, folded: false, totalCommit: 100, cards: ['Ah','Ad'].map(C) },
  { idx: 2, folded: false, totalCommit: 100, cards: ['Kh','Kd'].map(C) }
];
const spRes = G.computePots(spPlayers, spBoard);
// Main pot = 20*3 = 60 -> P0; Side pot = 80*2 = 160 -> P1
assert.strictEqual(spRes.awards[0], 60, `Expected P0 main pot 60, got ${spRes.awards[0]}`);
assert.strictEqual(spRes.awards[1], 160, `Expected P1 side pot 160, got ${spRes.awards[1]}`);
assert.strictEqual(spRes.awards[2], 0, `Expected P2 0, got ${spRes.awards[2]}`);

// 4. Full End-to-End Multi-Way Stress Test across 2P, 3P, 6P and all 4 modes
console.log('Running multi-way stress test across 2P / 3P / 6P and all modes...');
for (const seats of [2, 3, 6]) {
  assert.strictEqual(G.setSeatCount(seats), seats);
  assert.strictEqual(G.getSeatCount(), seats);
  for (const m of ['full', 'preflop', 'flop', 'river']) {
    els['modeSelect'].value = m;
    els['modeSelect'].onchange({ target: { value: m } });
    for (let h = 0; h < 25; h++) {
      G.newHand();
      let steps = 0;
      // Verify no duplicate cards dealt across all players + board
      const initSt = G.getState();
      const dealt = new Set();
      for (const p of initSt.players) {
        for (const c of p.cards) { assert(!dealt.has(c), 'Duplicate player card'); dealt.add(c); }
      }
      for (const c of initSt.board) { assert(!dealt.has(c), 'Duplicate board card'); dealt.add(c); }

      while (!G.getState().over && steps < 30) {
        const sol = G.getSolution();
        assert(sol && sol.actions.length >= 2, 'Solver must return at least 2 actions');
        const fSum = Object.values(sol.freqs).reduce((a, b) => a + b, 0);
        assert.strictEqual(fSum, 100, `Solver freqs must sum to 100, got ${fSum}`);
        assert(!Number.isNaN(sol.eq) && sol.eq >= 0 && sol.eq <= 1, `Invalid equity ${sol.eq}`);
        const pick = sol.actions.reduce((best, a) => (sol.freqs[a.id] > sol.freqs[best.id] ? a : best), sol.actions[0]);
        G.handleHeroAction(pick.id);
        const st = G.getState();
        const totalChips = Math.round((st.players.reduce((a, p) => a + p.stack, 0) + st.pot) * 10) / 10;
        assert(Math.abs(totalChips - seats * 100) < 0.25, `Chip conservation broken (${seats}P ${m}): got ${totalChips}, expected ${seats * 100}`);
        for (const p of st.players) assert(p.stack >= -0.01, `Negative stack on seat ${p.pos}: ${p.stack}`);
        steps++;
      }
      assert(G.getState().over, `Hand failed to terminate in ${seats}P mode=${m} after ${steps} steps`);
    }
  }
}

// 5. Font Size Controller Tests
console.log('Testing font size adjuster & persistence...');
assert.strictEqual(G.getFontScale(), 1.0);
assert.strictEqual(G.setFontScale(1.35), 1.35);
assert.strictEqual(cssVars['--fs'], '1.35');
assert.strictEqual(els['fontScaleVal'].textContent, '135%');
assert.strictEqual(store['pokergto_font_scale_v1'], '1.35');
assert.strictEqual(G.setFontScale(3.0), 1.6, 'Should clamp max font scale to 1.6');
assert.strictEqual(G.setFontScale(0.2), 0.8, 'Should clamp min font scale to 0.8');
els['fontIncBtn'].onclick();
assert.strictEqual(G.getFontScale(), 0.85, 'A+ button should step by +0.05');
els['fontDecBtn'].onclick();
assert.strictEqual(G.getFontScale(), 0.8, 'A- button should step by -0.05');
els['fontSlider'].oninput({ target: { value: '125' } });
assert.strictEqual(G.getFontScale(), 1.25, 'Slider should set exact scale');

console.log('ALL POKER GTO & PWA TESTS PASSED!');
