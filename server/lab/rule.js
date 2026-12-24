// "Ride big up days": the locked rule for the live paper test, and the replay that turns recorded prices into accounts.
// Pure code: no clock, no network, no database. backtest/lab-check.mjs runs the same functions over past prices.
import { createHash } from 'node:crypto';

// Approximate S&P 100 membership in January 2024, from memory: what a neutral observer would have picked then.
export const SP100_2024 = `AAPL ABBV ABT ACN ADBE AIG AMD AMGN AMT AMZN AVGO AXP BA BAC BK BKNG BLK BMY BRK-B C CAT CHTR CL CMCSA COF COP
COST CRM CSCO CVS CVX DE DHR DIS DOW DUK EMR EXC F FDX GD GE GILD GM GOOGL GS HD HON IBM INTC JNJ JPM KHC KO LIN LLY LMT LOW MA MCD MDLZ
MDT MET META MMM MO MRK MS MSFT NEE NFLX NKE NVDA ORCL PEP PFE PG PM PYPL QCOM RTX SBUX SCHW SO SPG T TGT TMO TMUS TSLA TXN UNH UNP UPS
USB V VZ WBA WFC WMT XOM`.split(/\s+/);

/** Changing anything here changes the hash, which starts a new numbered attempt instead of quietly editing the old one. */
export const RULE = Object.freeze({
  version: 1,
  upOverSpy: 0.04, // close-to-close gain above SPY's
  volumeTimes: 2.5, // against the average of the 20 sessions before
  holdSessions: 20,
  slots: 10, // 10% each; empty slots sit in SPY
  costPerSide: 0.0005,
  startingCash: 15000,
  currency: 'USD',
  randomPickers: 200,
  // Written before the first trade. All of them must hold, and even then it is a good sign rather than proof.
  verdict: Object.freeze({ sessions: 252, trades: 70, beatRandomPct: 90 }),
  list: SP100_2024,
});
export const ruleHash = (rule = RULE) => createHash('sha256').update(JSON.stringify(rule)).digest('hex').slice(0, 12);

const FUNDS = ['SPY', 'QQQ'];
export const labSymbols = (rule = RULE) => [...FUNDS, ...rule.list];

/** Line the recorded bars up by date. A day with no trading carries the last price with zero volume. */
export function alignBars(dates, get, symbols) {
  const X = {};
  for (const s of symbols) {
    const x = { o: [], c: [], v: [], div: [], split: [], tr: [], tro: [], real: [], last: -1 };
    let last = null; let t = 1;
    dates.forEach((d, i) => {
      const b = get(s, d);
      if (b) {
        const own = b.split || 1; const div = b.div || 0;
        x.tro.push(last ? (t * (b.o + div) * own) / last : t);
        if (last) t *= ((b.c + div) * own) / last; else t *= b.c / b.o;
        x.o.push(b.o); x.c.push(b.c); x.v.push(b.v || 0); x.div.push(div); x.split.push(own); x.real.push(true); last = b.c; x.last = i;
      } else {
        x.o.push(last); x.c.push(last); x.v.push(0); x.div.push(0); x.split.push(1); x.tro.push(t); x.real.push(false);
      }
      x.tr.push(t); // value of 1 unit with dividends reinvested, at the close (tro: at the open)
    });
    X[s] = x;
  }
  return X;
}

/** Stocks that jumped at the close of day i, split into signals and near misses. */
export function scanDay(X, i, rule = RULE) {
  const signals = []; const lowVolume = [];
  if (i < 20) return { signals, lowVolume };
  const spy = X.SPY.tr[i] / X.SPY.tr[i - 1] - 1;
  for (const s of rule.list) {
    const x = X[s];
    if (!x || !x.v[i] || !x.c[i - 1]) continue;
    const over = x.tr[i] / x.tr[i - 1] - 1 - spy;
    if (!(over > rule.upOverSpy)) continue;
    let avg = 0; let adj = 1;
    for (let k = i; k > i - 20; k--) { adj *= x.split[k]; avg += (x.v[k - 1] * adj) / 20; } // put older volume on today's share count
    const times = avg ? x.v[i] / avg : 0;
    (times > rule.volumeTimes ? signals : lowVolume).push({ symbol: s, over, times });
  }
  return { signals, lowVolume };
}

