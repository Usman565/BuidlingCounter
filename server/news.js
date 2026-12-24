// News desk: pulls headlines for the universe, stores them, and has the News Analyst score them.
import { db } from './db.js';
import { config } from './config.js';
import { provider, universe, getSnapshot } from './market/index.js';
import { analyzeHeadlines } from './agents/newsAnalyst.js';
import { finnhubOn, fetchCompanyNews } from './market/finnhub.js';
import { fetchFilings } from './market/sec.js';
import { emit, logEvent } from './bus.js';

const MAX_AGE = 48 * 3600e3;

function rowToNews(r) {
  return { ...r, tickers: JSON.parse(r.tickers_json || '[]') };
}

export function recentNewsFor(symbol, windowMs = 24 * 3600e3) {
  return db
    .prepare('SELECT * FROM news WHERE published_at > ? AND tickers_json LIKE ? ORDER BY published_at DESC LIMIT 20')
    .all(Date.now() - windowMs, `%"${symbol}"%`)
    .map(rowToNews);
}

export function latestNews(limit = 60, symbol = null) {
  if (symbol) return recentNewsFor(symbol, MAX_AGE).slice(0, limit);
  return db.prepare('SELECT * FROM news ORDER BY published_at DESC LIMIT ?').all(limit).map(rowToNews);
}

let lastExtra = 0;
let lastFilings = 0;
/** Store new SEC filings. They arrive pre-scored from their item codes. */
async function pollFilings(symbols) {
  if (config.marketData === 'sim' || Date.now() - lastFilings < 170e3) return [];
  lastFilings = Date.now();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO news (id, title, publisher, link, published_at, tickers_json, sentiment, impact, analyzed, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
  );
  const added = [];
  for (const f of await fetchFilings(symbols, Date.now() - MAX_AGE)) {
    const r = insert.run(f.id, f.title, f.publisher, f.link, f.publishedAt, JSON.stringify(f.tickers), f.sentiment, f.impact, Date.now());
    if (r.changes) added.push({ ...f, published_at: f.publishedAt, analyzed: 1 });
  }
  return added;
}

/**
 * Fetch, store and analyze new headlines.
 * @param {string[]} heldSymbols symbols with open positions (always covered)
 * @returns {Promise<object[]>} newly analyzed headlines
 */
export async function pollNews(heldSymbols = []) {
  const queries = [...new Set([...heldSymbols, ...universe(), 'stock market today'])];
  const insert = db.prepare(
    `INSERT OR IGNORE INTO news (id, title, publisher, link, published_at, tickers_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  let fresh = 0;
  // Spread requests: 3 at a time
  for (let i = 0; i < queries.length; i += 3) {
    const batch = queries.slice(i, i + 3);
    const results = await Promise.all(batch.map((q) => provider.fetchNews(q, 6).catch(() => [])));
    results.forEach((items, k) => {
      const q = batch[k];
      for (const n of items) {
        if (!n.id || !n.title || Date.now() - n.publishedAt > MAX_AGE) continue;
        const tickers = new Set(n.tickers);
        if (/^[A-Z]{1,5}$/.test(q) && new RegExp(`\\b${q}\\b`).test(n.title)) tickers.add(q);
        const r = insert.run(n.id, n.title, n.publisher || '', n.link || '', n.publishedAt, JSON.stringify([...tickers]), Date.now());
        if (r.changes) fresh++;
      }
    });
  }

  if (finnhubOn() && Date.now() - lastExtra > 170e3) {
    lastExtra = Date.now();
    const companies = [...new Set([...heldSymbols, ...universe()])].map((symbol) => ({ symbol, name: getSnapshot(symbol)?.name }));
    for (const n of await fetchCompanyNews(companies, Date.now() - MAX_AGE)) {
      const r = insert.run(n.id, n.title, n.publisher, n.link || '', n.publishedAt, JSON.stringify(n.tickers), Date.now());
      if (r.changes) fresh++;
    }
  }

  const filings = await pollFilings([...new Set([...heldSymbols, ...universe()])]);

  // Analyze anything not yet scored (batched)
  const pending = db.prepare('SELECT * FROM news WHERE analyzed = 0 ORDER BY published_at DESC LIMIT 40').all().map(rowToNews);
  const analyzed = [...filings];
  for (let i = 0; i < pending.length; i += 10) {
    const batch = pending.slice(i, i + 10);
    const scores = await analyzeHeadlines(batch);
    const upd = db.prepare('UPDATE news SET sentiment = ?, impact = ?, tickers_json = ?, summary = ?, analyzed = 1 WHERE id = ?');
    for (const s of scores) {
      upd.run(s.sentiment, s.impact, JSON.stringify(s.tickers || []), s.summary, s.id);
      const n = batch.find((b) => b.id === s.id);
      analyzed.push({ ...n, ...s, analyzed: 1 });
    }
  }
  // Anything older than the window is dropped
  db.prepare('DELETE FROM news WHERE published_at < ?').run(Date.now() - 7 * 24 * 3600e3);

  if (analyzed.length) emit('news', analyzed);
  const hot = analyzed.filter((n) => n.impact >= 4 && Date.now() - n.published_at < 3 * 3600e3);
  for (const n of hot) {
    logEvent('news', `${n.impact}/5 ${n.sentiment > 0 ? 'BULLISH' : n.sentiment < 0 ? 'BEARISH' : 'NEUTRAL'} ${(n.tickers || []).join(',')}: ${n.title}`, {
      id: n.id,
      tickers: n.tickers,
    });
  }
  return { fresh, analyzed, hot, watched: config.watchlist.length };
}
