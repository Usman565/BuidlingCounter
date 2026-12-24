import { config } from '../config.js';
import * as yahoo from './yahoo.js';
import * as sim from './sim.js';
import { finnhubOn, fetchQuote, refreshEarnings } from './finnhub.js';
import { marketStatus } from './clock.js';
import { sma, rsi, atr, vwap, macd, round } from '../indicators.js';

export const provider = config.marketData === 'sim' ? sim : yahoo;

const snapshots = new Map(); // symbol -> snapshot
const dailyCache = new Map(); // symbol -> { at, data }
const movers = { at: 0, list: [] }; // screener results

async function pool(items, limit, fn) {
  const out = [];
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      try {
        out[idx] = await fn(items[idx]);
      } catch (e) {
        out[idx] = { error: e.message };
      }
    }
  });
  await Promise.all(workers);
  return out;
}

async function getDaily(symbol) {
  const c = dailyCache.get(symbol);
  if (c && Date.now() - c.at < 20 * 60e3) return c.data;
  const data = await provider.fetchChart(symbol, '1y', '1d');
  dailyCache.set(symbol, { at: Date.now(), data });
  return data;
}

/**
 * Pure snapshot maths, shared by the live app and the backtest.
 * ib: today's intraday bars so far. dbars: finished daily bars before today. sessionFrac: share of the session elapsed.
 */
export function computeSnapshot({ symbol, name = symbol, price, prevClose, ib, dbars, dayVol, avgVol20, sessionFrac = 1 }) {
  const dcloses = dbars.map((b) => b.c);
  const closesWithNow = [...dcloses, price];
  const relVol = avgVol20 ? dayVol / (avgVol20 * sessionFrac) : null;
  const open = ib[0]?.o ?? price;
  const yearBars = dbars.slice(-252);
  const high52 = Math.max(...yearBars.map((b) => b.h), price);
  const low52 = Math.min(...yearBars.map((b) => b.l), price);
  const md = macd(closesWithNow);
  return {
    symbol,
    name,
    price: round(price),
    prevClose: round(prevClose),
    change: round(price - prevClose),
    changePct: round(((price - prevClose) / prevClose) * 100),
    open: round(open),
    gapPct: round(((open - prevClose) / prevClose) * 100),
    dayHigh: round(Math.max(...ib.map((b) => b.h), price)),
    dayLow: round(Math.min(...ib.map((b) => b.l), price)),
    volume: dayVol,
    avgVol20: avgVol20 && Math.round(avgVol20),
    relVol: round(relVol),
    vwap: round(vwap(ib)),
    sma20: round(sma(closesWithNow, 20)),
    sma50: round(sma(closesWithNow, 50)),
    sma200: round(sma(closesWithNow, 200)),
    rsi14: round(rsi(closesWithNow, 14), 1),
    rsi5m: round(rsi(ib.map((b) => b.c), 14), 1),
    atr14: round(atr(dbars.slice(-60), 14)),
    macdHist: md ? round(md.hist, 3) : null,
    macdCross: md ? (md.prevHist <= 0 && md.hist > 0 ? 'bull' : md.prevHist >= 0 && md.hist < 0 ? 'bear' : null) : null,
    high52: round(high52),
    low52: round(low52),
    pctFrom52High: round(((price - high52) / high52) * 100),
    ret5d: dcloses.length > 5 ? round(((price - dcloses.at(-5)) / dcloses.at(-5)) * 100) : null,
    ret20d: dcloses.length > 20 ? round(((price - dcloses.at(-20)) / dcloses.at(-20)) * 100) : null,
    prevDayHigh: round(dbars.at(-1)?.h),
    prevDayLow: round(dbars.at(-1)?.l),
  };
}

