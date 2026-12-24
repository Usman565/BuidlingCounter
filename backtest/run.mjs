// Replays the app's real rules over past prices. Usage: node backtest/run.mjs <sp100|watchlist> <1h|1d> [bps]
// No headlines, AI, screener movers or earnings calendar: old versions of those aren't available.
import fs from 'node:fs';
import { config } from '../server/config.js';
import { computeSnapshot } from '../server/market/index.js';
import { nyParts } from '../server/market/clock.js';
import { scanSnapshot } from '../server/scanner.js';
import { regimeTone } from '../server/agents/context.js';
import { technicalView } from '../server/agents/technical.js';
import { bullCase, bearCase } from '../server/agents/debaters.js';
import { ruleVerdict } from '../server/agents/chair.js';
import { sizeTrade } from '../server/agents/risk.js';
import { trailedStop, MAX_HOLD_DAYS } from '../server/monitor.js';
import { WATCHLIST, SP100_2024 } from './universe.mjs';

config.openrouterKey = ''; // rules only
const [uni = 'sp100', tf = '1h', bps = '5'] = process.argv.slice(2);
const BEST_CASE = process.env.BEST_CASE === '1'; // sensitivity: target before stop inside a bar
const SLIP = Number(bps) / 1e4;
const L = {
  riskPerTradePct: config.riskPerTradePct, maxPositionPct: config.maxPositionPct,
  maxOpenPositions: config.maxOpenPositions, maxDailyLossPct: config.maxDailyLossPct,
};
const DIR = new URL('../data/backtest/', import.meta.url).pathname;
const load = (s, i) => {
  const f = `${DIR}${s}-${i}.json`;
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f)).map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v, d: nyParts(t).date })) : null;
};
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

// ---- Timeline: every bar SPY traded ----
const today = process.env.CHECK ? '9999' : nyParts().date; // finished days only
const spyBars = load('SPY', tf).filter((b) => b.d < today && (tf === '1d' || nyParts(b.t).minutes < 960));
const T = spyBars.map((b) => b.t);
const D = spyBars.map((b) => b.d);
const idx = new Map(T.map((t, i) => [t, i]));
const lastOfDay = D.map((d, i) => D[i + 1] !== d);
const dayStart = D.map((d, i) => { let k = i; while (k > 0 && D[k - 1] === d) k--; return k; });
const N = T.length;

let dropped = 0;
function prepare(sym) {
  const daily = load(sym, '1d');
  if (!daily) return null;
  const byDate = new Map(daily.map((b, i) => [b.d, i]));
  const bars = new Array(N).fill(null);
  for (const b of tf === '1d' ? daily : load(sym, tf)) {
    const i = idx.get(b.t) ?? (tf === '1d' ? D.indexOf(b.d) : undefined);
    const di = byDate.get(b.d);
    if (i == null || i < 0 || di == null) continue;
    // Drop bars that disagree with the day's official range (bad ticks, split glitches)
    const day = daily[di];
    if (b.c > day.h * 1.02 || b.c < day.l * 0.98) { dropped++; continue; }
    bars[i] = { ...b, h: Math.min(b.h, day.h * 1.02), l: Math.max(b.l, day.l * 0.98) };
  }
  const dayVol = new Map();
  bars.forEach((b, i) => b && dayVol.set(D[i], (dayVol.get(D[i]) || 0) + b.v));
  return { sym, daily, byDate, bars, dayVol };
}

/** What the app would have seen at the close of bar k. */
function snapAt(S, k) {
  const di = S.byDate.get(D[k]);
  if (di == null || di < 210 || !S.bars[k]) return null;
  const ib = [];
  for (let j = dayStart[k]; j <= k; j++) if (S.bars[j]) ib.push(S.bars[j]);
  const dbars = S.daily.slice(Math.max(0, di - 251), di);
  // Volume is compared with the same feed's own 20-day average
  const vols = dbars.slice(-20).map((b) => S.dayVol.get(b.d)).filter((v) => v > 0);
  return computeSnapshot({
    symbol: S.sym, price: S.bars[k].c, prevClose: S.daily[di - 1].c, ib, dbars,
    dayVol: ib.reduce((s, b) => s + b.v, 0),
    avgVol20: vols.length >= 15 ? mean(vols) : null,
    sessionFrac: lastOfDay[k] ? 1 : Math.min(1, ((k - dayStart[k] + 1) * 60) / 390),
  });
}

