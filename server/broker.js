// Paper broker: cash, positions, fills, P&L. Fills at the live last price (no slippage model beyond that).
import { db, tx, getSetting, setSetting } from './db.js';
import { config } from './config.js';
import { getSnapshot, livePrice } from './market/index.js';
import { marketStatus } from './market/clock.js';
import { emit, logEvent } from './bus.js';

const r2 = (x) => Math.round(x * 100) / 100;

export function openPositions() {
  return db.prepare("SELECT * FROM positions WHERE status = 'open' ORDER BY opened_at DESC").all();
}
export function closedPositions(limit = 100) {
  return db.prepare("SELECT * FROM positions WHERE status = 'closed' ORDER BY closed_at DESC LIMIT ?").all(limit);
}
export function pendingOrders() {
  return db.prepare("SELECT * FROM orders WHERE status = 'pending' ORDER BY created_at").all();
}

function markPrice(p) {
  return getSnapshot(p.symbol)?.price ?? p.entry_price;
}

export function positionView(p) {
  const px = markPrice(p);
  const dir = p.side === 'long' ? 1 : -1;
  const pnl = (px - p.entry_price) * p.qty * dir;
  const risk = Math.abs(p.entry_price - p.initial_stop) * p.qty;
  return {
    ...p,
    price: px,
    marketValue: r2(px * p.qty),
    unrealized: r2(pnl),
    unrealizedPct: r2(((px - p.entry_price) / p.entry_price) * 100 * dir),
    rNow: risk ? r2(pnl / risk) : null,
  };
}

export function getAccount() {
  const a = db.prepare('SELECT * FROM account WHERE id = 1').get();
  const pos = openPositions().map(positionView);
  let longValue = 0;
  let shortValue = 0;
  let unrealized = 0;
  for (const p of pos) {
    if (p.side === 'long') longValue += p.marketValue;
    else shortValue += p.marketValue;
    unrealized += p.unrealized;
  }
  const equity = a.cash + longValue - shortValue;
  const realized = db.prepare("SELECT COALESCE(SUM(pnl),0) AS s FROM positions WHERE status = 'closed'").get().s;
  const day = dayStart(equity);
  const gross = longValue + shortValue;
  return {
    cash: r2(a.cash),
    equity: r2(equity),
    startingCash: a.starting_cash,
    totalPnl: r2(equity - a.starting_cash),
    totalPnlPct: r2(((equity - a.starting_cash) / a.starting_cash) * 100),
    realized: r2(realized),
    unrealized: r2(unrealized),
    dayPnl: r2(equity - day.equity),
    dayPnlPct: r2(((equity - day.equity) / day.equity) * 100),
    longValue: r2(longValue),
    shortValue: r2(shortValue),
    grossExposure: r2(gross),
    buyingPower: r2(Math.max(0, equity - gross)),
    positions: pos,
  };
}

function dayStart(equityNow) {
  const date = marketStatus().date;
  const d = getSetting('dayStart', null);
  if (d?.date === date) return d;
  const v = { date, equity: equityNow ?? config.startingCash };
  setSetting('dayStart', v);
  return v;
}

let lastEquitySnap = 0;
export function snapshotEquity() {
  if (Date.now() - lastEquitySnap < 60e3) return;
  lastEquitySnap = Date.now();
  const a = getAccount();
  db.prepare('INSERT OR REPLACE INTO equity (ts, equity, cash) VALUES (?, ?, ?)').run(Date.now(), a.equity, a.cash);
  emit('account', a);
}

export function equityHistory(sinceMs = 30 * 24 * 3600e3) {
  return db.prepare('SELECT ts, equity FROM equity WHERE ts > ? ORDER BY ts').all(Date.now() - sinceMs);
}