/** Build a full technical snapshot for one symbol. */
export async function refreshSymbol(symbol) {
  const [intra, daily] = await Promise.all([provider.fetchChart(symbol, '1d', '5m'), getDaily(symbol)]);
  const meta = intra.meta;
  const ib = intra.bars;
  const price = meta.regularMarketPrice ?? ib.at(-1)?.c;
  if (!price) throw new Error(`no price for ${symbol}`);
  const prevClose = meta.chartPreviousClose ?? meta.previousClose ?? daily.bars.at(-2)?.c;

  // Daily bars excluding today's partial bar
  const today = new Date(ib.at(-1)?.t || Date.now()).toDateString();
  const dbars = daily.bars.filter((b) => new Date(b.t).toDateString() !== today);
  const ms = marketStatus();
  const snap = {
    ...computeSnapshot({
      symbol, name: meta.longName || meta.shortName || symbol, price, prevClose, ib, dbars,
      // Yahoo's intraday bar volumes can over-count; prefer the session total from meta.
      dayVol: meta.regularMarketVolume ?? ib.reduce((s, b) => s + b.v, 0),
      avgVol20: dbars.length >= 20 ? dbars.slice(-20).reduce((s, b) => s + b.v, 0) / 20 : null,
      sessionFrac: ms.isOpen ? Math.max(0.05, ms.minutesSinceOpen / 390) : 1,
    }),
    spark: ib.slice(-60).map((b) => round(b.c)),
    dailySpark: dbars.slice(-60).map((b) => round(b.c)),
    asOf: meta.regularMarketTime ? meta.regularMarketTime * 1000 : ib.at(-1)?.t,
    updatedAt: Date.now(),
  };
  snapshots.set(symbol, snap);
  return snap;
}

export async function refreshMovers() {
  if (!config.useScreener || Date.now() - movers.at < 10 * 60e3) return movers.list;
  try {
    const lists = await Promise.all(
      ['most_actives', 'day_gainers', 'day_losers'].map((id) => provider.fetchScreener(id, 25).catch(() => [])),
    );
    const seen = new Set();
    const picked = [];
    for (const q of lists.flat()) {
      if (!q.symbol || seen.has(q.symbol) || q.quoteType !== 'EQUITY') continue;
      if (!(q.price > 5) || !(q.avgVolume > 1_000_000) || !(q.marketCap > 1e9)) continue;
      seen.add(q.symbol);
      picked.push(q);
    }
    picked.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
    movers.list = picked.slice(0, 15);
    movers.at = Date.now();
  } catch {
    /* keep old list */
  }
  return movers.list;
}

export function universe() {
  const set = new Set(config.watchlist);
  for (const m of movers.list) set.add(m.symbol);
  return [...set];
}

/** Yahoo failed: keep the price alive from Finnhub. Indicators stay old, so priceOnly blocks new trades on it. */
async function backupPrice(symbol) {
  const old = snapshots.get(symbol);
  if (!old || !finnhubOn()) throw new Error(`no backup price for ${symbol}`);
  const q = await fetchQuote(symbol);
  if (marketStatus().isOpen && Date.now() - q.at > 5 * 60e3) throw new Error(`backup price for ${symbol} is stale`);
  const prevClose = q.prevClose || old.prevClose;
  const snap = {
    ...old, price: round(q.price), prevClose: round(prevClose), change: round(q.price - prevClose),
    changePct: round(((q.price - prevClose) / prevClose) * 100), priceOnly: true, asOf: q.at, updatedAt: Date.now(),
  };
  snapshots.set(symbol, snap);
  return snap;
}

export async function refreshAll(extra = []) {
  refreshEarnings().catch(() => {});
  await refreshMovers();
  // Held names first, so they get the backup prices if the budget runs short
  const syms = [...new Set([...extra, ...universe()])];
  const results = await pool(syms, 4, refreshSymbol);
  const failed = syms.filter((_, i) => results[i]?.error);
  const backups = await pool(failed, 4, backupPrice);
  const errors = backups.filter((r) => r?.error).length;
  return { count: syms.length, errors };
}

export function getSnapshot(symbol) {
  return snapshots.get(symbol);
}
export function allSnapshots() {
  return [...snapshots.values()];
}
export function getMovers() {
  return movers.list;
}

/** Fresh price for order fills. */
export async function livePrice(symbol, maxAgeMs = 60e3) {
  const s = snapshots.get(symbol);
  if (s && Date.now() - s.updatedAt < maxAgeMs) return s.price;
  try {
    return (await refreshSymbol(symbol)).price;
  } catch (e) {
    try {
      return (await backupPrice(symbol)).price;
    } catch {
      throw e;
    }
  }
}
