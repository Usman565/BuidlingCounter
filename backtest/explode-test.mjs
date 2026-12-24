// Does the news tell us which exploding stocks keep going? Categories and rules were written before seeing results.
// Search: Jan-Jun 2026. Exam: Jul-Dec 2026. Only headlines published before that day's 9:30 open are used.
import fs from 'node:fs';
import { events, base, DIR, DAYS, prices, cost } from './explode.mjs';

const news = JSON.parse(fs.readFileSync(`${DIR}../wide-news.json`));
const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const etDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
const mins = (t) => { const p = Object.fromEntries(parts.formatToParts(t * 1000).map((x) => [x.type, x.value])); return +p.hour * 60 + +p.minute; };
// First match wins, so the clearest and most important kinds come first
const KINDS = [
  ['buyout', /\b(to be acquired|to acquire .* for \$|acquired by|buyout|take.?private|going private|merger agreement|definitive agreement|takeover|tender offer|per share in cash)\b/i],
  ['share sale', /\b(public offering|registered direct|private placement|at-the-market|share offering|stock offering|prices .*offering|convertible (senior )?notes)\b/i],
  ['drug or FDA', /\b(FDA|phase (1|2|3|i|ii|iii)|clinical|trial|topline|breakthrough (therapy|designation)|orphan drug|approval)\b/i],
  ['earnings, raised outlook', /\b(rais(es|ed)|lifts?|boosts?|hikes?|increases?|above|strong)\b.*\b(guidance|outlook|forecast|FY\d*|full.year)\b|\b(guidance|outlook|forecast)\b.*\b(rais|above|lift|boost|strong)/i],
  ['earnings', /\b(earnings|EPS|Q[1-4]|quarter(ly)?|results|revenue|sales beat|beats?)\b/i],
  ['deal or contract', /\b(contract|partnership|partners? with|collaborat|agreement|awarded|order|selected|launch|deal|invest(s|ment))\b/i],
  ['analyst', /\b(upgrade|price target|initiat|overweight|outperform|buy rating)\b/i],
];
const LIST = /\b(stocks? (moving|to watch|making|that)|movers|gainers|losers|premarket|pre-market|trading higher|shares are|why .* (stock|shares)|big stocks|futures)\b/i;
function classify(e) {
  const n = (news[`${e.s}|${e.d}`] || []).filter(([t]) => { const d = etDay.format(t * 1000); const m = mins(t); return (d === e.d && m < 570) || (d < e.d && (d > DAYS[e.i - 1] || m >= 960)); });
  if (!n.length) return { kind: 'no news found', n: 0 };
  const own = n.filter((x) => !LIST.test(x[2]));
  for (const [k, re] of KINDS) if (own.some((x) => re.test(x[2]))) return { kind: k, n: n.length };
  return { kind: own.length ? 'other news' : 'only "stocks moving" lists', n: n.length };
}
const cache = new Map(); const P = (s) => cache.get(s) || (cache.set(s, prices(s)), cache.get(s));
/** Buy the open. Sell if it falls 10%, otherwise after 20 days. */
function managed(e, stop = 0.1, hold = 20) {
  if (e.i + hold >= DAYS.length) return null; // unfinished: counting only the ones already stopped out would be unfair
  const x = P(e.s); const en = x.o[e.i]; const sl = en * (1 - stop);
  for (let k = e.i; k < x.c.length && k <= e.i + hold; k++) {
    if (x.c[k] == null) continue;
    if (k > e.i && x.o[k] <= sl) return x.o[k] / en - 1 - 2 * cost(e.dv);
    if (x.l[k] <= sl) return -stop - 2 * cost(e.dv);
    if (k === e.i + hold) return x.c[k] / en - 1 - 2 * cost(e.dv);
  }
  return null;
}
const E = events.filter((e) => e.kind === 'gap' && news[`${e.s}|${e.d}`]).map((e) => ({ ...e, ...classify(e), m: managed(e) }));
const mean = (a) => a.reduce((p, q) => p + q, 0) / (a.length || 1); const med = (a) => [...a].sort((p, q) => p - q)[a.length >> 1];
const pc = (x) => `${x >= 0 ? '+' : ''}${(100 * x).toFixed(1)}%`.padStart(7);
// r index: 0 same day, 1 1d, 2 3d, 3 5d, 4 10d, 5 20d. r[j] = [return, return minus IWM]
function ci(ev, f) { const g = {}; for (const e of ev) { (g[Math.floor(e.i / 5)] ??= []).push(f(e)); } const w = Object.values(g).map((a) => [a.reduce((p, q) => p + q, 0), a.length]); if (w.length < 6) return null; let sd = 5; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647; const m = Array.from({ length: 2000 }, () => { let a = 0, n = 0; for (let k = 0; k < w.length; k++) { const z = w[Math.floor(rnd() * w.length)]; a += z[0]; n += z[1]; } return a / n; }).sort((p, q) => p - q); return [m[50], m[1949]]; }
export const line = (label, ev) => {
  if (ev.length < 15) return console.log(`  ${label.padEnd(34)} n=${ev.length} (too few)`);
  const c = [0, 3, 5].map((j) => { const z = ev.filter((e) => e.r[j]); const ex = (e) => e.r[j][1] - base[e.s][j]; const q = ci(z, ex); return `${['day', '', '', '5d', '', '20d'][j]} ${pc(mean(z.map((e) => e.r[j][0])))} med ${pc(med(z.map((e) => e.r[j][0])))} edge ${pc(mean(z.map(ex)))} [${q ? q.map(pc).join(',') : 'few'}]`; });
  const m = ev.filter((e) => e.m != null).map((e) => e.m);
  console.log(`  ${label.padEnd(34)} n=${String(ev.length).padStart(4)} | ${c.join(' | ')} | 10% stop, 20d ${pc(mean(m))} win ${(100 * mean(m.map((v) => +(v > 0)))).toFixed(0)}% big wins(25%+) ${(100 * mean(m.map((v) => +(v > 0.25)))).toFixed(0)}%`);
};
const kinds = [...KINDS.map((k) => k[0]), 'other news', 'only "stocks moving" lists', 'no news found'];
const show = (name, S) => {
  console.log(`\n${name}: ${S.length} gap-ups of 10%+`); line('ALL', S);
  for (const k of kinds) line(k, S.filter((e) => e.kind === k));
  console.log('  -- news plus size of gap / trading volume');
  const real = S.filter((e) => ['earnings, raised outlook', 'earnings', 'deal or contract', 'drug or FDA'].includes(e.kind));
  line('real news, gap 10-20%', real.filter((e) => e.gap < 0.2)); line('real news, gap 20-40%', real.filter((e) => e.gap >= 0.2 && e.gap < 0.4)); line('real news, gap 40%+', real.filter((e) => e.gap >= 0.4));
  line('real news, liquid (>$20M/day)', real.filter((e) => e.dv > 20e6)); line('real news, hadn\'t run already', real.filter((e) => Math.abs(e.run20) < 0.15)); line('real news, beaten down (-20% in 20d)', real.filter((e) => e.run20 < -0.2));
};
show('SEARCH Jan-Jun 2026', E.filter((e) => e.d < '2026-07-01'));
if (process.argv[2] === 'exam') show('EXAM Jul-Dec 2026', E.filter((e) => e.d >= '2026-07-01'));

