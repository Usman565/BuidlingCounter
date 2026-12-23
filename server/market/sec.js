// Official company filings from the SEC's EDGAR data API (free, no key).
// The feed says WHAT was filed (item codes), not whether it is good or bad news, so most
// filings are scored neutral: they raise attention, and price decides the direction.
import { config } from '../config.js';

const UA = `council-terminal/0.1${config.secContact ? ` (${config.secContact})` : ' (personal research tool)'}`;

// Default-watchlist CIKs. With SEC_CONTACT set, every other US ticker is looked up too.
export const CIKS = {
  AAPL: 320193, MSFT: 789019, NVDA: 1045810, AMZN: 1018724, GOOGL: 1652044, META: 1326801, TSLA: 1318605,
  AMD: 2488, AVGO: 1730168, NFLX: 1065280, PLTR: 1321655, COIN: 1679788, JPM: 19617, XOM: 2115436, LLY: 59478,
  UNH: 731766, BA: 12927, DIS: 1744489, INTC: 50863, MU: 723125, SMCI: 1375365, SOFI: 1818874, HOOD: 1783879,
};

// 8-K item -> [plain-English label, sentiment, impact]
const ITEMS = {
  '1.03': ['bankruptcy or receivership', -1, 5],
  '4.02': ['past financial statements can no longer be relied on', -0.9, 5],
  '3.01': ['exchange delisting notice', -0.8, 4],
  '2.06': ['material impairment charge', -0.6, 4],
  '1.05': ['material cybersecurity incident', -0.6, 4],
  '2.04': ['event accelerating a debt obligation', -0.6, 4],
  '2.02': ['earnings results', 0, 4],
  '5.01': ['change in control of the company', 0, 4],
  '1.02': ['material agreement terminated', -0.3, 3],
  '2.05': ['restructuring or layoffs costs', -0.2, 3],
  '4.01': ['change of auditor', -0.2, 3],
  '1.01': ['new material agreement', 0, 3],
  '2.01': ['acquisition or sale completed', 0, 3],
  '5.02': ['executive or director change', 0, 3],
  '2.03': ['new debt obligation', 0, 2],
  '3.02': ['unregistered share sale', 0, 2],
  '7.01': ['investor disclosure', 0, 2],
  '8.01': ['other company event', 0, 2],
};
const FORMS = {
  '10-Q': ['quarterly report', 0, 2],
  '10-K': ['annual report', 0, 2],
  'NT 10-Q': ['late quarterly report notice', -0.6, 4],
  'NT 10-K': ['late annual report notice', -0.6, 4],
  'SC 13D': ['activist or 5%+ stake disclosed', 0, 3],
  'SCHEDULE 13D': ['activist or 5%+ stake disclosed', 0, 3],
};

/** Score a filing from its form and item codes; null if it isn't worth showing. */
export function scoreFiling(form, items = '') {
  if (form !== '8-K') {
    const f = FORMS[form];
    return f ? { label: f[0], sentiment: f[1], impact: f[2] } : null;
  }
  const hits = String(items).split(',').map((i) => ITEMS[i.trim()]).filter(Boolean).sort((a, b) => b[2] - a[2]);
  if (!hits.length) return null;
  return { label: hits.slice(0, 2).map((h) => h[0]).join('; '), sentiment: Math.min(...hits.map((h) => h[1])), impact: hits[0][2] };
}

/** Turn EDGAR's column-shaped "recent" table into scored news rows. */
export function parseFilings(symbol, cik, sub, sinceTs) {
  const r = sub?.filings?.recent;
  const out = [];
  for (let i = 0; i < (r?.form?.length || 0); i++) {
    const at = Date.parse(r.acceptanceDateTime[i]);
    if (!(at > sinceTs)) continue;
    const s = scoreFiling(r.form[i], r.items?.[i]);
    if (!s) continue;
    const acc = r.accessionNumber[i];
    out.push({
      id: `sec-${acc}`,
      title: `${symbol} files ${r.form[i]}: ${s.label}`,
      publisher: 'SEC filing',
      link: `https://www.sec.gov/Archives/edgar/data/${cik}/${acc.replace(/-/g, '')}/${r.primaryDocument?.[i] || ''}`,
      publishedAt: at,
      tickers: [symbol],
      sentiment: s.sentiment,
      impact: s.impact,
    });
  }
  return out;
}

async function getJSON(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(15e3) });
  if (!res.ok) throw new Error(`SEC HTTP ${res.status}`);
  return res.json();
}

let fullMap = null;
let mapTriedAt = 0;
async function cikFor(symbol) {
  if (CIKS[symbol]) return CIKS[symbol];
  // The full ticker list is on www.sec.gov, which only serves tools that declare a contact.
  if (!fullMap && config.secContact && Date.now() - mapTriedAt > 3600e3) {
    mapTriedAt = Date.now();
    try {
      const j = await getJSON('https://www.sec.gov/files/company_tickers.json');
      fullMap = Object.fromEntries(Object.values(j).map((x) => [x.ticker, x.cik_str]));
    } catch { /* default watchlist still works */ }
  }
  return fullMap?.[symbol];
}

const status = { covered: 0, failed: 0, lastOk: 0, lastError: null };
export const secStatus = () => ({ ...status });

export async function fetchFilings(symbols, sinceTs) {
  const targets = [];
  for (const s of symbols) {
    const cik = await cikFor(s);
    if (cik) targets.push([s, cik]);
  }
  const out = [];
  let failed = 0;
  // 3 at a time stays far below the SEC's 10-requests-a-second limit
  for (let i = 0; i < targets.length; i += 3) {
    await Promise.all(targets.slice(i, i + 3).map(async ([s, cik]) => {
      try {
        const sub = await getJSON(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, '0')}.json`);
        out.push(...parseFilings(s, cik, sub, sinceTs));
      } catch (e) {
        failed++;
        status.lastError = e.message;
      }
    }));
  }
  status.covered = targets.length - failed;
  status.failed = failed;
  if (status.covered) status.lastOk = Date.now();
  return out;
}