/** Trade from the open of bar k0+1 until stop, target or time stop. Worst case first inside a bar. */
function simulate(S, k0, plan, slip = SLIP) {
  const dir = plan.bias === 'short' ? -1 : 1;
  const first = S.bars[k0 + 1];
  if (!first) return null;
  if (lastOfDay[k0]) { // queued overnight: same cancel rules as the broker
    const dist = Math.abs(plan.entry - plan.stop);
    if ((first.o - plan.stop) * dir <= 0 || Math.abs(first.o - plan.entry) > 1.5 * dist) return null;
  }
  const entry = first.o * (1 + dir * slip);
  const shift = entry - plan.entry;
  const stop0 = plan.stop + shift;
  const target = plan.target + shift;
  const R = Math.abs(entry - stop0);
  let stop = stop0;
  let best = entry;
  const done = (k, px, why) => {
    const exit = px * (1 - dir * slip);
    return { k0, exitK: k, entry, exit, R, dir, r: ((exit - entry) * dir) / R, ret: ((exit - entry) * dir) / entry, why };
  };
  for (let k = k0 + 1; k < N; k++) {
    const b = S.bars[k];
    if (!b) continue;
    if (T[k] - T[k0 + 1] > MAX_HOLD_DAYS * 864e5) return done(k, b.o, 'time');
    const [bad, good] = dir > 0 ? [b.l, b.h] : [b.h, b.l];
    if (BEST_CASE && (good - target) * dir >= 0) return done(k, (b.o - target) * dir >= 0 ? b.o : target, 'target');
    if ((bad - stop) * dir <= 0) return done(k, (b.o - stop) * dir <= 0 ? b.o : stop, stop === stop0 ? 'stop' : 'trail');
    if ((good - target) * dir >= 0) return done(k, (b.o - target) * dir >= 0 ? b.o : target, 'target');
    best = dir > 0 ? Math.max(best, good) : Math.min(best, good);
    stop = trailedStop({ entry, stop, R, best, dir });
    if ((b.c - stop) * dir <= 0) return done(k, stop, 'trail');
  }
  return null; // still open when the data ends
}

const rulePlanFor = async (snap, bias, hits, score) => technicalView({ snap, cand: { hits, score, bias }, brief: '' });

// ---- Pass 1: what the council would say about every stock at every bar ----
const SPY = prepare('SPY');
const names = uni === 'watchlist' ? WATCHLIST : SP100_2024;
const stocks = names.map(prepare).filter(Boolean);
const signals = Array.from({ length: N }, () => []);
const reviewed = Array.from({ length: N }, () => []);
const pool = new Map(); // every possible entry, sampled: `${sym}|${dir}` -> [{k, r, ret}]
let firstK = N;
for (let k = 0; k < N - 1; k++) {
  const tone = regimeTone(snapAt(SPY, k));
  for (const S of stocks) {
    const snap = snapAt(S, k);
    if (!snap || snap.relVol == null) continue;
    firstK = Math.min(firstK, k);
    // Baseline: the same trade, same stop and target rules, with no signal at all
    for (const bias of ['long', 'short']) {
      const p = (await rulePlanFor(snap, bias, [], 9)).plan;
      const o = simulate(S, k, p);
      if (o) { const key = `${S.sym}|${bias}`; if (!pool.has(key)) pool.set(key, []); pool.get(key).push({ k, r: o.r, ret: o.ret }); }
    }
    const cand = scanSnapshot(snap);
    if (!cand || cand.bias === 'neutral' || cand.score < 2) continue;
    const tech = await rulePlanFor(snap, cand.bias, cand.hits, cand.score);
    let conf = 0;
    if (tech.plan.bias !== 'none') {
      const ctx = { snap, plan: tech.plan, news: [], regime: { tone }, cand, brief: '', techText: '' };
      const [bull, bear] = await Promise.all([bullCase(ctx), bearCase(ctx)]);
      conf = ruleVerdict({ plan: tech.plan, tech, bull, bear, risk: { approved: true }, newsTone: 0 }).confidence;
      cand.half = bear.conviction > bull.conviction + 2;
    }
    const s = { k, S, score: cand.score, hits: cand.hits.map((h) => h.id), plan: tech.plan, conf, half: cand.half };
    reviewed[k].push(s);
  }
  reviewed[k].sort((a, b) => b.score - a.score);
  signals[k] = reviewed[k].filter((s) => s.conf >= config.minConfidence);
}

