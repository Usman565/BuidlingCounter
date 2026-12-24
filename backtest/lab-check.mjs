// Does the live test's code reproduce the published backtest? Replays past prices through server/lab/rule.js.
// Run backtest/hunt.mjs first (it caches the prices). Usage: node backtest/lab-check.mjs [2016-01-01|2024-02-01]
import fs from 'node:fs';
import { RULE, alignBars, replay, curveStats, labSymbols } from '../server/lab/rule.js';

const DIR = new URL('../data/backtest/', import.meta.url).pathname;
const bars = {}; const symbols = labSymbols();
for (const s of symbols) {
  if (!fs.existsSync(`${DIR}${s}-full.json`)) continue;
  const m = new Map(); let p = null;
  for (const [d, o, , , c, adj, v] of JSON.parse(fs.readFileSync(`${DIR}${s}-full.json`))) {
    const f = adj / c; const div = p && f > p.f * 1.000001 ? p.c * (1 - p.f / f) : 0; // dividend implied by the adjusted close
    m.set(d, { o, c, v, div, split: 1 }); p = { f, c };
  }
  bars[s] = m;
}
for (const from of process.argv[2] ? [process.argv[2]] : ['2016-01-01', '2024-02-01']) {
  const all = [...bars.SPY.keys()]; const i0 = all.findIndex((d) => d >= from);
  const dates = all.slice(i0 - 40); const start = 39;
  const X = alignBars(dates, (s, d) => bars[s]?.get(d), symbols.filter((s) => bars[s]));
  const t0 = Date.now(); const r = replay({ X, dates, start, nextSession: () => '9999-99' }); const ms = Date.now() - t0;
  const y = (dates.length - 1 - start) / 252; const pc = (x) => `${(100 * x).toFixed(1)}%`;
  const line = (n, c) => { const s = curveStats(c); console.log(`${n.padEnd(20)} ${pc((1 + s.ret) ** (1 / y) - 1)}/yr  worst drop ${pc(s.drop)}`); };
  console.log(`\nFrom ${from}: ${r.trades.length} finished trades (${(r.trades.length / y).toFixed(0)} a year), replay took ${ms} ms`);
  line('Ride big up days', r.main.curve); line('SPY', r.spy.curve); line('QQQ', r.qqq.curve);
  const ends = r.random.map((c) => c.at(-1)).sort((a, b) => a - b);
  console.log(`Random pickers: median ${pc((ends[100] / RULE.startingCash) ** (1 / y) - 1)}/yr; the rule beat ${ends.filter((e) => e < r.main.curve.at(-1)).length} of ${ends.length}`);
  const avg = (f) => { const l = r.log.filter((g) => g.finished && f(g)); return `${l.length} jumps, ${pc(l.reduce((a, g) => a + g.ret - g.spy, 0) / l.length)} vs SPY`; };
  console.log(`Taken: ${avg((g) => g.result === 'taken')} | Skipped, low volume: ${avg((g) => g.result === 'volume')} | Skipped, slots full: ${avg((g) => g.result === 'full')}`);
}
