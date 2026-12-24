// Fetches the headlines behind this year's big gap-ups (Finnhub free plan, last 12 months). Cached; safe to rerun.
import fs from 'node:fs';
import { events, DIR, DAYS } from './explode.mjs';
const file = `${DIR}../wide-news.json`;
const got = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : {};
const E = events.filter((e) => e.kind === 'gap' && e.gap >= 0.1 && e.d >= '2026-01-05' && e.dv >= 3e6);
console.log(`${E.length} gap-ups to look up, ${E.filter((e) => got[`${e.s}|${e.d}`]).length} already cached`);
if (process.argv[2] === 'count') process.exit(0);
let bad = 0;
for (const e of E) {
  const key = `${e.s}|${e.d}`; if (got[key]) continue;
  const t0 = Date.now();
  try {
    const r = await fetch(`https://finnhub.io/api/v1/company-news?symbol=${e.s}&from=${DAYS[e.i - 1]}&to=${e.d}`, { headers: { 'x-finnhub-token': process.env.FINNHUB_API_KEY }, signal: AbortSignal.timeout(15e3) });
    if (r.status === 429) { await new Promise((z) => setTimeout(z, 20e3)); bad++; continue; }
    got[key] = (await r.json()).map((n) => [n.datetime, n.source, n.headline, (n.summary || '').slice(0, 300)]);
  } catch { bad++; }
  if (Object.keys(got).length % 50 === 0) fs.writeFileSync(file, JSON.stringify(got));
  await new Promise((z) => setTimeout(z, Math.max(0, 1120 - (Date.now() - t0))));
}
fs.writeFileSync(file, JSON.stringify(got));
console.log(`done: ${Object.keys(got).length} cached, ${bad} failed`);
