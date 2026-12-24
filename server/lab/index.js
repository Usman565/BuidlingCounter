// The live paper test. Records each finished day's prices once, then replays the locked rule over them.
// Because results come only from recorded prices, a server that was asleep catches up without missing or changing a trade.
import { config } from '../config.js';
import { db, tx, getSetting, setSetting } from '../db.js';
import { emit, logEvent } from '../bus.js';
import { getSnapshot } from '../market/index.js';
import { fetchDaily } from '../market/yahoo.js';
import { nyParts, nextSession, lastFinishedSession, lastOpenedSession, openTime } from '../market/clock.js';
import { readerTick, readerBoard, readsVersion, allReads, aiCostByDay, weakJumps } from './reader.js';
import { RULE, rand, ruleHash, labSymbols, alignBars, replay, curveStats } from './rule.js';

db.exec(`
CREATE TABLE IF NOT EXISTS lab_bars (
  symbol TEXT NOT NULL, date TEXT NOT NULL,
  o REAL NOT NULL, c REAL NOT NULL, v REAL NOT NULL, div REAL NOT NULL, split REAL NOT NULL, -- prices as traded that day
  PRIMARY KEY (symbol, date)
) WITHOUT ROWID;
`);

const on = config.marketData !== 'sim';
const WARMUP = 45;
const state = { trying: false, nextTry: 0, fails: 0, error: null, missing: [], cache: null };

/** The current attempt. A changed rule starts a new numbered attempt, it never edits the old one. */
export function currentRun(now = Date.now()) {
  const runs = getSetting('labRuns', []);
  const hash = ruleHash();
  let run = runs.at(-1);
  if (run?.hash !== hash) {
    // Start at the last close whose next open is still ahead, so no trade can be made in hindsight
    run = { attempt: runs.length + 1, hash, start: lastOpenedSession(now), createdAt: now, rule: RULE };
    setSetting('labRuns', [...runs, run]);
    logEvent('system', `Live paper test, attempt ${run.attempt}, starts after the close on ${run.start}. The rule is locked (${hash}).`);
  }
  return run;
}

const lastRecorded = () => db.prepare("SELECT MAX(date) AS d FROM lab_bars WHERE symbol = 'SPY'").get().d;

/** Turn Yahoo's split-adjusted bars back into prices as traded, up to and including `upto`. */
export function asTraded({ bars, splits }, after, upto) {
  return bars.filter((b) => b.date > after && b.date <= upto).map((b) => {
    let f = 1; let own = 1;
    for (const s of splits) { if (s.date > b.date) f *= s.ratio; if (s.date === b.date) own *= s.ratio; }
    return { date: b.date, o: b.o * f, c: b.c * f, v: b.v / f, div: b.div * f, split: own };
  });
}

/** Record any finished sessions we don't have yet. Prices already recorded are never rewritten. */
export async function recordDays(now = Date.now(), fetcher = fetchDaily) {
  const upto = lastFinishedSession(now);
  const have = lastRecorded();
  if (have && have >= upto) return 0;
  const symbols = labSymbols();
  const range = !have ? '6mo' : (Date.parse(upto) - Date.parse(have)) / 864e5 < 60 ? '3mo' : '2y';
  const got = {}; let todo = symbols; const gone = [];
  for (let pass = 0; pass < 3 && todo.length; pass++) {
    if (pass) await new Promise((r) => setTimeout(r, 1500));
    const queue = [...todo]; const again = [];
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (queue.length) {
        const s = queue.shift();
        try { got[s] = await fetcher(s, range); } catch (e) { if (/HTTP 404|No data/i.test(e.message)) gone.push(s); else again.push(s); }
      }
    }));
    todo = again;
  }
  if (!got.SPY || !got.QQQ) throw new Error('no SPY or QQQ prices');
  // A few failures: wait and retry. After several tries, go on without them rather than stall the whole test.
  if (todo.length && state.fails < 5) throw new Error(`${todo.length} prices missing (${todo.slice(0, 3).join(', ')})`);
  if (gone.length > 15) throw new Error(`${gone.length} symbols not found`);
  const spy = got.SPY.bars.map((b) => b.date).filter((d) => d <= upto);
  if (spy.at(-1) !== upto) throw new Error(`prices for ${upto} are not out yet`);
  const after = have || spy.at(-WARMUP - 1) || '';
  const ins = db.prepare('INSERT OR IGNORE INTO lab_bars (symbol, date, o, c, v, div, split) VALUES (?, ?, ?, ?, ?, ?, ?)');
  tx(() => { for (const s in got) for (const b of asTraded(got[s], after, upto)) ins.run(s, b.date, b.o, b.c, b.v, b.div, b.split); });
  state.missing = [...gone, ...todo];
  return spy.filter((d) => d > after).length;
}

