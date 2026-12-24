// Turns raw data into compact briefing text the agents read.
import { getSnapshot } from '../market/index.js';
import { marketStatus } from '../market/clock.js';

export function describeSnapshot(s) {
  if (!s) return 'no data';
  const f = (x, suf = '') => (x == null ? 'n/a' : `${x}${suf}`);
  return [
    `${s.symbol} ${s.name ? `(${s.name})` : ''}`,
    `Price ${s.price}  chg ${f(s.changePct, '%')}  gap ${f(s.gapPct, '%')}  open ${s.open}  day range ${s.dayLow}-${s.dayHigh}`,
    `Prev day H/L ${f(s.prevDayHigh)}/${f(s.prevDayLow)}  VWAP ${f(s.vwap)}  rel volume ${f(s.relVol, 'x')}`,
    `SMA20 ${f(s.sma20)}  SMA50 ${f(s.sma50)}  SMA200 ${f(s.sma200)}  RSI14(d) ${f(s.rsi14)}  RSI14(5m) ${f(s.rsi5m)}`,
    `ATR14(d) ${f(s.atr14)}  MACD hist ${f(s.macdHist)}${s.macdCross ? ` (${s.macdCross} cross)` : ''}`,
    `52w ${s.low52}-${s.high52} (${f(s.pctFrom52High, '%')} from high)  5d ${f(s.ret5d, '%')}  20d ${f(s.ret20d, '%')}`,
  ].join('\n');
}

/** Is the broad market helping longs (+) or shorts (-)? */
export function regimeTone(spy) {
  return spy ? Math.sign(spy.changePct) + (spy.sma50 && spy.price > spy.sma50 ? 1 : -1) : 0;
}

export function marketRegime() {
  const spy = getSnapshot('SPY');
  const qqq = getSnapshot('QQQ');
  const ms = marketStatus();
  const parts = [`Session: ${ms.label}${ms.minutesToClose != null ? ` (${ms.minutesToClose} min to close)` : ''}`];
  for (const s of [spy, qqq]) {
    if (!s) continue;
    const trend = s.sma50 && s.price > s.sma50 ? 'above' : 'below';
    parts.push(`${s.symbol} ${s.changePct > 0 ? '+' : ''}${s.changePct}% (${s.price > s.vwap ? 'above' : 'below'} VWAP, ${trend} 50SMA)`);
  }
  return { text: parts.join(' | '), tone: regimeTone(spy) };
}

export function describeNews(items) {
  if (!items.length) return 'No recent headlines.';
  return items
    .slice(0, 8)
    .map((n) => {
      const age = Math.round((Date.now() - n.published_at) / 60000);
      const ageS = age < 120 ? `${age}m ago` : `${Math.round(age / 60)}h ago`;
      const score = n.analyzed ? ` [sent ${n.sentiment > 0 ? '+' : ''}${n.sentiment}, impact ${n.impact}/5]` : '';
      return `- (${ageS}, ${n.publisher}) ${n.title}${score}`;
    })
    .join('\n');
}
