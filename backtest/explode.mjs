// What happens after stocks explode? Whole market, 2 years. Usage: node backtest/explode.mjs
// Prices are de-adjusted for later splits before the price filter, or future reverse splits would leak in.
import fs from 'node:fs';

export const DIR = new URL('../data/backtest/wide/', import.meta.url).pathname;
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
const read = (s) => JSON.parse(fs.readFileSync(`${DIR}${s}.json`));
const iwm = read('IWM').b; export const DAYS = iwm.map((b) => day.format(b[0] * 1000)); const N = DAYS.length; const ix = new Map(DAYS.map((d, i) => [d, i]));
const mk = { o: iwm.map((b) => b[1]), c: iwm.map((b) => b[4]) };
const HOLDS = [0, 1, 3, 5, 10, 20]; // 0 = same day's close
export const events = []; export const base = {}; // base: every stock-day's result, for random-entry comparison
export function prices(s) {
  const j = read(s); const x = { s, name: j.n, o: [], h: [], l: [], c: [], v: [], raw: [] };
  for (const b of j.b) { const i = ix.get(day.format(b[0] * 1000)); if (i == null) continue; x.o[i] = b[1]; x.h[i] = b[2]; x.l[i] = b[3]; x.c[i] = b[4]; x.v[i] = b[5]; x.raw[i] = b[4] * j.split.reduce((f, [t, r]) => (t > b[0] ? f * r : f), 1); }
  return x;
}
/** Cost per side: thin stocks have wider spreads. */
export const cost = (dv) => (dv > 50e6 ? 0.0005 : dv > 10e6 ? 0.0015 : dv > 3e6 ? 0.003 : 0.006);
const universe = fs.readdirSync(DIR).filter((f) => !f.startsWith('_')).map((f) => f.slice(0, -5)).filter((s) => !['SPY', 'IWM'].includes(s));
const store = new Map();
for (const s of universe) {
  const x = prices(s); store.set(s, x); base[s] = {};
  const sums = HOLDS.map(() => [0, 0]);
  for (let i = 25; i < N - 1; i++) {
    if (x.c[i] == null || x.c[i - 1] == null || x.c[i - 20] == null) continue;
    let dv = 0, av = 0, n = 0; for (let k = i - 20; k < i; k++) if (x.c[k]) { dv += x.c[k] * x.v[k]; av += x.v[k]; n++; } dv /= n; av /= n;
    if (x.raw[i - 1] < 3 || dv < 1e6) continue;
    const mv = x.c[i] / x.c[i - 1] - 1; const gap = x.o[i] / x.c[i - 1] - 1;
    if (Math.abs(mv) > 5 || Math.abs(gap) > 5) continue; // bad data
    // out(entryDay): result of buying that day's open
    const out = (e) => HOLDS.map((h) => { const k = e + h; if (k >= N || x.o[e] == null || x.c[k] == null) return null; const g = x.c[k] / x.o[e] * (1 - 2 * cost(dv)) - 1; return [g, g - (mk.c[k] / mk.o[e] - 1)]; });
    const today = out(i); today.forEach((r, j) => { if (r) { sums[j][0] += r[1]; sums[j][1]++; } });
    let hi = 0; for (let k = i - 20; k < i; k++) hi = Math.max(hi, x.h[k] || 0);
    const f = { s, i, d: DAYS[i], mv, gap, rv: x.v[i] / av, dv, px: x.raw[i], pos: (x.c[i] - x.l[i]) / (x.h[i] - x.l[i] || 1), run20: x.c[i - 1] / x.c[i - 20] - 1, newHigh: x.c[i] > hi };
    if (Math.abs(gap) >= 0.05) events.push({ ...f, kind: 'gap', r: today });
    if (Math.abs(mv) >= 0.1 && f.rv >= 2) events.push({ ...f, kind: 'day', r: i + 1 < N ? out(i + 1) : [] });
  }
  base[s] = sums.map(([a, n]) => (n ? a / n : 0));
}
const mean = (a) => a.reduce((p, q) => p + q, 0) / (a.length || 1);
const med = (a) => [...a].sort((p, q) => p - q)[a.length >> 1];
const pc = (x) => `${x >= 0 ? '+' : ''}${(100 * x).toFixed(1)}%`;
export function ci(ev, j) { const g = {}; for (const e of ev) { const y = e.r[j][1] - base[e.s][j]; (g[Math.floor(e.i / 5)] ??= [0, 0])[0] += y; g[Math.floor(e.i / 5)][1]++; } const w = Object.values(g); if (w.length < 8) return 'few'; let sd = 5; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647; const m = Array.from({ length: 1000 }, () => { let a = 0, n = 0; for (let k = 0; k < w.length; k++) { const z = w[Math.floor(rnd() * w.length)]; a += z[0]; n += z[1]; } return a / n; }).sort((p, q) => p - q); return `${pc(m[25])} to ${pc(m[974])}`; }
export function report(label, ev) {
  if (ev.length < 20) return console.log(`${label.padEnd(44)} n=${ev.length} (too few)`);
  console.log(`${label.padEnd(44)} n=${String(ev.length).padStart(5)} ` + [0, 1, 3, 4, 5].map((j) => { const e = ev.filter((z) => z.r[j]); return `| ${HOLDS[j]}d ${pc(mean(e.map((z) => z.r[j][0]))).padStart(6)} med ${pc(med(e.map((z) => z.r[j][0]))).padStart(6)}`; }).join(' '));
  for (const j of [0, 3, 5]) { const e = ev.filter((z) => z.r[j]); console.log(`${''.padEnd(10)}${HOLDS[j]}d: win ${(100 * mean(e.map((z) => +(z.r[j][0] > 0)))).toFixed(0)}%, +25% or more ${(100 * mean(e.map((z) => +(z.r[j][0] > 0.25)))).toFixed(1)}%, -25% or worse ${(100 * mean(e.map((z) => +(z.r[j][0] < -0.25)))).toFixed(1)}%, vs same stocks at random times ${pc(mean(e.map((z) => z.r[j][1] - base[z.s][j])))} [${ci(e, j)}]`); }
}
if (process.argv[1].endsWith('explode.mjs')) {
  const M = DAYS[25 + Math.floor((N - 25) * 0.5)];
  console.log(`${universe.length} stocks, ${DAYS[25]} to ${DAYS[N - 1]}. Search half ends ${M}. Bought at the open; costs included.\nEvents: ${events.length} (${events.filter((e) => e.d >= '2026-01-01').length} in 2026)\n=== SEARCH HALF ONLY ===`);
  const E = events.filter((e) => e.d < M); const G = E.filter((e) => e.kind === 'gap'); const Y = E.filter((e) => e.kind === 'day');
  console.log('--- A: stock GAPS at the open, buy that open');
  for (const [a, b] of [[0.05, 0.1], [0.1, 0.2], [0.2, 0.4], [0.4, 9]]) report(`gap up ${a * 100}-${b * 100}%`, G.filter((e) => e.gap >= a && e.gap < b));
  report('gap down 10%+', G.filter((e) => e.gap <= -0.1));
  report('gap up 10%+, big liquid (>$20M/day)', G.filter((e) => e.gap >= 0.1 && e.dv > 20e6));
  report('gap up 10%+, small ($1-5M/day)', G.filter((e) => e.gap >= 0.1 && e.dv < 5e6));
  console.log('--- B: stock closes up big on volume, buy NEXT open');
  for (const [a, b] of [[0.1, 0.15], [0.15, 0.25], [0.25, 0.5], [0.5, 9]]) report(`up ${a * 100}-${b * 100}%`, Y.filter((e) => e.mv >= a && e.mv < b));
  report('up 10%+, 5x volume, closed near high', Y.filter((e) => e.mv >= 0.1 && e.rv >= 5 && e.pos > 0.8));
  report('up 10%+, 5x volume, closed weak', Y.filter((e) => e.mv >= 0.1 && e.rv >= 5 && e.pos < 0.4));
  report('up 10%+, liquid (>$20M/day)', Y.filter((e) => e.mv >= 0.1 && e.dv > 20e6));
  report('up 10%+, liquid, 5x volume, near high', Y.filter((e) => e.mv >= 0.1 && e.dv > 20e6 && e.rv >= 5 && e.pos > 0.8));
  report('up 10%+, small ($1-5M/day)', Y.filter((e) => e.mv >= 0.1 && e.dv < 5e6));
  report('up 10%+, 20-day high from a quiet base', Y.filter((e) => e.mv >= 0.1 && e.newHigh && Math.abs(e.run20) < 0.1));
  report('up 10%+, already ran 30%+', Y.filter((e) => e.mv >= 0.1 && e.run20 > 0.3));
  report('down 10-20%', Y.filter((e) => e.mv <= -0.1 && e.mv > -0.2));
  report('down 20%+', Y.filter((e) => e.mv <= -0.2));
}