if (process.argv[2] === 'exam') {
  // The two rules fixed after the search half and before opening the exam
  const REAL = ['earnings, raised outlook', 'earnings', 'deal or contract', 'drug or FDA'];
  const RULES = { 'A: raised outlook, gap 10%+': (e) => e.kind === 'earnings, raised outlook', 'B: real news, gap 20%+': (e) => REAL.includes(e.kind) && e.gap >= 0.2 };
  const iwm = P('IWM');
  /** Same stop and hold, but bought on random other days in the same stock (survivor bias and volatility cancel out). */
  const twin = (e) => { const x = P(e.s); const v = []; for (let k = 30; k < DAYS.length - 21; k += 7) if (Math.abs(k - e.i) > 20 && x.o[k] && x.c[k + 20]) { const m = managed({ ...e, i: k }); if (m != null) v.push(m); } return v.length ? mean(v) : null; };
  console.log('\n=== VERDICT (10% stop, 20 days, after costs) ===');
  for (const [name, f] of Object.entries(RULES)) for (const [half, g] of [['search', (e) => e.d < '2026-07-01'], ['EXAM', (e) => e.d >= '2026-07-01']]) {
    const ev = E.filter((e) => f(e) && g(e) && e.m != null); const m = ev.map((e) => e.m).sort((a, b) => b - a);
    const c = ci(ev, (e) => e.m); const tw = ev.map((e) => [e, twin(e)]).filter((z) => z[1] != null); const te = new Map(tw); const ct = ci(tw.map((z) => z[0]), (e) => e.m - te.get(e));
    console.log(`${name} ${half}: n=${ev.length} avg ${pc(mean(m))} [${c?.map(pc)}] median ${pc(med(m))} win ${(100 * mean(m.map((v) => +(v > 0)))).toFixed(0)}% | IWM over same 20 days ${pc(mean(ev.map((e) => iwm.c[e.i + 20] / iwm.o[e.i] - 1).filter(Number.isFinite)))} | vs same stocks on random days ${pc(mean(tw.map(([e, t]) => e.m - t)))} [${ct?.map(pc)}] | without best 3 trades ${pc(mean(m.slice(3)))} | best ${m.slice(0, 4).map(pc)}`);
    for (const st of [0.07, 0.15]) console.log(`     with a ${Math.round(st * 100)}% stop: ${pc(mean(ev.map((e) => managed(e, st)).filter((v) => v != null)))}`);
  }
}
