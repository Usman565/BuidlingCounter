// NEWS ANALYST: scores headlines for sentiment, impact and affected tickers.
import { chatJSON } from '../llm.js';
import { modelFor } from './roster.js';

const POS = ['beat', 'beats', 'tops', 'raises', 'raised', 'upgrade', 'upgraded', 'record', 'surge', 'surges', 'soar', 'soars',
  'jump', 'jumps', 'rally', 'rallies', 'wins', 'won', 'approval', 'approved', 'buyback', 'partnership', 'contract', 'strong',
  'outperform', 'bullish', 'boost', 'boosts', 'gains', 'climbs', 'expands', 'breakthrough', 'acquire', 'deal', 'higher'];
const NEG = ['miss', 'misses', 'cut', 'cuts', 'downgrade', 'downgraded', 'plunge', 'plunges', 'fall', 'falls', 'drop', 'drops',
  'lawsuit', 'sued', 'probe', 'investigation', 'recall', 'resigns', 'layoffs', 'weak', 'warns', 'warning', 'delay', 'delays',
  'halt', 'bankruptcy', 'fraud', 'tumble', 'tumbles', 'sink', 'sinks', 'slump', 'slumps', 'bearish', 'lower', 'loss', 'losses',
  'slides', 'crash', 'selloff', 'sell-off', 'antitrust', 'fine', 'fined', 'short seller'];
const BIG = ['earnings', 'guidance', 'outlook', 'fda', 'acquisition', 'acquire', 'merger', 'buyback', 'downgrade', 'upgrade',
  'ceo', 'sec', 'doj', 'bankruptcy', 'contract', 'forecast', 'revenue', 'tariff', 'fed', 'rate', 'cpi', 'jobs report', 'plunge', 'soar', 'surge'];

function words(t) {
  return t.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/);
}

export function ruleScore(title) {
  const w = words(title);
  const text = title.toLowerCase();
  let s = 0;
  for (const x of w) {
    if (POS.includes(x)) s += 1;
    if (NEG.includes(x)) s -= 1;
  }
  let impact = 1 + Math.min(3, BIG.filter((k) => text.includes(k)).length);
  if (Math.abs(s) >= 2) impact += 1;
  const sentiment = Math.max(-1, Math.min(1, s / 2));
  return { sentiment: Math.round(sentiment * 100) / 100, impact: Math.min(5, sentiment === 0 ? Math.min(impact, 2) : impact) };
}

/** Analyze a batch of headlines. Returns [{id, sentiment, impact, tickers, summary}]. */
export async function analyzeHeadlines(items) {
  const model = modelFor('news');
  if (model && items.length) {
    try {
      const { data } = await chatJSON({
        model,
        maxTokens: 1500,
        temperature: 0.2,
        system:
          'You are the NEWS ANALYST on a stock trading council. For each headline judge its likely short-term (hours to days) ' +
          'effect on the named US stock(s). sentiment: -1 (very bearish) to 1 (very bullish). impact: 1 (noise/opinion/listicle) ' +
          'to 5 (major, price-moving: earnings surprise, guidance change, M&A, FDA, big contract, CEO exit, fraud). ' +
          'Opinion pieces, "stocks to watch", and old news are impact 1-2. tickers: US symbols directly affected.',
        user:
          'Headlines:\n' +
          items.map((n, i) => `${i}. [${(n.tickers || []).join(',')}] ${n.title} (${n.publisher})`).join('\n') +
          '\n\nReturn {"items":[{"i":0,"sentiment":0.0,"impact":1,"tickers":["XYZ"],"summary":"<=15 words why it matters"}]}',
      });
      const byIdx = new Map((data.items || []).map((x) => [Number(x.i), x]));
      return items.map((n, i) => {
        const x = byIdx.get(i);
        if (!x) return { id: n.id, ...ruleScore(n.title), tickers: n.tickers, summary: null };
        return {
          id: n.id,
          sentiment: Math.max(-1, Math.min(1, Number(x.sentiment) || 0)),
          impact: Math.max(1, Math.min(5, Math.round(Number(x.impact) || 1))),
          tickers: Array.isArray(x.tickers) && x.tickers.length ? x.tickers.map(String) : n.tickers,
          summary: x.summary || null,
        };
      });
    } catch {
      /* fall through to rules */
    }
  }
  return items.map((n) => ({ id: n.id, ...ruleScore(n.title), tickers: n.tickers, summary: null }));
}
