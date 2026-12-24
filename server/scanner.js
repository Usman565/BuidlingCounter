// The Scout's toolbox: rule-based scans over every symbol in the universe.
import { allSnapshots } from './market/index.js';
import { recentNewsFor } from './news.js';

const SCANS = [
  {
    id: 'gap_up', label: 'Gap up on volume', bias: 1, weight: 2,
    test: (s) => s.gapPct >= 2 && s.relVol >= 1.5 && s.price >= s.open * 0.995,
    why: (s) => `Gapped +${s.gapPct}% and holding, rel vol ${s.relVol}x`,
  },
  {
    id: 'gap_down', label: 'Gap down on volume', bias: -1, weight: 2,
    test: (s) => s.gapPct <= -2 && s.relVol >= 1.5 && s.price <= s.open * 1.005,
    why: (s) => `Gapped ${s.gapPct}% and not recovering, rel vol ${s.relVol}x`,
  },
  {
    id: 'unusual_volume', label: 'Unusual volume', bias: 0, weight: 2,
    test: (s) => s.relVol >= 2.5 && Math.abs(s.changePct) >= 1.5,
    why: (s) => `Volume running ${s.relVol}x normal, ${s.changePct > 0 ? '+' : ''}${s.changePct}% on the day`,
  },
  {
    id: 'breakout_52w', label: '52-week high breakout', bias: 1, weight: 2,
    test: (s) => s.price >= s.high52 * 0.995 && s.relVol >= 1.2 && s.changePct > 0,
    why: (s) => `Pressing 52w high ${s.high52} on ${s.relVol}x volume`,
  },
  {
    id: 'breakdown_52w', label: '52-week low breakdown', bias: -1, weight: 2,
    test: (s) => s.price <= s.low52 * 1.005 && s.relVol >= 1.2 && s.changePct < 0,
    why: (s) => `Breaking 52w low ${s.low52} on ${s.relVol}x volume`,
  },
  {
    id: 'oversold_bounce', label: 'Oversold bounce', bias: 1, weight: 1.5,
    test: (s) => s.rsi14 != null && s.rsi14 < 33 && s.vwap && s.price > s.vwap && s.changePct > 0,
    why: (s) => `Daily RSI ${s.rsi14} oversold, reclaimed VWAP ${s.vwap}`,
  },
  {
    id: 'overbought_fade', label: 'Overbought fade', bias: -1, weight: 1.5,
    test: (s) => s.rsi14 != null && s.rsi14 > 75 && s.vwap && s.price < s.vwap && s.changePct < 0,
    why: (s) => `Daily RSI ${s.rsi14} overbought, lost VWAP ${s.vwap}`,
  },
  {
    id: 'trend_pullback', label: 'Uptrend pullback', bias: 1, weight: 1.5,
    test: (s) =>
      s.sma50 && s.sma200 && s.sma20 && s.price > s.sma50 && s.sma50 > s.sma200 &&
      Math.abs(s.price - s.sma20) / s.sma20 < 0.012 && s.rsi14 > 40 && s.rsi14 < 58,
    why: (s) => `Uptrend (above 50/200 SMA) pulling back to 20 SMA ${s.sma20}`,
  },
  {
    id: 'macd_bull', label: 'MACD bullish cross', bias: 1, weight: 1,
    test: (s) => s.macdCross === 'bull' && s.sma50 && s.price > s.sma50,
    why: () => 'Daily MACD crossed up while above 50 SMA',
  },
  {
    id: 'macd_bear', label: 'MACD bearish cross', bias: -1, weight: 1,
    test: (s) => s.macdCross === 'bear' && s.sma50 && s.price < s.sma50,
    why: () => 'Daily MACD crossed down while below 50 SMA',
  },
  {
    id: 'intraday_momentum', label: 'Intraday momentum', bias: 0, weight: 1,
    test: (s) => Math.abs(s.changePct) >= 3 && s.relVol >= 1.5 &&
      ((s.changePct > 0 && s.price > s.vwap && s.price >= s.dayHigh * 0.99) ||
       (s.changePct < 0 && s.price < s.vwap && s.price <= s.dayLow * 1.01)),
    why: (s) => `Trending ${s.changePct > 0 ? 'up' : 'down'} ${s.changePct}% near the day's ${s.changePct > 0 ? 'high' : 'low'}`,
  },
];

export const SCAN_LIST = SCANS.map(({ id, label, bias }) => ({ id, label, bias }));

/** Scan one snapshot. news: scored headlines from the last 6 hours. */
export function scanSnapshot(s, news = []) {
  const hits = [];
  let score = 0;
  let dir = 0;
  for (const scan of SCANS) {
    let ok = false;
    try {
      ok = scan.test(s);
    } catch {
      ok = false;
    }
    if (!ok) continue;
    const bias = scan.bias || Math.sign(s.changePct);
    hits.push({ id: scan.id, label: scan.label, bias, why: scan.why(s) });
    score += scan.weight;
    dir += bias * scan.weight;
  }

  // News catalyst confirmed by price: the "react to the news" setup
  const top = news.filter((n) => n.analyzed && n.impact >= 3).sort((a, b) => b.impact - a.impact)[0];
  if (top && Math.sign(top.sentiment) !== 0) {
    const confirmed = Math.sign(top.sentiment) === Math.sign(s.changePct) && (s.relVol ?? 0) >= 1.2;
    const w = top.impact * (confirmed ? 1 : 0.4);
    hits.push({
      id: confirmed ? 'news_confirmed' : 'news',
      label: confirmed ? 'News + price confirm' : 'News catalyst',
      bias: Math.sign(top.sentiment),
      why: `${top.impact}/5 ${top.sentiment > 0 ? 'bullish' : 'bearish'}: "${top.title.slice(0, 90)}"${confirmed ? ' — price & volume agree' : ''}`,
    });
    score += w;
    dir += Math.sign(top.sentiment) * w;
  }

  if (!hits.length) return null;
  return {
    symbol: s.symbol,
    price: s.price,
    changePct: s.changePct,
    relVol: s.relVol,
    score: Math.round(score * 10) / 10,
    bias: dir > 0 ? 'long' : dir < 0 ? 'short' : 'neutral',
    hits,
  };
}

/** Run every scan; returns ranked candidates with the reasons they were flagged. */
export function runScans() {
  const out = [];
  for (const s of allSnapshots()) {
    if (s.priceOnly) continue; // indicators are out of date
    if (['SPY', 'QQQ', 'IWM', 'DIA'].includes(s.symbol)) continue; // index ETFs are context only
    const c = scanSnapshot(s, recentNewsFor(s.symbol, 6 * 3600e3));
    if (c) out.push(c);
  }
  return out.sort((a, b) => b.score - a.score);
}
