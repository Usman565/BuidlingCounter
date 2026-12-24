// Finnhub (free key): earnings calendar, backup prices, and headlines Yahoo doesn't carry.
import { config } from '../config.js';
import { pulse } from '../pulse.js';

export const finnhubOn = () => Boolean(config.finnhubKey) && config.marketData !== 'sim';

const status = { lastOk: 0, lastError: null, earningsAt: 0 };
export const finnhubStatus = () => ({ enabled: finnhubOn(), ...status });

// The free plan allows 60 calls a minute. News stops at 40 so a price check always has room.
const calls = [];
let restUntil = 0; // after a "too many requests" answer, leave Finnhub alone for a minute
function takeSlot(max) {
  const now = Date.now();
  if (now < restUntil) throw new Error('Finnhub is resting after too many requests');
  while (calls.length && now - calls[0] > 60e3) calls.shift();
  if (calls.length >= max) throw new Error('Finnhub rate budget used up');
  calls.push(now);
}

async function get(path, max = 55) {
  takeSlot(max);
  try {
    const res = await fetch(`https://finnhub.io/api/v1/${path}`, {
      headers: { 'x-finnhub-token': config.finnhubKey, accept: 'application/json' },
      signal: AbortSignal.timeout(12e3),
    });
    if (res.status === 429) restUntil = Date.now() + 61e3;
    if (!res.ok) throw new Error(res.status === 401 ? 'Finnhub rejected the API key' : `Finnhub HTTP ${res.status}`);
    const j = await res.json();
    status.lastOk = Date.now();
    status.lastError = null;
    pulse('finnhub');
    return j;
  } catch (e) {
    status.lastError = e.message;
    pulse('finnhub', e.message);
    throw e;
  }
}

const day = (t) => new Date(t).toISOString().slice(0, 10);

/** Last trade: { price, prevClose, at }. */
export async function fetchQuote(symbol) {
  const q = await get(`quote?symbol=${encodeURIComponent(symbol)}`);
  if (!(q.c > 0)) throw new Error(`No Finnhub quote for ${symbol}`);
  return { price: q.c, prevClose: q.pc, at: q.t * 1000 };
}

// "NVIDIA Corporation" -> "NVIDIA", but "Bank of America" needs more than "Bank".
const GENERIC = /^(the|bank|american|general|advanced|united|first|national|international|global|new|super|applied|western|southern)$/i;
function companyTerm(name) {
  const w = name.split(/[\s,.]+/).filter(Boolean);
  if (!w.length || w[0].length < 3) return [];
  return [GENERIC.test(w[0]) ? w.slice(0, 3).join(' ') : w[0]];
}

/** Merge raw company news into rows. Yahoo stories are dropped: we already get them sooner, directly. */
export function mergeNews(perSymbol, sinceTs) {
  const byId = new Map();
  for (const { symbol, name = '', items } of perSymbol) {
    // Finnhub tags loosely: keep a story only if it names the ticker or the company.
    const terms = [...(symbol.length > 1 ? [symbol] : []), ...companyTerm(name)];
    if (!terms.length) continue;
    const about = new RegExp(`\\b(${terms.map((t) => t.replace(/[^A-Za-z0-9]/g, '\\$&')).join('|')})\\b`);
    const good = items
      .filter((n) => n.source !== 'Yahoo' && n.headline && n.datetime * 1000 > sinceTs && about.test(`${n.headline} ${n.summary || ''}`))
      .slice(0, 8);
    for (const n of good) {
      const row = byId.get(n.id);
      if (row) row.tickers.push(symbol);
      else byId.set(n.id, {
        id: `fh-${n.id}`, title: n.headline, publisher: n.source, link: n.url,
        publishedAt: n.datetime * 1000, tickers: [symbol],
      });
    }
  }
  return [...byId.values()];
}

/** @param {{symbol: string, name?: string}[]} companies */
export async function fetchCompanyNews(companies, sinceTs) {
  const out = [];
  const range = `from=${day(sinceTs)}&to=${day(Date.now() + 864e5)}`;
  for (let i = 0; i < companies.length; i += 4) {
    out.push(...await Promise.all(companies.slice(i, i + 4).map(async (c) => {
      try {
        return { ...c, items: await get(`company-news?symbol=${encodeURIComponent(c.symbol)}&${range}`, 40) };
      } catch {
        return { ...c, items: [] };
      }
    })));
  }
  return mergeNews(out, sinceTs);
}