// ---- Pass 2a: signal quality, ignoring account limits. One open trade per stock at a time. ----
const poolMean = new Map([...pool].map(([key, v]) => [key, mean(v.map((x) => x.r))]));
const dirAt = new Map(); // average outcome of every stock entered at the same moment, same direction
for (const [key, v] of pool) for (const x of v) {
  const kk = `${x.k}|${key.split('|')[1]}`; const a = dirAt.get(kk) || [0, 0]; a[0] += x.r; a[1]++; dirAt.set(kk, a);
}
function signalTrades(pick) {
  const busy = new Map();
  const out = [];
  for (let k = firstK; k < N - 1; k++) for (const s of reviewed[k]) {
    if (!pick(s) || (busy.get(s.S.sym) ?? -1) >= k) continue;
    const o = simulate(s.S, k, s.plan);
    if (!o) continue;
    busy.set(s.S.sym, o.exitK);
    const m = dirAt.get(`${k}|${s.plan.bias}`);
    out.push({ ...o, sym: s.S.sym, bias: s.plan.bias, hits: s.hits, date: D[k + 1], conf: s.conf,
      exStock: o.r - poolMean.get(`${s.S.sym}|${s.plan.bias}`), exMoment: o.r - m[0] / m[1] });
  }
  return out;
}
/** 95% range from resampling whole weeks, since trades in the same week move together. */
function ci(trades, f) {
  const w = new Map();
  for (const t of trades) { const key = Math.floor(T[t.k0] / (7 * 864e5)); if (!w.has(key)) w.set(key, []); w.get(key).push(f(t)); }
  const g = [...w.values()].map((a) => [a.reduce((x, y) => x + y, 0), a.length]);
  if (g.length < 8) return null;
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const ms = Array.from({ length: 1000 }, () => { let s = 0, n = 0; for (let i = 0; i < g.length; i++) { const x = g[Math.floor(rnd() * g.length)]; s += x[0]; n += x[1]; } return s / n; }).sort((a, b) => a - b);
  return [ms[25], ms[974]];
}
const f3 = (x) => (x == null ? 'n/a' : (x >= 0 ? '+' : '') + x.toFixed(3));
const row = (label, t) => {
  const c1 = ci(t, (x) => x.exStock); const c2 = ci(t, (x) => x.exMoment);
  console.log(`${label.padEnd(26)} n=${String(t.length).padStart(5)} win=${(100 * mean(t.map((x) => +(x.r > 0)))).toFixed(0)}% avgR=${f3(mean(t.map((x) => x.r)))} | vs random time, same stock ${f3(mean(t.map((x) => x.exStock)))} [${c1 ? c1.map(f3) : 'few'}] | vs other stocks, same time ${f3(mean(t.map((x) => x.exMoment)))} [${c2 ? c2.map(f3) : 'few'}]`);
};

console.log(`\n=== ${uni} ${tf} | ${D[firstK]} to ${D[N - 1]} | ${stocks.length} stocks | ${bps} bps slippage a side | ${dropped} bad bars dropped`);
const all = signalTrades((s) => s.conf >= config.minConfidence);
const cut = D[firstK + Math.floor((N - firstK) * 0.6)];
row('APPROVED (>=65%)', all);
row('  longs', all.filter((t) => t.bias === 'long'));
row('  shorts', all.filter((t) => t.bias === 'short'));
row(`  first 60% (to ${cut})`, all.filter((t) => t.date < cut));
row('  last 40%', all.filter((t) => t.date >= cut));
row('REJECTED by the chair', signalTrades((s) => s.conf < config.minConfidence && s.plan.bias !== 'none'));
for (const [a, b] of [[65, 70], [70, 75], [75, 80], [80, 101]]) row(`  confidence ${a}-${Math.min(b, 100)}`, signalTrades((s) => s.conf >= a && s.conf < b));
console.log('By scan (approved trades that included it):');
for (const id of [...new Set(all.flatMap((t) => t.hits))].sort()) {
  row(`  ${id}`, all.filter((t) => t.hits.includes(id)));
  row(`    last 40%`, all.filter((t) => t.hits.includes(id) && t.date >= cut));
}
const pm = (b) => mean([...pool].filter(([key]) => key.endsWith(b)).flatMap(([, v]) => v.map((x) => x.r)));
console.log(`Random entries, everything: long ${f3(pm('long'))}R, short ${f3(pm('short'))}R`);

