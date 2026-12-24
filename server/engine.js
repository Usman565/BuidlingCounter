// The engine: background loops that keep the desk running 24/7.
import { healthTick } from './health.js';
import { config } from './config.js';
import { getSetting, setSetting } from './db.js';
import { refreshAll, getSnapshot, allSnapshots, refreshSymbol } from './market/index.js';
import { marketStatus } from './market/clock.js';
import { pollNews, recentNewsFor } from './news.js';
import { runScans } from './scanner.js';
import { convene, exitReview, councilBusy } from './agents/council.js';
import { capacity } from './agents/risk.js';
import { openPositions, fillPendingOrders, snapshotEquity } from './broker.js';
import { managePositions, gradeDecisions } from './monitor.js';
import { db } from './db.js';
import { labTick, labWatch } from './lab/index.js';
import { emit, logEvent } from './bus.js';

const state = { lastQuotes: 0, lastNews: 0, lastCouncil: 0, lastScan: [], running: {} };
export const engineState = () => ({
  paused: isPaused(),
  councilTrades: config.councilTrades,
  lastQuotes: state.lastQuotes,
  lastNews: state.lastNews,
  lastCouncil: state.lastCouncil,
  councilBusy: councilBusy(),
  market: marketStatus(),
  councilEvery: config.every.council,
});

export const isPaused = () => getSetting('paused', false);
export function setPaused(v) {
  setSetting('paused', Boolean(v));
  logEvent('system', v ? 'Council PAUSED — no new trades (open positions still managed)' : 'Council RESUMED — fully automatic');
  emit('engine', engineState());
}

function guard(name, fn) {
  return async (...args) => {
    if (state.running[name]) return;
    state.running[name] = true;
    try {
      return await fn(...args);
    } catch (e) {
      logEvent('error', `${name}: ${e.message}`);
    } finally {
      state.running[name] = false;
    }
  };
}

const INDEXES = new Set(['SPY', 'QQQ', 'IWM', 'DIA']);
const held = () => openPositions().map((p) => p.symbol);
const watched = () => [...new Set([...held(), ...labWatch()])];

export const quotesTick = guard('quotes', async () => {
  const ms = marketStatus();
  // Outside the session prices barely move: refresh every 10 minutes instead.
  if (ms.session === 'closed' && Date.now() - state.lastQuotes < 10 * 60e3 && state.lastQuotes) return;
  await refreshAll(watched());
  state.lastQuotes = Date.now();
  state.lastScan = runScans();
  emit('quotes', allSnapshots().map(({ spark, dailySpark, ...s }) => ({ ...s, spark: spark.slice(-30) })));
  emit('scan', state.lastScan);
});

function reviewedNews() {
  return new Set(getSetting('reviewedNews', []));
}
function markReviewed(id) {
  const s = [...reviewedNews(), id].slice(-300);
  setSetting('reviewedNews', s);
}

/** Material news on a held name gets an exit review (during the session). */
async function reviewHeldNews() {
  if (!marketStatus().isOpen) return;
  const done = reviewedNews();
  for (const p of openPositions()) {
    const items = recentNewsFor(p.symbol, 16 * 3600e3).filter(
      (n) => n.analyzed && n.impact >= 3 && n.published_at > p.opened_at && !done.has(n.id),
    );
    for (const n of items) {
      markReviewed(n.id);
      const dir = p.side === 'long' ? 1 : -1;
      if (Math.sign(n.sentiment) === -dir) await exitReview(p, n);
    }
  }
}

export const newsTick = guard('news', async () => {
  const ms = marketStatus();
  if (ms.session === 'closed' && Date.now() - state.lastNews < 15 * 60e3 && state.lastNews) return;
  const { hot } = await pollNews(watched());
  state.lastNews = Date.now();
  await reviewHeldNews();

  // Breaking, high-impact news on a name we don't hold -> fast-track the council
  if (!config.councilTrades || isPaused() || !(ms.isOpen || ms.session === 'pre') || !capacity().ok) return;
  const holding = new Set(held());
  for (const n of hot) {
    const sym = (n.tickers || []).find((t) => !holding.has(t) && !INDEXES.has(t) && /^[A-Z]{1,5}$/.test(t));
    if (!sym || recentlyReviewed(sym, 30)) continue;
    try {
      if (!getSnapshot(sym) || getSnapshot(sym).priceOnly) await refreshSymbol(sym);
    } catch {
      continue;
    }
    state.lastScan = runScans();
    const flagged = state.lastScan.find((c) => c.symbol === sym && c.bias !== 'neutral');
    // Neutral news (e.g. "earnings filed") has no direction: only act if price has picked one.
    if (!flagged && !Math.sign(n.sentiment)) continue;
    const cand = flagged || {
      symbol: sym, score: n.impact, bias: n.sentiment > 0 ? 'long' : 'short',
      hits: [{ id: 'news', label: 'Breaking news', bias: Math.sign(n.sentiment), why: n.title }],
    };
    await convene(cand, `breaking news: ${n.title.slice(0, 80)}`);
  }
});

function recentlyReviewed(symbol, minutes = config.symbolCooldownMin) {
  return Boolean(
    db.prepare("SELECT 1 FROM decisions WHERE symbol = ? AND kind = 'entry' AND created_at > ? LIMIT 1").get(
      symbol, Date.now() - minutes * 60e3,
    ),
  );
}

/** Scheduled council round: take the best fresh candidates to the table. */
export const councilTick = guard('council', async (force = false) => {
  const ms = marketStatus();
  if (!force && (!config.councilTrades || isPaused() || !(ms.isOpen || ms.session === 'pre'))) return;
  // Avoid the first 5 minutes of chaos at the open
  if (!force && ms.isOpen && ms.minutesSinceOpen < 5) return;
  const cap = capacity();
  if (!cap.ok && config.councilTrades) {
    if (force) logEvent('system', `Council not convened: ${cap.why}.`);
    return;
  }
  if (!state.lastScan.length) state.lastScan = runScans();
  const holding = new Set(held());
  const picks = state.lastScan
    .filter((c) => !holding.has(c.symbol) && c.bias !== 'neutral' && c.score >= 2 && !recentlyReviewed(c.symbol))
    .slice(0, config.candidatesPerRound);
  state.lastCouncil = Date.now();
  if (!picks.length) {
    if (force) logEvent('system', 'Council convened: no fresh candidates worth debating right now.');
    return;
  }
  for (const c of picks) await convene(c, force ? 'manual' : 'scheduled scan');
});

export const paperTestTick = guard('paper test', () => labTick());

export const monitorTick = guard('monitor', async () => {
  await fillPendingOrders();
  managePositions();
  snapshotEquity();
  gradeDecisions();
});

export function startEngine() {
  const loop = (fn, sec) => {
    fn();
    return setInterval(fn, sec * 1000);
  };
  logEvent('system', `Engine started — ${config.watchlist.length} watchlist names, market data: ${config.marketData}`);
  if (!config.councilTrades) db.prepare("UPDATE orders SET status = 'cancelled', note = 'council retired' WHERE status = 'pending'").run();
  loop(paperTestTick, 60);
  loop(guard('health', () => healthTick()), 60);
  // Quotes first so the scanner and council have data.
  quotesTick().then(() => {
    loop(newsTick, config.every.news);
    loop(monitorTick, config.every.monitor);
    setInterval(councilTick, config.every.council * 1000);
  });
  setInterval(quotesTick, config.every.quotes * 1000);
}

export const lastScan = () => state.lastScan;
