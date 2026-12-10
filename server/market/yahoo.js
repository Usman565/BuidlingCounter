// Free market data + news from Yahoo Finance's public JSON endpoints (no key needed).
// Prices for US equities are near real-time during the regular session.

const BASE = 'https://query1.finance.yahoo.com';
const HEADERS = { 'user-agent': 'Mozilla/5.0 (compatible; council-terminal/0.1)', accept: 'application/json' };

async function getJSON(url, timeoutMs = 12000) {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url.replace(BASE, '')}`);
  return res.json();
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