function finished() {
  const run = currentRun(); const last = lastRecorded();
  if (!last || last < run.start) return null;
  const key = `${run.hash}|${last}`;
  if (state.cache?.key === key) return state.cache;
  const from = db.prepare("SELECT date FROM lab_bars WHERE symbol = 'SPY' AND date <= ? ORDER BY date DESC LIMIT 1 OFFSET 30").get(run.start)?.date || '';
  const rows = db.prepare('SELECT * FROM lab_bars WHERE date >= ? ORDER BY date').all(from);
  const map = new Map(rows.map((r) => [`${r.symbol}|${r.date}`, r]));
  const dates = rows.filter((r) => r.symbol === 'SPY').map((r) => r.date);
  const symbols = labSymbols().filter((s) => rows.some((r) => r.symbol === s));
  const get = (s, d) => map.get(`${s}|${d}`);
  const start = dates.indexOf(run.start);
  if (start < 0) return null;
  const X = alignBars(dates, get, symbols);
  state.cache = { key, run, dates, start, symbols, get, X, out: replay({ X, dates, start, nextSession }) };
  return state.cache;
}

/** Symbols whose prices the app should keep fresh for the test. */
export function labWatch() {
  if (!on) return [];
  const f = finished();
  return f ? [...new Set(['SPY', 'QQQ', ...f.out.positions.map((p) => p.symbol), ...f.out.plannedNames])] : ['SPY', 'QQQ'];
}

/** Today's session so far, as a bar that is shown but never recorded. */
function liveBar(symbol, today, lastClose) {
  const s = getSnapshot(symbol);
  if (!s?.asOf || nyParts(s.asOf).date !== today || !s.open || !s.price) return null;
  const jump = s.prevClose ? lastClose / s.prevClose : 1; // a split today shows up in the restated previous close
  return { o: s.open, c: s.price, v: 0, div: 0, split: jump > 1.3 || jump < 0.77 ? jump : 1 };
}

const r4 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 1e4) / 1e4);
const mean = (a) => (a.length ? a.reduce((p, q) => p + q, 0) / a.length : null);

/** The rule with the news filter: same trades, minus jumps the AI called weak, minus what the AI cost. Simulated only. */
function reader(f, now) {
  const key = `${f.key}|${readsVersion()}`;
  if (state.board?.key !== key) {
    const weak = weakJumps();
    const cost = aiCostByDay(); const days = Object.keys(cost);
    const fee = (i) => days.reduce((t, d) => t + (d > (i === f.start + 1 ? '' : f.dates[i - 1]) && d <= f.dates[i] ? cost[d] : 0), 0);
    const out = replay({ X: f.X, dates: f.dates, start: f.start, nextSession, twins: false, skip: (s, d) => weak.has(`${s}|${d}`), fee });
    state.board = { key, curve: out.main.curve };
  }
  return readerBoard({ log: f.out.log, rule: f.out.main.curve, filtered: state.board.curve, rand, now });
}