// ---- Pass 2b: the whole account, with the app's limits ----
function portfolio(sig, slip = SLIP) {
  let cash = config.startingCash;
  let open = [];
  let queued = [];
  const curve = [];
  const trades = [];
  const cool = new Map();
  let dayEq = cash;
  const px = (S, k) => { for (let j = k; j >= 0; j--) if (S.bars[j]) return S.bars[j].c; return 0; };
  const equity = (k) => cash + open.reduce((s, p) => s + p.o.dir * p.qty * px(p.S, k), 0);
  let expo = 0;
  for (let k = firstK; k < N; k++) {
    if (k === dayStart[k]) dayEq = k > firstK ? equity(k - 1) : cash;
    for (const q of queued) {
      const o = simulate(q.S, k - 1, q.plan, slip) || openEnded(q.S, k - 1, q.plan, slip);
      if (!o) continue;
      cash -= o.dir * q.qty * o.entry;
      open.push({ ...q, o });
    }
    queued = [];
    open = open.filter((p) => {
      if (p.o.exitK !== k) return true;
      cash += p.o.dir * p.qty * p.o.exit;
      trades.push({ pnl: p.o.dir * p.qty * (p.o.exit - p.o.entry), r: p.o.r, hold: (T[k] - T[p.o.k0 + 1]) / 864e5, why: p.o.why });
      return false;
    });
    const eq = equity(k);
    if (lastOfDay[k]) curve.push({ d: D[k], eq });
    expo += open.reduce((s, p) => s + p.qty * px(p.S, k), 0) / eq;
    if (k >= N - 1 || eq < dayEq * (1 - L.maxDailyLossPct / 100)) continue;
    let bp = Math.max(0, eq - open.reduce((s, p) => s + p.qty * px(p.S, k), 0));
    for (const s of sig(k)) {
      if (open.length + queued.length >= L.maxOpenPositions || bp < eq * 0.02) break;
      if (open.some((p) => p.S === s.S) || queued.some((p) => p.S === s.S)) continue;
      if (T[k] - (cool.get(s.S) ?? 0) < config.symbolCooldownMin * 60e3) continue;
      cool.set(s.S, T[k]);
      if (s.conf < config.minConfidence) continue;
      let { qty } = sizeTrade({ equity: eq, buyingPower: bp, entry: s.plan.entry, stop: s.plan.stop, limits: L });
      if (s.half) qty = Math.floor(qty / 2);
      if (qty < 1 || qty * s.plan.entry < eq * 0.02) continue;
      queued.push({ S: s.S, plan: s.plan, qty });
      bp -= qty * s.plan.entry;
    }
  }
  return { ...perf(curve), trades: trades.length, win: mean(trades.map((t) => +(t.pnl > 0))), avgR: mean(trades.map((t) => t.r)),
    hold: mean(trades.map((t) => t.hold)), expo: expo / (N - firstK), curve,
    why: trades.reduce((a, t) => ((a[t.why] = (a[t.why] || 0) + 1), a), {}) };
}
/** Trades still running at the end of the data stay open and are marked to market. */
function openEnded(S, k0, plan, slip) {
  const dir = plan.bias === 'short' ? -1 : 1;
  const b = S.bars[k0 + 1];
  if (!b || T[N - 1] - T[k0 + 1] > (MAX_HOLD_DAYS + 5) * 864e5) return null;
  if (lastOfDay[k0] && ((b.o - plan.stop) * dir <= 0 || Math.abs(b.o - plan.entry) > 1.5 * Math.abs(plan.entry - plan.stop))) return null;
  return { k0, exitK: Infinity, entry: b.o * (1 + dir * slip), dir };
}
function perf(curve) {
  const v = curve.map((c) => c.eq);
  const rets = v.slice(1).map((x, i) => x / v[i] - 1);
  let peak = v[0]; let dd = 0;
  for (const x of v) { peak = Math.max(peak, x); dd = Math.min(dd, x / peak - 1); }
  const yrs = v.length / 252;
  const m = mean(rets);
  const sd = Math.sqrt(mean(rets.map((r) => (r - m) ** 2)));
  const byYear = {};
  let prev = v[0];
  curve.forEach((c, i) => { const y = c.d.slice(0, 4); if (!curve[i + 1] || curve[i + 1].d.slice(0, 4) !== y) { byYear[y] = `${(100 * (c.eq / prev - 1)).toFixed(1)}%`; prev = c.eq; } });
  return { total: v.at(-1) / v[0] - 1, cagr: (v.at(-1) / v[0]) ** (1 / yrs) - 1, dd, sharpe: (m / sd) * Math.sqrt(252), byYear };
}
const hold = (list) => perf(D.map((d, k) => k).filter((k) => k >= firstK && lastOfDay[k]).map((k) => {
  const xs = list.map((S) => { const a = S.bars.slice(firstK).find(Boolean); let b = null; for (let j = k; j >= firstK && !b; j--) b = S.bars[j]; return b ? b.c / a.c : 1; });
  return { d: D[k], eq: mean(xs) };
}));
const pc = (x) => `${(100 * x).toFixed(1)}%`;
const line = (l, p) => console.log(`${l.padEnd(30)} total ${pc(p.total).padStart(8)}  per yr ${pc(p.cagr).padStart(7)}  worst drop ${pc(p.dd).padStart(7)}  sharpe ${p.sharpe.toFixed(2)}` + (p.trades ? `  trades ${p.trades} win ${pc(p.win)} avgR ${f3(p.avgR)} hold ${p.hold.toFixed(1)}d invested ${pc(p.expo)}` : ''));

