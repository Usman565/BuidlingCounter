// Prices for nearly every US stock still trading (2 years, daily), cached in data/backtest/wide.
// Needs FINNHUB_API_KEY: the upcoming earnings calendar is used as the list of companies.
import fs from 'node:fs';
const DIR = new URL('../data/backtest/wide/', import.meta.url).pathname;
fs.mkdirSync(DIR, { recursive: true });
const listFile = `${DIR}_symbols.json`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
if (!fs.existsSync(listFile)) {
  const out = new Set(); const day = (t) => new Date(t).toISOString().slice(0, 10);
  let full = 0;
  for (let k = 0; k < 110; k += 2) {
    const t = Date.now() + k * 864e5;
    const r = await fetch(`https://finnhub.io/api/v1/calendar/earnings?from=${day(t)}&to=${day(t + 864e5)}`, { headers: { 'x-finnhub-token': process.env.FINNHUB_API_KEY } });
    if (!r.ok) throw new Error(`calendar HTTP ${r.status}`);
    const e = (await r.json()).earningsCalendar || [];
    if (e.length >= 1500) full++;
    e.forEach((x) => /^[A-Z]{1,5}$/.test(x.symbol) && out.add(x.symbol));
    await wait(1100);
  }
  fs.writeFileSync(listFile, JSON.stringify([...out].sort()));
  console.log(`${out.size} symbols, ${full} truncated windows`);
}
const syms = ['SPY', 'IWM', ...JSON.parse(fs.readFileSync(listFile))];
let i = 0, ok = 0, bad = 0, limited = 0;
await Promise.all(Array.from({ length: 5 }, async () => {
  while (i < syms.length && limited < 20) {
    const s = syms[i++]; const f = `${DIR}${s}.json`;
    if (fs.existsSync(f)) { ok++; continue; }
    try {
      const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${s}?range=2y&interval=1d&events=split`, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; council-terminal/0.1)' }, signal: AbortSignal.timeout(15e3) });
      if (r.status === 429) { limited++; i--; await wait(15e3); continue; }
      const q = (await r.json()).chart?.result?.[0];
      if (!q?.timestamp || (q.meta.instrumentType !== 'EQUITY' && !['SPY', 'IWM'].includes(s)) || q.meta.currency !== 'USD') { bad++; continue; }
      const v = q.indicators.quote[0];
      fs.writeFileSync(f, JSON.stringify({ x: q.meta.exchangeName, n: q.meta.shortName, b: q.timestamp.map((t, k) => [t, v.open[k], v.high[k], v.low[k], v.close[k], v.volume[k]]).filter((b) => b.every((z) => z != null)), split: q.events?.splits ? Object.values(q.events.splits).map((z) => [z.date, z.numerator / z.denominator]) : [] }));
      ok++;
    } catch { bad++; }
  }
}));
console.log(`prices: ${ok} ok, ${bad} skipped, ${limited} rate-limit pauses`);
