// Simulated market for offline testing (MARKET_DATA=sim). Deterministic-ish random walks.

const state = new Map();
function seed(symbol) {
  let h = 0;
  for (const ch of symbol) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return 20 + (h % 480);
}
function rnd() {
  return (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
}

function series(symbol, n, stepMs, vol, volMult = 1) {
  const bars = [];
  let p = seed(symbol);
  const now = Date.now();
  for (let i = n - 1; i >= 0; i--) {
    const o = p;
    const c = Math.max(1, o * (1 + rnd() * vol));
    const h = Math.max(o, c) * (1 + Math.random() * vol * 0.5);
    const l = Math.min(o, c) * (1 - Math.random() * vol * 0.5);
    bars.push({ t: now - i * stepMs, o, h, l, c, v: Math.round((1e5 + Math.random() * 1e6) * volMult) });
    p = c;
  }
  return bars;
}

export async function fetchChart(symbol, range, interval) {
  const key = `${symbol}:${interval}`;
  let bars = state.get(key);
  if (!bars) {
    bars = interval === '1d' ? series(symbol, 130, 86400e3, 0.02, 45) : series(symbol, 78, 300e3, 0.004);
    state.set(key, bars);
  } else {
    const last = bars[bars.length - 1];
    const c = Math.max(1, last.c * (1 + rnd() * 0.004));
    bars.push({ t: Date.now(), o: last.c, h: Math.max(last.c, c), l: Math.min(last.c, c), c, v: Math.round(1e5 + Math.random() * 1e6) });
    if (bars.length > 200) bars.shift();
  }
  const prev = interval === '1d' ? bars[bars.length - 2].c : bars[0].o;
  return {
    meta: { symbol, regularMarketPrice: bars.at(-1).c, chartPreviousClose: prev, previousClose: prev, longName: `${symbol} (sim)` },
    bars: [...bars],
  };
}

export async function fetchScreener() {
  return [];
}

const HEADLINES = [
  ['beats earnings estimates and raises full-year guidance', 1],
  ['announces $5B share buyback', 1],
  ['wins major government contract', 1],
  ['shares fall after CEO unexpectedly resigns', -1],
  ['misses revenue expectations, cuts outlook', -1],
  ['faces regulatory probe over accounting practices', -1],
  ['unveils new product line at investor day', 0],
];
export async function fetchNews(query, count = 5) {
  if (Math.random() < 0.7) return [];
  const [text] = HEADLINES[Math.floor(Math.random() * HEADLINES.length)];
  return [
    {
      id: `sim-${query}-${Date.now()}`,
      title: `${query} ${text}`,
      publisher: 'SimWire',
      link: '',
      publishedAt: Date.now(),
      tickers: [query],
    },
  ].slice(0, count);
}
