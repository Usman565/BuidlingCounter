// Downloads price history from Yahoo into data/backtest (cached). Run: node backtest/download.mjs
import fs from 'node:fs';
import { WATCHLIST, SP100_2024 } from './universe.mjs';

const DIR = new URL('../data/backtest/', import.meta.url).pathname;
fs.mkdirSync(DIR, { recursive: true });
const syms = [...new Set(['SPY', 'QQQ', ...WATCHLIST, ...SP100_2024])];
const jobs = syms.flatMap((s) => [[s, '730d', '1h'], [s, '10y', '1d']]);
const failed = [];

async function get(sym, range, interval) {
  const file = `${DIR}${sym}-${interval}.json`;
  if (fs.existsSync(file)) return;
  for (let a = 0; a < 3; a++) {
    try {
      const r = await fetch(
        `https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=${range}&interval=${interval}&includePrePost=false`,
        { headers: { 'user-agent': 'Mozilla/5.0 (compatible; council-terminal/0.1)' }, signal: AbortSignal.timeout(20e3) },
      );
      const q = (await r.json())?.chart?.result?.[0];
      if (!q?.timestamp) throw new Error(`HTTP ${r.status}`);
      const v = q.indicators.quote[0];
      const bars = q.timestamp
        .map((t, i) => [t * 1000, v.open[i], v.high[i], v.low[i], v.close[i], v.volume[i] || 0])
        .filter((b) => b.slice(1, 5).every((x) => x > 0));
      fs.writeFileSync(file, JSON.stringify(bars));
      return;
    } catch (e) {
      if (a === 2) failed.push(`${sym} ${interval}: ${e.message}`);
      else await new Promise((r) => setTimeout(r, 1500));
    }
  }
}
let i = 0;
await Promise.all(Array.from({ length: 4 }, async () => { while (i < jobs.length) await get(...jobs[i++]); }));
console.log(`${syms.length} symbols; failed: ${failed.join('; ') || 'none'}`);
