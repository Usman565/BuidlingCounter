// Tests slow, published strategies on dividend-adjusted daily prices. Usage: node backtest/slow.mjs [bps]
// Signals use the close; trades happen at the NEXT close. Idle cash earns the 13-week T-bill rate.
import fs from 'node:fs';
import { SP100_2024 } from './universe.mjs';

const COST = Number(process.argv[2] ?? 5) / 1e4;
const DIR = new URL('../data/backtest/', import.meta.url).pathname;
fs.mkdirSync(DIR, { recursive: true });
const SECT = ['XLB', 'XLE', 'XLF', 'XLI', 'XLK', 'XLP', 'XLU', 'XLV', 'XLY'];
const ETFS = ['SPY', 'EFA', 'IEF', 'GLD', 'VNQ', 'MTUM', 'SPMO', ...SECT];
const day = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

async function load(sym) {
  const file = `${DIR}${sym}-adj.json`;
  if (!fs.existsSync(file)) {
    for (let a = 0; ; a++) {
      try {
        const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=700000000&period2=${Math.floor(Date.now() / 1000)}&interval=1d`,
          { headers: { 'user-agent': 'Mozilla/5.0 (compatible; council-terminal/0.1)' }, signal: AbortSignal.timeout(20e3) });
        const q = (await r.json()).chart?.result?.[0];
        if (!q?.timestamp) throw new Error(`HTTP ${r.status}`);
        const px = q.indicators.adjclose?.[0]?.adjclose ?? q.indicators.quote[0].close;
        fs.writeFileSync(file, JSON.stringify(q.timestamp.map((t, i) => [day(t * 1000), px[i]]).filter((x) => x[1] != null)));
        break;
      } catch (e) { if (a === 2) { console.log(`${sym} unavailable: ${e.message}`); return null; } await new Promise((r) => setTimeout(r, 1500)); }
    }
  }
  return new Map(JSON.parse(fs.readFileSync(file)));
}
const raw = {};
const want = [...ETFS, '^IRX', ...SP100_2024];
let w = 0;
await Promise.all(Array.from({ length: 4 }, async () => { while (w < want.length) { const s = want[w++]; raw[s] = await load(s); } }));

const D = [...raw.SPY.keys()];
const N = D.length;
const P = {};
for (const s of [...ETFS, ...SP100_2024]) if (raw[s]) { let last = null; P[s] = D.map((d) => (last = raw[s].get(d) ?? last)); }
let y = 3;
const CASH = [1];
for (let i = 1; i < N; i++) { y = raw['^IRX'].get(D[i - 1]) ?? y; CASH.push(CASH[i - 1] * (1 + y / 100 / 252)); }
P.CASH = CASH;

// ---- Building blocks (i = signal day) ----
const M = 21;
const avg = (a, i, n) => { let t = 0; for (let k = i - n + 1; k <= i; k++) t += a[k]; return t / n; };
const up = (s, i, months) => P[s][i] > avg(P[s], i, months * M);
const mom = (s, i, months, skip = 0) => P[s][i - skip * M] / P[s][i - months * M] - 1;
const vol = (s, i, n) => { let v = 0; for (let k = i - n + 1; k <= i; k++) v += Math.log(P[s][k] / P[s][k - 1]) ** 2; return Math.sqrt((v / n) * 252); };
const eq = (list, share = 1) => Object.fromEntries(list.map((s) => [s, share / list.length]));
const topN = (list, i, n, months, skip = 0) => list.filter((s) => P[s]?.[i - months * M - 1]).sort((a, b) => mom(b, i, months, skip) - mom(a, i, months, skip)).slice(0, n);
const FIVE = ['SPY', 'EFA', 'IEF', 'GLD', 'VNQ'];

// name -> [version(p) => weights at day i, published settings, nudged settings]
const STRATS = {
  'SPY trend': [(p) => (i) => (up('SPY', i, p) ? { SPY: 1 } : {}), 10, [6, 8, 9, 11, 12]],
  'Dual momentum': [(p) => (i) => { const b = mom('SPY', i, p) >= mom('EFA', i, p) ? 'SPY' : 'EFA'; return mom('SPY', i, p) > mom('CASH', i, p) ? { [b]: 1 } : { IEF: 1 }; }, 12, [6, 8, 10, 11, 13]],
  'Sector top 3': [([m, n]) => (i) => eq(topN(SECT, i, n, m)), [12, 3], [[6, 3], [9, 3], [12, 2], [12, 4], [10, 3]]],
  'Sector top 3 + cash switch': [([m, n]) => (i) => (up('SPY', i, 10) ? eq(topN(SECT, i, n, m)) : {}), [12, 3], [[6, 3], [9, 3], [12, 2], [12, 4], [10, 3]]],
  'Five-asset trend': [(p) => (i) => eqEach(FIVE.filter((s) => up(s, i, p))), 10, [6, 8, 9, 11, 12]],
  'Volatility control': [([t, n]) => (i) => ({ SPY: Math.min(1, t / vol('SPY', i, n)) }), [0.15, 21], [[0.12, 21], [0.18, 21], [0.15, 42], [0.15, 63], [0.2, 21]]],
};
function eqEach(on) { return Object.fromEntries(on.map((s) => [s, 0.2])); }

/** Monthly rebalance (offset = trading days after month end). Returns the daily equity curve. */
function run(signal, from, to = N - 1, offset = 0, cost = COST) {
  let eqv = 1; let hold = {}; let turn = 0; let inv = 0;
  const curve = [1]; const start = from;
  const ends = new Set();
  for (let i = 1; i < N; i++) if (D[i].slice(0, 7) !== D[i - 1].slice(0, 7)) ends.add(i - 1 + offset);
  // Start already positioned
  let first = from - 1; while (first > 0 && !ends.has(first)) first--;
  hold = { ...signal(first) };
  for (let i = start + 1; i <= to; i++) {
    let g = 0; let sum = 0; const next = {};
    for (const [s, x] of Object.entries(hold)) { const r = P[s][i] / P[s][i - 1]; next[s] = x * r; g += x * r; sum += x; }
    g += (1 - sum) * (CASH[i] / CASH[i - 1]);
    eqv *= g;
    for (const s in next) next[s] /= g;
    hold = next; inv += sum;
    if (ends.has(i - 1)) {
      const t = signal(i - 1);
      const traded = [...new Set([...Object.keys(t), ...Object.keys(hold)])].reduce((a, s) => a + Math.abs((t[s] || 0) - (hold[s] || 0)), 0);
      eqv *= 1 - traded * cost; turn += traded; hold = { ...t };
    }
    curve.push(eqv);
  }
  return stats(curve, start, { turn: turn / 2 / ((to - start) / 252), inv: inv / (to - start) });
}
function stats(c, start, extra = {}) {
  let peak = c[0]; let dd = 0; const r = [];
  for (let k = 1; k < c.length; k++) { peak = Math.max(peak, c[k]); dd = Math.min(dd, c[k] / peak - 1); r.push(c[k] / c[k - 1] - CASH[start + k] / CASH[start + k - 1]); }
  const m = r.reduce((a, b) => a + b, 0) / r.length; const sd = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length);
  return { cagr: c.at(-1) ** (252 / (c.length - 1)) - 1, dd, sharpe: (m / sd) * Math.sqrt(252), curve: c, start, ...extra };
}
const at = (d) => D.findIndex((x) => x >= d);
const pc = (x) => `${(100 * x).toFixed(1)}%`.padStart(7);
const show = (n, s) => `${n.padEnd(30)} ${pc(s.cagr)}/yr  worst ${pc(s.dd)}  sharpe ${s.sharpe.toFixed(2)}${s.inv != null ? `  invested ${pc(s.inv)}  turnover ${s.turn.toFixed(1)}x/yr` : ''}`;
const passes = (s, b) => s.cagr >= b.cagr || (s.cagr >= b.cagr - 0.02 && s.dd >= b.dd * (2 / 3));
const SPYsig = () => ({ SPY: 1 });
const PERIODS = [['2007-2013', at('2007-01-01'), at('2014-01-01')], ['2014-now', at('2014-01-01'), N - 1]];
const FULL = [at('2007-01-01'), N - 1];

console.log(`Data to ${D[N - 1]}. Cost ${COST * 1e4} bps per dollar traded. IRX sample ${y}%`);
const spyFull = run(SPYsig, ...FULL);
for (const [n, a, b] of [['2007-now', ...FULL], ...PERIODS]) {
  console.log(`\n--- ${n} ---`);
  console.log(show('SPY (dividends included)', run(SPYsig, a, b)));
  console.log(show('60% SPY / 40% bonds', run(() => ({ SPY: 0.6, IEF: 0.4 }), a, b)));
  const spy = run(SPYsig, a, b);
  for (const [k, [f, p]] of Object.entries(STRATS)) {
    const s = run(f(p), a, b);
    // Same average SPY exposure without any timing: does the timing itself add anything?
    const blend = run(() => ({ SPY: s.inv }), a, b, 0, 0);
    console.log(`${show(k, s)}  ${passes(s, spy) ? 'PASS' : 'fail'}  (untimed SPY/cash mix: ${pc(blend.cagr)}, ${pc(blend.dd)})`);
  }
}

console.log('\n--- Robustness: 6 settings x 10 trading days = 60 versions each ---');
for (const [k, [f, p, alt]] of Object.entries(STRATS)) {
  const out = PERIODS.map(([, a, b]) => {
    const res = [];
    for (const q of [p, ...alt]) for (let o = 0; o < 20; o += 2) res.push([run(f(q), a, b, o), run(SPYsig, a, b)]);
    return res;
  });
  const both = out[0].filter((x, i) => passes(...x) && passes(...out[1][i])).length;
  const c = (j) => { const v = out[j].map((x) => x[0].cagr).sort((a, b) => a - b); return `${pc(v[0])} to ${pc(v.at(-1))} (median ${pc(v[30])}), passed ${out[j].filter((x) => passes(...x)).length}/60`; };
  console.log(`${k.padEnd(30)} 2007-13: ${c(0)} | 2014-now: ${c(1)} | passed both: ${both}/60`);
}

console.log('\n--- Older history (before most of these were published) ---');
{ const a = at('1995-01-01'); const b = at('2007-01-01'); console.log(show('SPY 1995-2006', run(SPYsig, a, b))); console.log(show('SPY trend 1995-2006', run(STRATS['SPY trend'][0](10), a, b))); }
{ const a = at('2000-03-01'); const b = at('2007-01-01'); console.log(show('SPY 2000-2006', run(SPYsig, a, b))); for (const k of ['Sector top 3', 'Sector top 3 + cash switch']) console.log(show(`${k} 2000-2006`, run(STRATS[k][0]([12, 3]), a, b))); }

console.log('\n--- Real momentum funds (after their own fees and trading) ---');
for (const s of ['MTUM', 'SPMO']) { const a = P[s].findIndex(Boolean) + 1; console.log(show(`${s} since ${D[a]}`, run(() => ({ [s]: 1 }), a))); console.log(show('  SPY, same dates', run(SPYsig, a))); }

console.log('\n--- Strongest stocks (S&P 100 list as of Jan 2024) ---');
const list = SP100_2024.filter((s) => P[s]);
for (const [n, a, b] of [['2024-now, fair', at('2024-01-31'), N - 1], ['2014-2023, FLATTERED: list picked with hindsight', at('2014-01-01'), at('2024-01-01')]]) {
  console.log(n);
  console.log(show('  SPY', run(SPYsig, a, b)));
  const all = list.filter((s) => P[s][a - 260]);
  console.log(show('  Whole list equally', run(() => eq(all), a, b)));
  const res = [];
  for (const m of [6, 9, 12]) for (const k of [5, 10, 20]) for (let o = 0; o < 20; o += 4) res.push(run((i) => eq(topN(list, i, k, m, 1)), a, b, o));
  console.log(show('  Top 10, 12-month (standard)', run((i) => eq(topN(list, i, 10, 12, 1)), a, b)));
  console.log(show('  Same + cash switch', run((i) => (up('SPY', i, 10) ? eq(topN(list, i, 10, 12, 1)) : {}), a, b)));
  const v = res.map((r) => r.cagr).sort((x, z) => x - z); console.log(`  45 versions: ${pc(v[0])} to ${pc(v.at(-1))}, median ${pc(v[22])}`);
  const rnd = []; let seed = 11; const rr = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let j = 0; j < 200; j++) rnd.push(run(() => eq([...all].map((s) => [rr(), s]).sort((x, z) => x[0] - z[0]).slice(0, 10).map((x) => x[1])), a, b).cagr);
  rnd.sort((x, z) => x - z); console.log(`  10 random stocks a month, 200 runs: middle 90% ${pc(rnd[10])} to ${pc(rnd[189])}, median ${pc(rnd[100])}`);
}
fs.writeFileSync(`${DIR}slow-result.json`, JSON.stringify(Object.fromEntries([['SPY', spyFull.curve], ...Object.entries(STRATS).map(([k, [f, p]]) => [k, run(f(p), ...FULL).curve])])));