/** Open a position at `price`, shifting stop/target to keep the planned distances. */
function fillEntry({ symbol, side, qty, price, plannedEntry, stop, target, decisionId, orderId }) {
  const shift = plannedEntry ? price - plannedEntry : 0;
  const st = r2(stop + shift);
  const tg = target != null ? r2(target + shift) : null;
  return tx(() => {
    const cost = price * qty;
    db.prepare('UPDATE account SET cash = cash + ? WHERE id = 1').run(side === 'long' ? -cost : cost);
    const r = db
      .prepare(
        `INSERT INTO positions (symbol, side, qty, entry_price, initial_stop, stop, target, opened_at, decision_id, best_price)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(symbol, side, qty, price, st, st, tg, Date.now(), decisionId ?? null, price);
    const posId = Number(r.lastInsertRowid);
    if (orderId) {
      db.prepare("UPDATE orders SET status = 'filled', filled_at = ?, fill_price = ?, position_id = ? WHERE id = ?").run(
        Date.now(), price, posId, orderId,
      );
    } else {
      db.prepare(
        `INSERT INTO orders (symbol, action, qty, status, created_at, filled_at, fill_price, decision_id, position_id, stop, target)
         VALUES (?, ?, ?, 'filled', ?, ?, ?, ?, ?, ?, ?)`,
      ).run(symbol, side === 'long' ? 'buy' : 'short', qty, Date.now(), Date.now(), price, decisionId ?? null, posId, st, tg);
    }
    if (decisionId) db.prepare('UPDATE decisions SET executed = 1 WHERE id = ?').run(decisionId);
    return posId;
  });
}

/**
 * Submit an entry. Fills now during the regular session, otherwise queues for the next open.
 */
export async function submitEntry({ symbol, side, qty, entry, stop, target, decisionId }) {
  if (marketStatus().isOpen) {
    const price = await livePrice(symbol, 30e3);
    const posId = fillEntry({ symbol, side, qty, price, plannedEntry: entry, stop, target, decisionId });
    logEvent('trade', `${side === 'long' ? 'BOUGHT' : 'SHORTED'} ${qty} ${symbol} @ ${price}`, { posId, decisionId });
    emit('account', getAccount());
    return { status: 'filled', price, posId };
  }
  const r = db
    .prepare(
      `INSERT INTO orders (symbol, action, qty, status, created_at, decision_id, stop, target, note)
       VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
    )
    .run(symbol, side === 'long' ? 'buy' : 'short', qty, Date.now(), decisionId ?? null, stop, target, JSON.stringify({ entry }));
  logEvent('order', `Queued ${side === 'long' ? 'BUY' : 'SHORT'} ${qty} ${symbol} for the open`, { orderId: Number(r.lastInsertRowid) });
  return { status: 'pending', orderId: Number(r.lastInsertRowid) };
}

/** Fill queued orders once the market is open (skips ones whose stop was already blown through). */
export async function fillPendingOrders() {
  if (!marketStatus().isOpen) return;
  for (const o of pendingOrders()) {
    try {
      if (Date.now() - o.created_at > 4 * 24 * 3600e3) {
        db.prepare("UPDATE orders SET status = 'cancelled', note = 'expired' WHERE id = ?").run(o.id);
        continue;
      }
      if (openPositions().some((p) => p.symbol === o.symbol)) {
        db.prepare("UPDATE orders SET status = 'cancelled', note = 'already in position' WHERE id = ?").run(o.id);
        continue;
      }
      const side = o.action === 'buy' ? 'long' : 'short';
      const price = await livePrice(o.symbol, 30e3);
      const planned = JSON.parse(o.note || '{}').entry ?? price;
      const blown = side === 'long' ? price <= o.stop : price >= o.stop;
      // Gapped far beyond plan (>1.5x the stop distance away) -> setup invalid
      const tooFar = Math.abs(price - planned) > 1.5 * Math.abs(planned - o.stop);
      if (blown || tooFar) {
        db.prepare("UPDATE orders SET status = 'cancelled', note = ? WHERE id = ?").run(
          blown ? 'opened beyond stop' : 'gapped away from plan', o.id,
        );
        logEvent('order', `Cancelled queued ${o.action.toUpperCase()} ${o.symbol}: ${blown ? 'opened beyond stop' : 'gapped away from plan'} (${price})`);
        continue;
      }
      const posId = fillEntry({
        symbol: o.symbol, side, qty: o.qty, price, plannedEntry: planned, stop: o.stop, target: o.target,
        decisionId: o.decision_id, orderId: o.id,
      });
      logEvent('trade', `${side === 'long' ? 'BOUGHT' : 'SHORTED'} ${o.qty} ${o.symbol} @ ${price} (queued order)`, { posId });
    } catch (e) {
      logEvent('error', `Fill failed for ${o.symbol}: ${e.message}`);
    }
  }
}

export function closePosition(posId, price, reason) {
  const p = db.prepare('SELECT * FROM positions WHERE id = ?').get(posId);
  if (!p || p.status !== 'open') return null;
  const dir = p.side === 'long' ? 1 : -1;
  const pnl = r2((price - p.entry_price) * p.qty * dir);
  const risk = Math.abs(p.entry_price - p.initial_stop) * p.qty;
  tx(() => {
    db.prepare('UPDATE account SET cash = cash + ? WHERE id = 1').run(p.side === 'long' ? price * p.qty : -price * p.qty);
    db.prepare(
      "UPDATE positions SET status = 'closed', exit_price = ?, closed_at = ?, exit_reason = ?, pnl = ?, r_multiple = ? WHERE id = ?",
    ).run(price, Date.now(), reason, pnl, risk ? r2(pnl / risk) : null, posId);
    db.prepare(
      `INSERT INTO orders (symbol, action, qty, status, created_at, filled_at, fill_price, position_id, note)
       VALUES (?, ?, ?, 'filled', ?, ?, ?, ?, ?)`,
    ).run(p.symbol, p.side === 'long' ? 'sell' : 'cover', p.qty, Date.now(), Date.now(), price, posId, reason);
  });
  logEvent('trade', `${p.side === 'long' ? 'SOLD' : 'COVERED'} ${p.qty} ${p.symbol} @ ${price} — ${reason} — P&L ${pnl >= 0 ? '+' : ''}${pnl}`, {
    posId, pnl,
  });
  emit('account', getAccount());
  return pnl;
}

export function updateStop(posId, stop, why) {
  db.prepare('UPDATE positions SET stop = ? WHERE id = ?').run(r2(stop), posId);
  if (why) logEvent('manage', why, { posId });
}

export function resetAccount(cash = config.startingCash) {
  tx(() => {
    db.exec('DELETE FROM positions; DELETE FROM orders; DELETE FROM equity;');
    db.prepare('UPDATE account SET cash = ?, starting_cash = ?, created_at = ? WHERE id = 1').run(cash, cash, Date.now());
  });
  setSetting('dayStart', null);
  logEvent('system', `Paper account reset to $${cash.toLocaleString()}`);
}
