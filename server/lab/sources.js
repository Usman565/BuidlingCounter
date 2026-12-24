// Collects what was public about a jump: news from Yahoo and Finnhub, the company's own SEC filings, and hard facts.
import { fetchNews } from '../market/yahoo.js';
import { finnhubOn, rawCompanyNews, latestEarnings, insiderTrades } from '../market/finnhub.js';
import { recentFilings, filingText } from '../market/sec.js';
import { refreshSymbol, getSnapshot } from '../market/index.js';

const tidy = (s) => String(s || '').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim();
const MOVE = /\b(why|jump|surge|soar|rall(y|ies)|rise|gain|pop|climb|spike|beat|top|raise|lift|outlook|guidance|forecast|results|earnings|deal|contract|approv|announce|agree|acqui|upgrade)/i;
const SPAM = /market (report|size)|\bCAGR\b/i;
const key = (t) => t.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60);

/** Yahoo and Finnhub overlap a lot: keep one copy of each story, the one with a summary. */
export function mergeStories(list, { symbol, name, since, now }) {
  const word = name.split(/[\s,.]+/).find((w) => w.length > 2 && !/^the$/i.test(w)) || symbol;
  const about = new RegExp(`\\b(${[symbol, word].map((t) => t.replace(/[^A-Za-z0-9]/g, '\\$&')).join('|')})\\b`, 'i');
  const seen = new Map();
  for (const n of list) {
    if (!n.title || !(n.publishedAt <= now) || SPAM.test(n.title)) continue; // nothing dated after this moment
    const old = seen.get(key(n.title));
    if (!old || (n.text || '').length > (old.text || '').length) seen.set(key(n.title), { ...n, title: tidy(n.title), text: tidy(n.text).slice(0, 700), publishedAt: old ? Math.min(old.publishedAt, n.publishedAt) : n.publishedAt });
  }
  const all = [...seen.values()].map((n) => ({ ...n, hit: about.test(n.title) ? (MOVE.test(n.title) ? 3 : 2) : about.test(n.text) ? 1 : 0 })).filter((n) => n.hit);
  const out = ({ hit, ...n }) => n; const best = (a, b) => b.hit - a.hit || b.publishedAt - a.publishedAt; // stories about the move first, newest first
  return {
    fresh: all.filter((n) => n.publishedAt >= since).sort(best).slice(0, 16).sort((a, b) => a.publishedAt - b.publishedAt).map(out),
    earlier: all.filter((n) => n.publishedAt < since).sort((a, b) => b.hit - a.hit || b.publishedAt - a.publishedAt).slice(0, 12).map(({ title, publishedAt }) => ({ title, publishedAt })),
  };
}

export async function gatherSources(symbol, date, since, now) {
  const problems = [];
  const get = async (what, f, d) => { try { return await f(); } catch (e) { problems.push(`${what}: ${e.message}`); return d; } };
  const snap = getSnapshot(symbol) || (await get('price', () => refreshSymbol(symbol), null));
  const name = snap?.name || symbol; const fh = finnhubOn();
  const [yahoo, finnhub, filings, earnings, insiders] = await Promise.all([
    get('Yahoo news', () => fetchNews(symbol, 20), []),
    fh ? get('Finnhub news', async () => (await Promise.all([rawCompanyNews(symbol, since, now), rawCompanyNews(symbol, since - 14 * 864e5, since - 864e5)])).flat(), []) : [], // two calls: busy stocks fill one
    get('SEC', () => recentFilings(symbol, since, now), []),
    fh ? get('earnings', () => latestEarnings(symbol), null) : null,
    fh ? get('insiders', () => insiderTrades(symbol, now), null) : null,
  ]);
  const { fresh, earlier } = mergeStories([...yahoo.map((n) => ({ title: n.title, publisher: n.publisher, link: n.link, publishedAt: n.publishedAt, text: '' })), ...finnhub], { symbol, name, since, now });
  const own = [];
  for (const f of filings.slice(0, 2)) {
    const text = await get('filing text', () => filingText(f), '');
    own.push({ title: f.title, publisher: 'SEC filing', link: f.link, publishedAt: f.publishedAt, text: tidy(text).slice(0, 16000) });
  }
  return { name, sources: [...own, ...fresh], earlier, facts: { earnings, insiders, at: now }, problems };
}