const same = (p, q) => { const k = Object.keys(p); return k.length === Object.keys(q).length && k.every((s) => Math.abs(p[s] - (q[s] ?? 9)) < 1e-9); };

/** One paper account that moves to target(i) at the open of day i + 1. */
function account(X, dates, start, target, monthEnd, rule, fee) {
  let cash = rule.startingCash; let sh = {}; let prev = null;
  const curve = [cash]; const flow = {}; // flow: money in and out per symbol, for each holding's profit
  let costs = 0;
  for (let i = start + 1; i < dates.length; i++) {
    if (fee) cash -= fee(i);
    for (const s in sh) {
      sh[s] *= X[s].split[i];
      const d = sh[s] * X[s].div[i]; cash += d; flow[s] += d;
    }
    const t = target(i - 1);
    if (!prev || !same(t, prev) || monthEnd(i - 1)) {
      let v = cash; const h = {};
      for (const s in sh) { h[s] = sh[s] * X[s].o[i]; v += h[s]; }
      let turn = 0; const all = new Set([...Object.keys(h), ...Object.keys(t)]);
      for (const s of all) turn += Math.abs((t[s] || 0) - (h[s] || 0) / v);
      const v2 = v * (1 - turn * rule.costPerSide); const next = {};
      let put = 0;
      for (const s of all) {
        const now = (t[s] || 0) * v2; const was = h[s] || 0;
        if (!was) flow[s] = 0;
        flow[s] -= now - was + Math.abs((t[s] || 0) - was / v) * v * rule.costPerSide;
        if (now) next[s] = now / X[s].o[i];
        put += now;
      }
      costs += v - v2; cash = v2 - put; sh = next;
      account.onTrade?.(i, h, t, flow);
    }
    prev = t;
    let e = cash; for (const s in sh) e += sh[s] * X[s].c[i];
    curve.push(e);
  }
  return { curve, shares: sh, flow, cash, costs };
}

export const rand = (key) => { let h = 2166136261; for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); } h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13; h = Math.imul(h, 3266489909); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

/**
 * Replay the whole test. dates[start] is the last close before the first possible trade.
 * skip(symbol, date): leave out a signal; fee(i): dollars taken out on day i. Only the simulated news filter uses these.
 * done: number of finished sessions in dates (a live, unfinished session may follow as the last entry).
 */