// ---- For the news reader ----
export async function rawCompanyNews(symbol, since, now) {
  const items = await get(`company-news?symbol=${encodeURIComponent(symbol)}&from=${day(since)}&to=${day(now)}`);
  return items.map((n) => ({ title: n.headline, publisher: n.source, link: n.url, publishedAt: n.datetime * 1000, text: n.summary || '' }));
}
export async function latestEarnings(symbol) {
  const e = (await get(`stock/earnings?symbol=${encodeURIComponent(symbol)}`)).find((x) => x.actual != null && x.estimate != null);
  return e ? { actual: e.actual, estimate: Math.round(e.estimate * 100) / 100, surprisePct: e.surprisePercent, year: e.year, quarter: e.quarter } : null;
}
/** Open-market buys (code P) and sales (code S) by insiders, filed in the last 90 days. */
export async function insiderTrades(symbol, now) {
  const { data = [] } = await get(`stock/insider-transactions?symbol=${encodeURIComponent(symbol)}&from=${day(now - 90 * 864e5)}&to=${day(now)}`);
  const of = (c) => data.filter((x) => x.transactionCode === c && !x.isDerivative);
  const worth = (l) => Math.round(l.reduce((t, x) => t + Math.abs(x.change) * (x.transactionPrice || 0), 0));
  return { buys: of('P').length, buyValue: worth(of('P')), sells: of('S').length, sellValue: worth(of('S')) };
}

// ---- Earnings calendar ----
let earnings = new Map(); // symbol -> next unreported { date, hour }
let triedAt = 0;

const etParts = (now) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
};

/** How far away a report is, or null if it is already out. sessions = weekdays until the report. */
export function earningsTiming(e, now = Date.now()) {
  const et = etParts(now);
  if (!e || e.date < et.date) return null;
  // Pre-market reports are public once the regular session is under way.
  if (e.date === et.date && e.hour === 'bmo' && et.hour >= 10) return null;
  const end = Date.parse(e.date);
  const start = Date.parse(et.date);
  let sessions = 0;
  for (let t = start + 864e5; t <= end; t += 864e5) if (![0, 6].includes(new Date(t).getUTCDay())) sessions++;
  return { date: e.date, hour: e.hour, days: Math.round((end - start) / 864e5), sessions };
}

export function indexEarnings(rows) {
  const m = new Map();
  for (const r of rows) {
    if (!r.symbol || !r.date || r.epsActual != null) continue;
    const cur = m.get(r.symbol);
    if (!cur || r.date < cur.date) m.set(r.symbol, { date: r.date, hour: r.hour || '' });
  }
  return m;
}

export async function refreshEarnings() {
  if (!finnhubOn() || Date.now() - status.earningsAt < 3 * 3600e3 || Date.now() - triedAt < 60e3) return;
  triedAt = Date.now();
  // Short windows: one request returns a limited number of rows, and peak weeks are crowded.
  const today = Date.parse(etParts(Date.now()).date);
  const rows = [];
  try {
    for (let d = 0; d < 21; d += 3) {
      const j = await get(`calendar/earnings?from=${day(today + d * 864e5)}&to=${day(today + (d + 2) * 864e5)}`);
      rows.push(...(j.earningsCalendar || []));
    }
  } catch {
    return; // keep the previous calendar, retry in a minute
  }
  earnings = indexEarnings(rows);
  status.earningsAt = Date.now();
}

/** With Finnhub on, is the calendar missing or too old to trust? */
export const earningsUnknown = () => finnhubOn() && Date.now() - status.earningsAt > 24 * 3600e3;

export const nextEarnings = (symbol) => earningsTiming(earnings.get(symbol));

export function describeEarnings(e) {
  if (!e) return '';
  const when = e.days === 0 ? 'today' : e.days === 1 ? 'tomorrow' : `in ${e.days} days`;
  return `reports earnings ${when} (${e.date}${e.hour === 'bmo' ? ', before the open' : e.hour === 'amc' ? ', after the close' : ''})`;
}