export function labView(now = Date.now()) {
  if (!on) return { enabled: false };
  const run = currentRun(now); const f = finished();
  const base = {
    enabled: true, attempt: run.attempt, hash: run.hash, start: run.start, error: state.error, missing: state.missing,
    rule: { ...RULE, list: undefined, stocks: f ? f.symbols.length - 2 : RULE.list.length },
  };
  if (!f) return { ...base, waiting: true, firstClose: run.start, firstOpen: nextSession(run.start) };

  let { out } = f; let { dates } = f; let live = false;
  const today = nyParts(now).date; const last = dates.at(-1);
  if (today > last && nextSession(last) === today) { // more than one day behind: record first, never guess
    const bars = Object.fromEntries(labWatch().map((s) => [s, liveBar(s, today, f.X[s].c.at(-1))]));
    if (Object.values(bars).every(Boolean)) {
      const d2 = [...dates, today];
      const X = alignBars(d2, (s, d) => (d === today ? bars[s] : f.get(s, d)), f.symbols);
      out = replay({ X, dates: d2, start: f.start, done: dates.length, nextSession, twins: false });
      dates = d2; live = true;
    }
  }
  const done = f.dates.length - 1 - f.start; // finished sessions with money invested
  const acct = (id, name, a) => ({ id, name, ...Object.fromEntries(Object.entries(curveStats(a.curve)).map(([k, v]) => [k, r4(v)])), curve: a.curve.map((v) => Math.round(v * 100) / 100) });
  const R = f.out.random; const mid = R.length ? f.dates.slice(f.start).map((_, i) => { const v = R.map((c) => c[i]).sort((p, q) => p - q); return (v[(v.length >> 1) - 1] + v[v.length >> 1]) / 2; }) : [RULE.startingCash];
  const mine = f.out.main.curve.at(-1); const beat = R.filter((c) => c.at(-1) < mine).length;
  const accounts = [acct('drift', 'Ride big up days', out.main), acct('spy', 'S&P 500 (SPY)', out.spy), acct('qqq', 'Nasdaq 100 (QQQ)', out.qqq), acct('random', 'Typical random picker', { curve: mid })];
  const audit = (test) => { const l = f.out.log.filter((g) => g.finished && test(g)); return { n: l.length, vsSpy: r4(mean(l.map((g) => g.ret - g.spy))) }; };
  const V = RULE.verdict; const finals = f.out;
  const checks = {
    spy: finals.main.curve.at(-1) > finals.spy.curve.at(-1), qqq: finals.main.curve.at(-1) > finals.qqq.curve.at(-1),
    random: R.length ? (100 * beat) / R.length >= V.beatRandomPct : false,
  };
  const labels = new Map(allReads().map((r) => [`${r.symbol}|${r.date}`, r.label || r.status]));
  const ready = done >= V.sessions && finals.trades.length >= V.trades;
  const tidy = (t) => ({ ...t, iIn: undefined, iOut: undefined, ret: r4(t.ret), spy: r4(t.spy) });
  return {
    ...base, live, asOf: dates.at(-1), dates: dates.slice(f.start), sessions: done, accounts,
    positions: out.positions.map(tidy).sort((a, b) => b.pnl - a.pnl),
    inSpy: r4(1 - out.plannedNames.length / RULE.slots),
    next: live ? null : { ...out.next, on: nextSession(last) },
    trades: out.trades.slice(0, 200).map(tidy),
    log: out.log.slice(0, 200).map((g) => ({ symbol: g.symbol, date: g.date, over: r4(g.over), times: r4(g.times), result: g.result, news: labels.get(`${g.symbol}|${g.date}`) || null, ret: r4(g.ret), spy: r4(g.spy), finished: Boolean(g.finished) })),
    audit: { taken: audit((g) => g.result === 'taken'), skipped: audit((g) => g.result === 'volume' || g.result === 'full') },
    random: { n: R.length, beat },
    reader: reader(f, now),
    verdict: { ready, passed: ready && Object.values(checks).every(Boolean), checks, trades: finals.trades.length },
  };
}

export function labHealth(now = Date.now()) {
  if (!on) return { enabled: false };
  const recorded = lastRecorded(); const expected = lastFinishedSession(now);
  return {
    enabled: true, recorded, expected, error: state.error, lastLoop: state.lastLoop || null,
    missing: state.missing.filter((x) => db.prepare('SELECT 1 FROM lab_bars WHERE symbol = ? LIMIT 1').get(x)), // only stocks that used to have prices
    behind: !recorded || recorded < expected, overdue: now > openTime(expected) + 9.5 * 3600e3, // three hours after the close
  };
}

export async function labTick(now = Date.now()) {
  if (!on || state.trying || now < state.nextTry) return;
  currentRun(now);
  state.trying = true;
  try {
    const n = await recordDays(now);
    if (n) {
      const f = finished();
      state.error = null; state.fails = 0;
      if (f) {
        const { buy, sell } = f.out.next; const d = f.dates.at(-1);
        logEvent('order', `${d} recorded. ${buy.length || sell.length ? `Next open: ${[buy.length && `buy ${buy.join(', ')}`, sell.length && `sell ${sell.join(', ')}`].filter(Boolean).join('; ')}` : 'No changes for the next open.'}`);
      }
      emit('lab', {});
    }
    state.nextTry = now + 60e3; state.lastLoop = now;
    const f = finished();
    if (f) await readerTick(f.out.log, now).catch((e) => logEvent('error', `News reader: ${e.message}`));
  } catch (e) {
    state.fails++; state.error = e.message;
    state.nextTry = now + (state.fails < 8 ? 5 : 60) * 60e3;
    logEvent('error', `Paper test prices: ${e.message}. Trying again soon.`);
  } finally {
    state.trying = false;
  }
}
