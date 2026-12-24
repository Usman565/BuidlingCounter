// Free market data + news from Yahoo Finance's public JSON endpoints (no key needed).
// Prices for US equities are near real-time during the regular session.

import { nyParts } from './clock.js';
import { pulse } from '../pulse.js';

const BASE = 'https://query1.finance.yahoo.com';
const HEADERS = { 'user-agent': 'Mozilla/5.0 (compatible; council-terminal/0.1)', accept: 'application/json' };

async function getJSON(url, timeoutMs = 12000) {
  let res;
  try { res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) }); } catch (e) { pulse('yahoo', e.message); throw e; }
  if (!res.ok) {
    if (res.status !== 404) pulse('yahoo', `HTTP ${res.status}`); // 404 is an unknown symbol, not an outage
    throw new Error(`HTTP ${res.status} for ${url.replace(BASE, '')}`);
  }
  const j = await res.json(); pulse('yahoo'); return j;
}

/** OHLCV bars. range: 1d,5d,1mo,6mo,1y  interval: 1m,5m,15m,1h,1d */
export async function fetchChart(symbol, range, interval) {
  const url = `${BASE}/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}&includePrePost=false`;
  const j = await getJSON(url);
  const r = j?.chart?.result?.[0];
  if (!r) throw new Error(`No chart for ${symbol}`);
  const q = r.indicators?.quote?.[0] || {};
  const ts = r.timestamp || [];
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    if (q.close?.[i] == null || q.open?.[i] == null) continue;
    bars.push({ t: ts[i] * 1000, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume?.[i] || 0 });
  }
  return { meta: r.meta || {}, bars };
}

/** Daily bars with dividends and splits, dated by New York day. The newest close can lag, so it is filled from the quote. */
export async function fetchDaily(symbol, range) {
  const j = await getJSON(`${BASE}/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d&includePrePost=false&events=div%2Csplits`);
  const r = j?.chart?.result?.[0];
  if (!r?.timestamp) throw new Error(`No data for ${symbol}`);
  const day = (sec) => nyParts(sec * 1000).date;
  const q = r.indicators.quote[0];
  const m = r.meta || {};
  const divs = {};
  for (const d of Object.values(r.events?.dividends || {})) divs[day(d.date)] = (divs[day(d.date)] || 0) + d.amount;
  const splits = Object.values(r.events?.splits || {}).map((s) => ({ date: day(s.date), ratio: s.numerator / s.denominator }));
  const bars = [];
  r.timestamp.forEach((t, i) => {
    const date = day(t);
    const live = m.regularMarketTime && day(m.regularMarketTime) === date;
    const c = q.close[i] ?? (live ? m.regularMarketPrice : null);
    if (c == null || q.open[i] == null || bars.at(-1)?.date === date) return;
    bars.push({ date, o: q.open[i], c, v: q.volume[i] || (live && m.regularMarketVolume) || 0, div: divs[date] || 0 });
  });
  return { bars, splits };
}

/** Predefined screeners: most_actives, day_gainers, day_losers, small_cap_gainers ... */
export async function fetchScreener(scrId, count = 25) {
  const j = await getJSON(`${BASE}/v1/finance/screener/predefined/saved?scrIds=${scrId}&count=${count}`);
  const quotes = j?.finance?.result?.[0]?.quotes || [];
  return quotes.map((q) => ({
    symbol: q.symbol,
    name: q.shortName || q.longName || q.symbol,
    price: q.regularMarketPrice,
    changePct: q.regularMarketChangePercent,
    volume: q.regularMarketVolume,
    avgVolume: q.averageDailyVolume3Month,
    marketCap: q.marketCap,
    quoteType: q.quoteType,
  }));
}

/** Latest headlines for a ticker or a free-text query. */
export async function fetchNews(query, count = 10) {
  const j = await getJSON(
    `${BASE}/v1/finance/search?q=${encodeURIComponent(query)}&newsCount=${count}&quotesCount=0&enableFuzzyQuery=false`,
  );
  return (j?.news || []).map((n) => ({
    id: n.uuid,
    title: n.title,
    publisher: n.publisher,
    link: n.link,
    publishedAt: (n.providerPublishTime || 0) * 1000,
    tickers: (n.relatedTickers || []).filter((t) => /^[A-Z.]{1,6}$/.test(t)),
  }));
}