console.log('\nWhole account:');
const app = portfolio((k) => reviewed[k]);
line('The app', app);
console.log('   exits', app.why, 'by year', app.byYear);
line('The app, zero costs', portfolio((k) => reviewed[k], 0));
line('The app, longs only', portfolio((k) => reviewed[k].filter((s) => s.plan.bias !== 'short')));
if (process.env.CHECK) {
  // Positive control: a signal that peeks at the future must win big, or this test is broken
  const peek = (k) => reviewed[k].filter((s) => (simulate(s.S, k, s.plan)?.r ?? 0) > 0);
  line('CHECK: cheating signal', portfolio(peek));
  const { refreshSymbol } = await import('../server/market/index.js');
  for (const S of [SPY, ...stocks.slice(0, 5)]) {
    const live = await refreshSymbol(S.sym); const k = N - 1; const mine = snapAt(S, k);
    console.log('CHECK', S.sym, D[k], ['price', 'changePct', 'gapPct', 'relVol', 'vwap', 'sma50', 'sma200', 'rsi14', 'atr14', 'macdHist', 'high52'].map((f) => `${f} ${mine?.[f]}/${live[f]}`).join('  '));
  }
}
line('Hold SPY', hold([SPY]));
console.log('   by year', hold([SPY]).byYear);
line('Hold every stock equally', hold(stocks));

// Same account, moments and directions, but the stock is drawn at random
const RUNS = Number(process.env.RUNS || 100);
const rand = [];
for (let run = 0; run < RUNS; run++) {
  let seed = run * 7919 + 13; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const memo = new Map();
  const p = [];
  for (let k = firstK; k < N - 1; k++) {
    if (!signals[k].length) continue;
    p[k] = [];
    for (const s of signals[k]) {
      const S = stocks[Math.floor(rnd() * stocks.length)];
      const key = `${S.sym}|${k}`;
      let snap = memo.get(key);
      if (!snap) { snap = snapAt(S, k); memo.set(key, snap); }
      if (snap) p[k].push({ k, S, conf: 100, plan: (await rulePlanFor(snap, s.plan.bias, [], 9)).plan });
    }
  }
  rand.push(portfolio((k) => p[k] || []));
}
rand.sort((a, b) => a.cagr - b.cagr);
if (RUNS) {
  console.log(`Random stock picks (${RUNS} runs): per yr median ${pc(rand[RUNS >> 1].cagr)}, middle 90% ${pc(rand[Math.floor(RUNS * 0.05)].cagr)} to ${pc(rand[Math.floor(RUNS * 0.95)].cagr)}. The app beats ${Math.round((100 * rand.filter((r) => r.cagr < app.cagr).length) / RUNS)}% of them.`);
}
fs.writeFileSync(`${DIR}result-${uni}-${tf}-${bps}.json`, JSON.stringify({ app: app.curve, spy: hold([SPY]), trades: all.map(({ sym, bias, date, r, hits, conf }) => ({ sym, bias, date, r, hits, conf })) }));