export function replay({ X, dates, start, done = dates.length, nextSession, rule = RULE, twins = true, skip, fee }) {
  const list = rule.list.filter((s) => X[s]);
  const monthEnd = (i) => (dates[i + 1] ?? nextSession(dates[i])).slice(0, 7) !== dates[i].slice(0, 7);
  const until = {}; const held = []; const log = [];
  for (let i = start; i < done; i++) {
    const { signals, lowVolume } = scanDay(X, i, rule);
    for (const g of signals) if (!skip?.(g.symbol, dates[i])) until[g.symbol] = i + rule.holdSessions;
    const on = list.filter((s) => until[s] > i).sort((a, b) => until[b] - until[a]).slice(0, rule.slots);
    const before = new Set(held.at(-1) || []);
    for (const g of signals) log.push({ ...g, i, date: dates[i], result: before.has(g.symbol) && on.includes(g.symbol) ? 'extended' : on.includes(g.symbol) ? 'taken' : 'full' });
    for (const g of lowVolume) log.push({ ...g, i, date: dates[i], result: 'volume' });
    held.push(on);
  }
  const at = (i) => held[Math.min(i, done - 1) - start];
  const weights = (names) => ({ ...Object.fromEntries(names.map((s) => [s, 1 / rule.slots])), ...(names.length < rule.slots ? { SPY: 1 - names.length / rule.slots } : {}) });
  const plans = held.map(weights); const plan = (i) => plans[Math.min(i, done - 1) - start];

  // Trades: from the open after a stock enters the plan to the open after it leaves
  const trades = []; const openT = {};
  account.onTrade = (i, h, t, flow) => {
    for (const s in h) if (s !== 'SPY' && !t[s]) { const x = openT[s]; delete openT[s]; Object.assign(x, { iOut: i, outDate: dates[i], outPrice: X[s].o[i], pnl: flow[s] }); trades.push(x); }
    for (const s in t) if (s !== 'SPY' && !h[s]) openT[s] = { symbol: s, iIn: i, inDate: dates[i], inPrice: X[s].o[i] };
  };
  const main = account(X, dates, start, plan, monthEnd, rule, fee);
  account.onTrade = null;
  const gain = (s, a, b, atOpen) => (atOpen ? X[s].tro[b] : X[s].tr[b]) / X[s].tro[a] - 1;
  const last = dates.length - 1;
  for (const t of trades) { t.ret = gain(t.symbol, t.iIn, t.iOut, true); t.spy = gain('SPY', t.iIn, t.iOut, true); }
  const positions = Object.values(openT).map((t) => ({
    ...t, price: X[t.symbol].c[last], value: main.shares[t.symbol] * X[t.symbol].c[last], pnl: main.flow[t.symbol] + main.shares[t.symbol] * X[t.symbol].c[last],
    ret: gain(t.symbol, t.iIn, last), spy: gain('SPY', t.iIn, last), sessionsLeft: Math.max(0, until[t.symbol] - (done - 1)),
  }));

  // What every jump did next, taken or skipped, over the same holding period
  for (const g of log) {
    const a = g.i + 1; const b = a + rule.holdSessions;
    if (a > last) continue;
    g.finished = b < done;
    g.ret = b < done ? gain(g.symbol, a, b, true) : gain(g.symbol, a, last);
    g.spy = b < done ? gain('SPY', a, b, true) : gain('SPY', a, last);
  }

  const spy = account(X, dates, start, () => ({ SPY: 1 }), monthEnd, rule);
  const qqq = account(X, dates, start, () => ({ QQQ: 1 }), monthEnd, rule);

  // Random pickers: same timing, same sizes, but a random stock from the same list each time
  const random = [];
  if (twins && last === done - 1) {
    for (let k = 0; k < rule.randomPickers; k++) {
      const swap = {}; const seq = [];
      for (let j = 0; j < held.length; j++) {
        for (const s in swap) if (!held[j].includes(s)) delete swap[s];
        const names = held[j].map((s) => {
          if (!swap[s]) {
            const used = new Set(Object.values(swap)); const pool = list.filter((x) => !used.has(x) && X[x].real[start + j]);
            swap[s] = pool[Math.floor(rand(`${k}|${dates[start + j]}|${s}`) * pool.length)];
          }
          return swap[s];
        });
        seq.push(weights(names));
      }
      random.push(account(X, dates, start, (i) => seq[Math.min(i, done - 1) - start], monthEnd, rule).curve);
    }
  }
  const now = new Set(last === done - 1 ? positions.map((p) => p.symbol) : at(done - 1)); const want = at(done - 1);
  return {
    main, spy, qqq, random, trades: trades.reverse(), positions, log: log.reverse(),
    next: last === done - 1 ? { buy: want.filter((s) => !now.has(s)), sell: [...now].filter((s) => !want.includes(s)) } : null,
    plannedNames: want,
  };
}

export function curveStats(curve) {
  let peak = curve[0]; let drop = 0;
  for (const v of curve) { peak = Math.max(peak, v); drop = Math.min(drop, v / peak - 1); }
  return { value: curve.at(-1), ret: curve.at(-1) / curve[0] - 1, day: curve.length > 1 ? curve.at(-1) / curve.at(-2) - 1 : 0, drop };
}
