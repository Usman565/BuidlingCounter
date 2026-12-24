// Strategy search with a locked final exam. Usage: node backtest/hunt.mjs [bps]
// Search 2005-2015, one pick per family, then a single look at 2016-now (and 2000-2004 where data exists).
// Signals use the close and trade at the NEXT open. Borrowing costs T-bills + 1%.
import fs from 'node:fs';
import { SP100_2024 } from './universe.mjs';

const COST = Number(process.argv[2] ?? 5) / 1e4;
const DIR = new URL('../data/backtest/', import.meta.url).pathname;
fs.mkdirSync(DIR, { recursive: true });
const SECT = ['XLB', 'XLE', 'XLF', 'XLI', 'XLK', 'XLP', 'XLU', 'XLV', 'XLY'];
const ETFS = ['SPY', 'QQQ', 'IWM', 'EFA', 'IEF', 'TLT', 'GLD', 'RSP', 'MTUM', ...SECT];
const day = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
async function load(sym) {
  const file = `${DIR}${sym}-full.json`;
  for (let a = 0; !fs.existsSync(file); a++) {
    try {
      const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=700000000&period2=${Math.floor(Date.now() / 1000)}&interval=1d`,
        { headers: { 'user-agent': 'Mozilla/5.0 (compatible; council-terminal/0.1)' }, signal: AbortSignal.timeout(20e3) });
      const q = (await r.json()).chart?.result?.[0];
      if (!q?.timestamp) throw new Error(`HTTP ${r.status}`);
      const v = q.indicators.quote[0]; const adj = q.indicators.adjclose?.[0]?.adjclose ?? v.close;
      fs.writeFileSync(file, JSON.stringify(q.timestamp.map((t, i) => [day(t * 1000), v.open[i], v.high[i], v.low[i], v.close[i], adj[i], v.volume[i]]).filter((b) => b[1] > 0 && b[4] > 0 && b[5] > 0)));
    } catch (e) { if (a === 2) return null; await new Promise((r) => setTimeout(r, 1500)); }
  }
  return new Map(JSON.parse(fs.readFileSync(file)).map((b) => [b[0], b]));
}
const raw = {}; const want = [...ETFS, '^IRX', ...SP100_2024]; let w = 0;
await Promise.all(Array.from({ length: 4 }, async () => { while (w < want.length) { const s = want[w++]; raw[s] = await load(s); } }));
const D = [...raw.SPY.keys()]; const N = D.length;
const X = {}; // sym -> adjusted o,h,l,c + volume, aligned to SPY's days
for (const s of [...ETFS, ...SP100_2024]) {
  if (!raw[s]) continue;
  const x = { o: [], h: [], l: [], c: [], v: [], first: -1 }; let last = null;
  D.forEach((d, i) => {
    const b = raw[s].get(d);
    if (b) { const f = b[5] / b[4]; x.o.push(b[1] * f); x.h.push(b[2] * f); x.l.push(b[3] * f); x.c.push(b[5]); x.v.push(b[6] || 0); last = b[5]; if (x.first < 0) x.first = i; }
    else { for (const k of 'ohlc') x[k].push(last); x.v.push(0); }
  });
  X[s] = x;
}
const BILL = []; { let y = 3; for (const d of D) { y = raw['^IRX'].get(d)?.[4] ?? y; BILL.push(y / 100 / 252); } }

// ---- Indicators (value at i uses data up to the close of i) ----
const memo = new Map(); const M = (k, f) => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k); };
const sma = (s, n) => M(`sma${s}${n}`, () => { const c = X[s].c; const out = new Array(N).fill(null); let t = 0; const f = Math.max(0, X[s].first); for (let i = f; i < N; i++) { t += c[i]; if (i - f >= n) t -= c[i - n]; if (i - f >= n - 1) out[i] = t / n; } return out; });
const rsi2 = (s) => M(`rsi${s}`, () => { const c = X[s].c; const out = new Array(N).fill(null); let g = 0, l = 0; for (let i = X[s].first + 1; i < N; i++) { const d = c[i] - c[i - 1]; g = (g + Math.max(d, 0)) / 2; l = (l + Math.max(-d, 0)) / 2; if (i > X[s].first + 5) out[i] = g + l ? (100 * g) / (g + l) : 50; } return out; });
const ibs = (s, i) => { const x = X[s]; return x.h[i] > x.l[i] ? (x.c[i] - x.l[i]) / (x.h[i] - x.l[i]) : 0.5; };
const vol = (s, n) => M(`vol${s}${n}`, () => { const c = X[s].c; return c.map((_, i) => { if (i < X[s].first + n + 1) return null; let t = 0; for (let k = i - n + 1; k <= i; k++) t += Math.log(c[k] / c[k - 1]) ** 2; return Math.sqrt((t / n) * 252); }); });
const ret = (s, i, n) => (i - n >= X[s].first ? X[s].c[i] / X[s].c[i - n] - 1 : null);
const monthEnd = D.map((d, i) => D[i + 1] && D[i + 1].slice(0, 7) !== d.slice(0, 7));
/** 1 while in a trade: enters when enter(i), leaves when leave(i). */
const state = (s, enter, leave) => { const out = new Uint8Array(N); let on = 0; for (let i = Math.max(1, X[s].first + 201); i < N; i++) { if (on) { if (leave(i)) on = 0; } else if (enter(i)) on = 1; out[i] = on; } return out; };
const dip = (s, kind, lvl, trend) => M(`dip${s}${kind}${lvl}${trend}`, () => {
  const ok = (i) => !trend || X[s].c[i] > sma(s, 200)[i];
  return kind === 'rsi' ? state(s, (i) => rsi2(s)[i] < lvl && ok(i), (i) => X[s].c[i] > sma(s, 5)[i])
    : state(s, (i) => ibs(s, i) < lvl && ok(i), (i) => ibs(s, i) > 0.7);
});
const DIPS = [['rsi', 5], ['rsi', 10], ['rsi', 20], ['ibs', 0.1], ['ibs', 0.2], ['ibs', 0.3]];
const monthly = (f) => { const out = new Array(N); let cur = {}; for (let i = 0; i < N; i++) { if (monthEnd[i]) cur = f(i) || {}; out[i] = cur; } return out; };
const daily = (f) => Array.from({ length: N }, (_, i) => f(i));

// ---- Families: name -> list of [label, weights per day] ----
const F = {};
const add = (fam, label, W) => (F[fam] ??= []).push([label, W]);
for (const [k, l] of DIPS) for (const t of [0, 1]) {
  for (const s of ['SPY', 'QQQ']) { const d = dip(s, k, l, t); add(`Buy dips, cash otherwise (${s})`, `${k}<${l}${t ? ' uptrend' : ''}`, daily((i) => (d[i] ? { [s]: 1 } : {}))); }
  const B = ['SPY', 'QQQ', 'IWM', 'EFA', ...SECT]; const ds = B.map((s) => dip(s, k, l, t));
  for (const slots of [3, 5]) add('Buy dips across 13 funds', `${k}<${l}${t ? ' uptrend' : ''} ${slots} slots`, daily((i) => { const on = B.filter((_, j) => ds[j][i]); return Object.fromEntries(on.map((s) => [s, Math.min(1 / slots, 1 / on.length)])); }));
  for (const x of [0.5, 1]) for (const s of ['SPY', 'QQQ']) { const d = dip(s, k, l, t); add('Always SPY, add on dips', `${k}<${l}${t ? ' uptrend' : ''} +${x} ${s}`, daily((i) => (!d[i] ? { SPY: 1 } : s === 'SPY' ? { SPY: 1 + x } : { SPY: 1, QQQ: x }))); }
}
for (const [k, l] of DIPS) for (const n of [150, 200, 250]) { const d = dip('SPY', k, l, 0); const m = sma('SPY', n); add('Trend, or a dip in a downtrend', `${n}d ${k}<${l}`, daily((i) => (X.SPY.c[i] > m[i] || d[i] ? { SPY: 1 } : {}))); }
for (const a of [1, 2, 4, 6]) for (const b of [1, 3, 4]) {
  const inWin = daily((i) => { let left = 0; while (left < 8 && i + left < N && !monthEnd[i + left]) left++; let since = 0; while (since < 8 && i - since > 0 && !monthEnd[i - since]) since++; return left <= a && left > 0 || since < b; }); // calendar is known in advance
  add('Turn of month only', `last ${a} first ${b}`, daily((i) => (inWin[i] ? { SPY: 1 } : {})));
  add('Always SPY, add at turn of month', `last ${a} first ${b}`, daily((i) => ({ SPY: inWin[i] ? 1.5 : 1 })));
}
for (const n of [63, 126, 189, 252]) for (const tr of [0, 1]) for (const safe of ['cash', 'IEF']) add('Nasdaq or S&P, whichever is stronger', `${n}d${tr ? ` trend/${safe}` : ''}`, monthly((i) => (tr && X.SPY.c[i] < sma('SPY', 200)[i] ? (safe === 'IEF' ? { IEF: 1 } : {}) : { [(ret('QQQ', i, n) ?? -9) > ret('SPY', i, n) ? 'QQQ' : 'SPY']: 1 })));
for (const t of [0.12, 0.15, 0.18]) for (const n of [21, 42, 63]) for (const c of [1.5, 2]) add('Volatility control with borrowing', `${t} ${n}d max ${c}`, monthly((i) => ({ SPY: Math.min(c, t / vol('SPY', n)[i]) })));
for (const lev of [1, 1.25, 1.5]) for (const [a, b, g] of [[0.6, 0.3, 0.1], [0.5, 0.3, 0.2], [0.4, 0.4, 0.2], [0.6, 0.2, 0.2], [0.34, 0.33, 0.33]]) for (const bond of ['IEF', 'TLT']) add('Stocks, bonds and gold mix', `${a}/${b}/${g} ${bond} x${lev}`, monthly(() => ({ SPY: a * lev, [bond]: b * lev, GLD: g * lev })));
for (const lev of [1, 1.5, 2]) for (const n of [42, 63, 126]) for (const bond of ['IEF', 'TLT']) add('Risk-balanced mix', `${n}d ${bond} x${lev}`, monthly((i) => { const l = ['SPY', bond, 'GLD']; const iv = l.map((s) => 1 / (vol(s, n)[i] || 1)); const t = iv.reduce((x, y) => x + y); return Object.fromEntries(l.map((s, j) => [s, (lev * iv[j]) / t])); }));
for (const n of [126, 189, 252]) for (const k of [1, 2]) for (const lst of [['SPY', 'QQQ', 'IWM', 'EFA', 'IEF', 'GLD'], ['SPY', 'QQQ', 'TLT', 'GLD'], ['QQQ', 'IEF', 'GLD']]) add('Strongest asset class', `${n}d top ${k} of ${lst.length}`, monthly((i) => Object.fromEntries(lst.filter((s) => ret(s, i, n) != null).sort((a, b) => ret(b, i, n) - ret(a, i, n)).slice(0, k).filter((s) => ret(s, i, n) > 0).map((s) => [s, 1 / k]))));
// Single stocks: hold after a big up day on heavy volume (a stand-in for good earnings), SPY in the unused slots
const L100 = SP100_2024.filter((s) => X[s]);
for (const up of [0.04, 0.06]) for (const rv of [1.5, 2.5]) for (const hold of [20, 40, 60]) {
  const until = Object.fromEntries(L100.map((s) => [s, -1]));
  add('Drift after big up days (stocks)', `+${up * 100}% ${rv}x ${hold}d`, daily((i) => {
    if (i < 60) return {};
    for (const s of L100) {
      if (i < X[s].first + 30 || !X[s].v[i]) continue;
      let av = 0; for (let k = i - 20; k < i; k++) av += X[s].v[k] / 20;
      if (X[s].c[i] / X[s].c[i - 1] - X.SPY.c[i] / X.SPY.c[i - 1] > up && X[s].v[i] > rv * av) until[s] = i + hold;
    }
    const on = L100.filter((s) => until[s] > i).sort((a, b) => until[b] - until[a]).slice(0, 10);
    return { ...Object.fromEntries(on.map((s) => [s, 0.1])), SPY: 1 - on.length / 10 };
  }));
}

// ---- Engine ----
function run(W, a, b, { cost = COST, shift = 0 } = {}) {
  const span = b - a; const target = (i) => W[shift ? a + ((((i - a + shift) % span) + span) % span) : i] || {};
  let e = 1; let hold = { ...target(a - 1 < a && shift ? a : a - 1) }; let prev = null; let inv = 0; let turn = 0; const r = [];
  for (let i = a; i < b; i++) {
    let g = 0; let sum = 0; const h = {};
    for (const s in hold) { const x = X[s]; const q = i > x.first ? x.o[i] / x.c[i - 1] : 1; h[s] = hold[s] * q; g += h[s]; sum += hold[s]; }
    const cash = 1 - sum;
    let v = g + cash * (1 + BILL[i - 1] + (cash < 0 ? 0.01 / 252 : 0)); // overnight, cash or loan interest
    for (const s in h) h[s] /= v;
    const t = target(i - 1); let f = v;
    if (t !== prev && (prev === null || monthEnd[i - 1] || !same(t, prev)) || monthEnd[i - 1]) { // trade at the open
      let tr = 0; for (const s in t) tr += Math.abs(t[s] - (h[s] || 0)); for (const s in h) if (!(s in t)) tr += h[s];
      f *= 1 - tr * cost; turn += tr; for (const s in h) delete h[s]; Object.assign(h, t);
    }
    prev = t;
    let sum2 = 0; g = 0; const n = {};
    for (const s in h) { const x = X[s]; n[s] = h[s] * (i >= x.first ? x.c[i] / x.o[i] : 1); g += n[s]; sum2 += h[s]; }
    const intr = g + 1 - sum2; for (const s in n) n[s] /= intr; hold = n; inv += sum2;
    const day = f * intr; e *= day; r.push(day - 1);
  }
  return stats(r, a, { inv: inv / span, turn: turn / 2 / (span / 252) });
}
const same = (p, q) => { const k = Object.keys(p); if (k.length !== Object.keys(q).length) return false; return k.every((s) => Math.abs(p[s] - (q[s] ?? 9)) < 1e-9); };
function stats(r, a, extra) {
  let e = 1, peak = 1, dd = 0, m = 0; const x = r.map((v, k) => v - BILL[a + k - 1]);
  for (const v of r) { e *= 1 + v; peak = Math.max(peak, e); dd = Math.min(dd, e / peak - 1); }
  for (const v of x) m += v / x.length; let sd = 0; for (const v of x) sd += (v - m) ** 2 / x.length; sd = Math.sqrt(sd);
  return { cagr: e ** (252 / r.length) - 1, dd, sharpe: (m / sd) * Math.sqrt(252), vol: sd * Math.sqrt(252), r, ...extra };
}
const at = (d) => D.findIndex((x) => x >= d);
const SPYW = Array.from({ length: N }, () => ({ SPY: 1 }));
const pass = (s, b) => s.sharpe > b.sharpe && (s.cagr >= b.cagr || (s.cagr >= b.cagr - 0.02 && s.dd >= (b.dd * 2) / 3));
const pc = (x) => `${(100 * x).toFixed(1)}%`.padStart(7);
const show = (s) => `${pc(s.cagr)}/yr  worst ${pc(s.dd)}  sharpe ${s.sharpe.toFixed(2)}  invested ${pc(s.inv)}  turnover ${s.turn.toFixed(0)}x`;

const [A, B] = [at('2005-01-01'), at('2016-01-01')];
const spy = run(SPYW, A, B);
const total = Object.values(F).reduce((n, v) => n + v.length, 0);
console.log(`${total} versions in ${Object.keys(F).length} families. Data to ${D[N - 1]}. ${COST * 1e4} bps a trade.\n\nSEARCH 2005-2015 (SPY: ${show(spy)})`);
{ // plumbing checks
  const peek = daily((i) => (X.SPY.c[i + 1] > X.SPY.o[i + 1] ? { SPY: 1 } : {})); const c = run(peek, A, B);
  const coin = daily((i) => ((i * 2654435761) % 4294967296 < 2147483648 ? { SPY: 1 } : {})); const z = run(coin, A, B);
  console.log(`check: sees tomorrow ${pc(c.cagr)}/yr sharpe ${c.sharpe.toFixed(1)} | coin flip ${pc(z.cagr)}/yr sharpe ${z.sharpe.toFixed(2)}`);
}
const finalists = [];
for (const [fam, list] of Object.entries(F)) {
  const res = list.map(([label, W]) => ({ label, W, s: run(W, A, B) })).sort((x, y) => y.s.sharpe - x.s.sharpe);
  const ok = res.filter((x) => pass(x.s, spy)); const share = ok.length / res.length;
  // Pick (fixed before the exam): highest return among passing versions with a drop no worse than SPY's
  const pick = ok.filter((x) => x.s.dd >= spy.dd).sort((x, y) => y.s.cagr - x.s.cagr)[0];
  const go = share >= 0.5 && pick;
  console.log(`${go ? 'THROUGH' : '   out '} ${fam.padEnd(38)} ${ok.length}/${res.length} passed | best: ${res[0].label.padEnd(22)} ${show(res[0].s)}`);
  if (go) finalists.push({ fam, ...pick });
}
if (process.env.SEARCH_ONLY) process.exit(0);

if (process.env.REVIEW) { review(); process.exit(0); }
const exam = (name, a, b, K = 100) => {
  const base = run(SPYW, a, b);
  console.log(`\n${name} (SPY: ${show(base)})`);
  const rs = [];
  for (const f of finalists) {
    const need = Object.keys(f.W[a + 5]).concat(Object.keys(f.W[Math.min(b - 1, a + 400)]));
    if (need.some((s) => X[s].first > a - 1 && !f.fam.includes('stocks')) || (f.fam.includes('gold') && X.GLD.first > a)) { console.log(`${f.fam.padEnd(38)} no data that far back`); continue; }
    const s = run(f.W, a, b); rs.push(s);
    let beat = 0; for (let k = 1; k <= K; k++) if (run(f.W, a, b, { shift: Math.floor(((b - a) * k) / (K + 1)) }).sharpe >= s.sharpe) beat++;
    const x2 = run(f.W, a, b, { cost: COST * 2 });
    console.log(`${pass(s, base) ? 'PASS' : 'fail'} ${f.fam.padEnd(38)} ${f.label.padEnd(20)} ${show(s)} | scrambled versions as good: ${K ? `${((100 * beat) / K).toFixed(0)}%` : 'n/a'} | double costs ${pc(x2.cagr)}`);
  }
  if (rs.length > 1) { const mix = stats(rs[0].r.map((_, k) => rs.reduce((t, s) => t + s.r[k], 0) / rs.length), a, { inv: rs.reduce((t, s) => t + s.inv, 0) / rs.length, turn: rs.reduce((t, s) => t + s.turn, 0) / rs.length }); console.log(`${pass(mix, base) ? 'PASS' : 'fail'} ${'All finalists, equal parts'.padEnd(59)} ${show(mix)}`); }
};
exam('FINAL EXAM 2016-now', B, N);
exam('OLDER YEARS 2000-2004', at('2000-06-01'), A, 0);
exam('FAIR STOCK LIST ONLY, 2024-now', at('2024-02-01'), N, 0);
{ const eq = monthly(() => Object.fromEntries(L100.map((s) => [s, 1 / L100.length]))); console.log('Whole stock list held equally:', show(run(eq, at('2024-02-01'), N)), '| 2016-now', show(run(eq, B, N))); }

if (process.env.STRESS) {
  const base = (a, b) => run(SPYW, a, b);
  const E = [['2000-04', at('2000-06-01'), A], ['2005-15', A, B], ['2016-now', B, N]];
  /** Average daily return beyond what its market exposure explains, with a t-score (about 2+ is good evidence). */
  const alpha = (r, m, a) => {
    const x = m.map((v, k) => v - BILL[a + k - 1]); const y = r.map((v, k) => v - BILL[a + k - 1]); const n = x.length;
    const mx = x.reduce((p, q) => p + q) / n; const my = y.reduce((p, q) => p + q) / n;
    let sxy = 0, sxx = 0; for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; }
    const beta = sxy / sxx; const al = my - beta * mx; let se = 0; for (let i = 0; i < n; i++) se += (y[i] - al - beta * x[i]) ** 2; se = Math.sqrt(se / n / n);
    return `beta ${beta.toFixed(2)} edge ${pc(al * 252)}/yr t=${(al / se).toFixed(1)}`;
  };
  const years = (r, m, a) => { const o = {}; r.forEach((v, k) => { const q = (o[D[a + k].slice(0, 4)] ??= [1, 1]); q[0] *= 1 + v; q[1] *= 1 + m[k]; }); return Object.entries(o).map(([k, v]) => `${k.slice(2)}:${((v[0] - v[1]) * 100).toFixed(0)}`).join(' '); };
  const two = finalists.filter((f) => /add on dips|Drift/.test(f.fam));
  console.log('\n===== STRESS TESTS =====');
  for (const f of two) {
    console.log(`\n${f.fam} [${f.label}]`);
    for (const [n, a, b] of E) { const s = run(f.W, a, b); console.log(`  ${n}: ${alpha(s.r, base(a, b).r, a)}`); }
    const a = E[0][1]; const s = run(f.W, a, N); const m = base(a, N);
    console.log(`  whole period: ${pc(s.cagr)} vs SPY ${pc(m.cagr)}; ${alpha(s.r, m.r, a)}\n  points ahead of SPY by year: ${years(s.r, m.r, a)}`);
    const d = s.r.map((v, k) => v - m.r[k]).sort((x, y) => y - x); const tot = d.reduce((x, y) => x + y);
    console.log(`  share of the lead from its 10 best days: ${((100 * d.slice(0, 10).reduce((x, y) => x + y)) / tot).toFixed(0)}%`);
    const res = F[f.fam].map(([l, W]) => [l, run(W, B, N)]); const sb = base(B, N);
    console.log(`  all versions 2016-now: ${res.filter((x) => x[1].cagr > sb.cagr).length}/${res.length} beat SPY's return, ${res.filter((x) => x[1].sharpe > sb.sharpe).length}/${res.length} beat it for the risk, ${res.filter((x) => pass(x[1], sb)).length} pass. Median ${pc(res.map((x) => x[1].cagr).sort((x, y) => x - y)[res.length >> 1])}/yr`);
  }
  // Dip add-on: SPY-only version, and gentler size, all eras
  for (const [l, W] of F['Always SPY, add on dips'].filter(([l]) => /^rsi<(5|10) \+/.test(l))) console.log(`  dips ${l.padEnd(16)} ${E.map(([n, a, b]) => { const s = run(W, a, b); const m = base(a, b); return `${n} ${pc(s.cagr)} (SPY ${pc(m.cagr)}) sharpe ${s.sharpe.toFixed(2)}/${m.sharpe.toFixed(2)}`; }).join(' | ')}`);
  // Drift: is it the event, or just owning these stocks? Compare each trade with the same stock at other times and the list
  const f = two.find((x) => /Drift/.test(x.fam)); const list = monthly(() => Object.fromEntries(L100.filter((s) => X[s].first < B - 30).map((s) => [s, 1 / L100.length])));
  for (const [n, a] of [['2016-now', B], ['2024-now (fair list)', at('2024-02-01')]]) { const s = run(f.W, a, N); console.log(`  drift vs owning the whole list, ${n}: ${alpha(s.r, run(list, a, N).r, a)}`); }
  const contrib = {}; for (let i = B; i < N - 1; i++) for (const s in f.W[i - 1]) if (s !== 'SPY') contrib[s] = (contrib[s] || 0) + f.W[i - 1][s] * (X[s].c[i] / X[s].c[i - 1] - X.SPY.c[i] / X.SPY.c[i - 1]);
  const top = Object.entries(contrib).sort((p, q) => q[1] - p[1]); console.log(`  biggest contributors 2016-now: ${top.slice(0, 6).map(([s, v]) => `${s} ${(100 * v).toFixed(0)}`).join(', ')}; worst: ${top.slice(-3).map(([s, v]) => `${s} ${(100 * v).toFixed(0)}`).join(', ')}; sum ${(100 * top.reduce((p, q) => p + q[1], 0)).toFixed(0)} points`);
  for (const k of [3, 6]) { const no = new Set(top.slice(0, k).map((x) => x[0])); const W = f.W.map((t) => { const o = {}; let spy = t.SPY || 0; for (const s in t) if (s !== 'SPY') { if (no.has(s)) spy += t[s]; else o[s] = t[s]; } o.SPY = spy; return o; }); console.log(`  without its best ${k} stocks: ${pc(run(W, B, N).cagr)}/yr vs SPY ${pc(base(B, N).cagr)}`); }
}

/** Checks raised by an outside review of the 'ride big up days' rule. The rule itself is not changed. */
function review() {
  const f = finalists.find((x) => /Drift/.test(x.fam)); const W = f.W; const fair = at('2024-02-01');
  const periods = [['2016-now', B], ['2024-now', fair]];
  console.log(`\nREVIEW CHECKS: ${f.label}`);
  const table = (label, w) => console.log(`${label.padEnd(44)} ${periods.map(([n, a]) => { const x = run(w, a, N); return `${n} ${pc(x.cagr)} drop ${pc(x.dd)} sharpe ${x.sharpe.toFixed(2)}`; }).join(' | ')}`);
  console.log('-- 1. When do we buy? (the published result uses the next open)');
  const real = Object.fromEntries(Object.keys(X).map((s) => [s, X[s].o]));
  const swap = (g) => { for (const s in X) X[s].o = g(s); };
  const late = (n) => W.map((_, i) => W[Math.max(0, i - n)]);
  swap((s) => X[s].c.map((_, i) => X[s].c[i - 1] ?? X[s].c[i])); table('same-day close (impossible, for comparison)', W);
  swap((s) => real[s]); table('next open (what we reported)', W);
  swap((s) => X[s].c); table('next close', W);
  swap((s) => real[s]); table('one extra day late', late(1)); table('three extra days late', late(3)); table('five extra days late', late(5));
  console.log('-- 2. Other yardsticks');
  for (const s of ['SPY', 'QQQ', 'RSP', 'MTUM']) table(`hold ${s}`, Array.from({ length: N }, () => ({ [s]: 1 })));
  table('hold the whole stock list equally', monthly((i) => { const l = L100.filter((s) => X[s].first < i); return Object.fromEntries(l.map((s) => [s, 1 / l.length])); }));
  // Regression on several funds at once: what is left after market, tech and momentum exposure?
  const ols = (ys, xs) => { const n = ys.length; const Z = xs.map((x) => x); const k = Z.length + 1; const col = (j) => (j ? Z[j - 1] : null); const v = (j, i) => (j ? col(j)[i] : 1);
    const A2 = Array.from({ length: k }, (_, p) => Array.from({ length: k }, (_, q) => { let t = 0; for (let i = 0; i < n; i++) t += v(p, i) * v(q, i); return t; }));
    const inv = A2.map((row, p) => [...row, ...row.map((_, q) => +(p === q))]); for (let p = 0; p < k; p++) { const d = inv[p][p]; for (let q = 0; q < 2 * k; q++) inv[p][q] /= d; for (let r2 = 0; r2 < k; r2++) if (r2 !== p) { const m = inv[r2][p]; for (let q = 0; q < 2 * k; q++) inv[r2][q] -= m * inv[p][q]; } }
    const I = inv.map((row) => row.slice(k)); const xy = Array.from({ length: k }, (_, p) => { let t = 0; for (let i = 0; i < n; i++) t += v(p, i) * ys[i]; return t; });
    const b = I.map((row) => row.reduce((t, z, q) => t + z * xy[q], 0)); let e = 0; for (let i = 0; i < n; i++) { let h = 0; for (let j = 0; j < k; j++) h += b[j] * v(j, i); e += (ys[i] - h) ** 2; }
    return { b, t: b[0] / Math.sqrt((e / (n - k)) * I[0][0]) }; };
  const ex = (w, a) => run(w, a, N).r.map((v, k) => v - BILL[a + k - 1]); const H = (s) => Array.from({ length: N }, () => ({ [s]: 1 }));
  for (const [n, a] of periods) for (const set of [['SPY'], ['SPY', 'QQQ'], ['SPY', 'QQQ', 'MTUM']]) { const o = ols(ex(W, a), set.map((s) => ex(H(s), a))); console.log(`${n}: edge after ${set.join(' + ')} exposure ${pc(o.b[0] * 252)}/yr, t=${o.t.toFixed(1)}  (betas ${o.b.slice(1).map((x) => x.toFixed(2)).join(', ')})`); }
  console.log('-- 3. How many trades, and how independent?');
  for (const [n, a] of periods) { let c = 0; const days = new Set(); const names = new Set(); let slots = 0; for (let i = a; i < N; i++) { const on = Object.keys(W[i]).filter((s) => s !== 'SPY'); slots += on.length; for (const s of on) if (!(s in W[i - 1])) { c++; days.add(D[i]); names.add(s); } } const y = (N - a) / 252; const wk = new Set([...days].map((d) => Math.floor(Date.parse(d) / 6048e5))); console.log(`${n}: ${c} stock trades (${(c / y).toFixed(0)} a year) in ${names.size} names, on ${(days.size / y).toFixed(0)} different days and ${(wk.size / y).toFixed(0)} different weeks a year; ${(slots / (N - a)).toFixed(1)} of 10 slots used on average`); }
  console.log('-- 4. Luck, allowing for how much we searched');
  const alphaT = (w, a) => ols(ex(w, a), [ex(SPYW, a)]).t; const Phi = (z) => { const t = 1 / (1 + 0.3275911 * (Math.abs(z) / Math.SQRT2)); const e = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2); return z > 0 ? (1 + e) / 2 : (1 - e) / 2; };
  const t = alphaT(W, B); const p1 = 1 - Phi(t); console.log(`2016-now t=${t.toFixed(2)}: chance of luck ${(100 * p1).toFixed(1)}% if it were the only idea; ${(100 * (1 - (1 - p1) ** finalists.length)).toFixed(0)}% allowing for the ${finalists.length} finalists examined`);
}
