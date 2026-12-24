// MONITOR: manages open positions (stops, targets, trailing, time stops) and grades past calls in hindsight.
import { db } from './db.js';
import { getSnapshot } from './market/index.js';
import { marketStatus } from './market/clock.js';
import { openPositions, closePosition, updateStop } from './broker.js';

export const MAX_HOLD_DAYS = 10;

/** At +1R: stop to breakeven. Beyond +1.5R: trail 1R behind the best price. Never loosens. */
export function trailedStop({ entry, stop, R, best, dir }) {
  const gainR = R ? ((best - entry) * dir) / R : 0;
  let next = stop;
  if (gainR >= 1 && (entry - stop) * dir > 0) next = entry;
  if (gainR >= 1.5) {
    const trail = best - dir * R;
    if ((trail - next) * dir > 0) next = trail;
  }
  return next;
}

export function managePositions() {
  if (!marketStatus().isOpen) return;
  for (const p of openPositions()) {
    const s = getSnapshot(p.symbol);
    if (!s || Date.now() - s.updatedAt > 5 * 60e3) continue;
    const px = s.price;
    const dir = p.side === 'long' ? 1 : -1;
    const R = Math.abs(p.entry_price - p.initial_stop);

    if ((px - p.stop) * dir <= 0) {
      closePosition(p.id, px, p.stop === p.initial_stop ? 'stop loss' : 'trailing stop');
      continue;
    }
    if (p.target != null && (px - p.target) * dir >= 0) {
      closePosition(p.id, px, 'target hit');
      continue;
    }
    if (Date.now() - p.opened_at > MAX_HOLD_DAYS * 24 * 3600e3) {
      closePosition(p.id, px, `time stop (${MAX_HOLD_DAYS}d)`);
      continue;
    }

    const best = dir > 0 ? Math.max(p.best_price ?? px, px) : Math.min(p.best_price ?? px, px);
    if (best !== p.best_price) db.prepare('UPDATE positions SET best_price = ? WHERE id = ?').run(best, p.id);
    const gainR = R ? ((best - p.entry_price) * dir) / R : 0;

    const newStop = trailedStop({ entry: p.entry_price, stop: p.stop, R, best, dir });
    if (newStop !== p.stop && (newStop - p.stop) * dir > 0) {
      updateStop(p.id, newStop, `${p.symbol}: stop raised to ${newStop.toFixed(2)} (${gainR.toFixed(1)}R best)`);
    }
  }
}

/** Grade passes (and trades) after a day: was the council right? */
export function gradeDecisions() {
  const rows = db
    .prepare(
      `SELECT * FROM decisions WHERE kind = 'entry' AND status = 'decided' AND outcome_json IS NULL
       AND created_at < ? AND stop IS NOT NULL LIMIT 50`,
    )
    .all(Date.now() - 24 * 3600e3);
  for (const d of rows) {
    const ctx = JSON.parse(d.context_json || '{}');
    const dir = ctx.direction === 'short' ? -1 : 1;
    let outcome;
    if (d.executed) {
      const pos = db.prepare('SELECT * FROM positions WHERE decision_id = ?').get(d.id);
      if (!pos || pos.status !== 'closed') continue; // grade when closed
      outcome = { kind: 'trade', pnl: pos.pnl, r: pos.r_multiple, sign: Math.sign(pos.pnl), verdict: pos.pnl > 0 ? 'win' : 'loss' };
    } else {
      const s = getSnapshot(d.symbol);
      if (!s) continue;
      const R = Math.abs(d.entry - d.stop);
      const r = R ? ((s.price - d.entry) * dir) / R : 0;
      const sign = r >= 0.5 ? 1 : r <= -0.5 ? -1 : 0;
      outcome = {
        kind: 'pass', r: Math.round(r * 100) / 100, sign,
        verdict: sign > 0 ? 'missed winner' : sign < 0 ? 'good pass' : 'flat',
      };
    }
    db.prepare('UPDATE decisions SET outcome_json = ? WHERE id = ?').run(JSON.stringify({ ...outcome, at: Date.now() }), d.id);
  }
  // Trades closed after a decision was graded as pass are impossible; trades still open stay ungraded.
}

/** Per-agent hit rate: an agent is right when its stance matches what the market did. */
export function agentScoreboard() {
  const rows = db
    .prepare(
      `SELECT m.agent, m.stance, d.outcome_json FROM messages m JOIN decisions d ON d.id = m.decision_id
       WHERE d.outcome_json IS NOT NULL AND m.stance != 0`,
    )
    .all();
  const board = {};
  for (const r of rows) {
    const o = JSON.parse(r.outcome_json);
    if (!o.sign) continue;
    const b = (board[r.agent] ||= { agent: r.agent, calls: 0, right: 0 });
    b.calls++;
    if (Math.sign(r.stance) === o.sign) b.right++;
  }
  return Object.values(board).map((b) => ({ ...b, hitRate: b.calls ? Math.round((b.right / b.calls) * 100) : null }));
}

export function tradeStats() {
  const closed = db.prepare("SELECT pnl, r_multiple FROM positions WHERE status = 'closed'").all();
  const wins = closed.filter((c) => c.pnl > 0);
  const losses = closed.filter((c) => c.pnl <= 0);
  const sum = (a) => a.reduce((s, x) => s + x.pnl, 0);
  return {
    trades: closed.length,
    winRate: closed.length ? Math.round((wins.length / closed.length) * 100) : null,
    avgWin: wins.length ? Math.round(sum(wins) / wins.length) : null,
    avgLoss: losses.length ? Math.round(sum(losses) / losses.length) : null,
    profitFactor: losses.length && sum(losses) ? Math.round((sum(wins) / -sum(losses)) * 100) / 100 : null,
    avgR: closed.length ? Math.round((closed.reduce((s, x) => s + (x.r_multiple || 0), 0) / closed.length) * 100) / 100 : null,
    decisions: db.prepare("SELECT COUNT(*) AS n FROM decisions WHERE kind = 'entry'").get().n,
    passes: db.prepare("SELECT COUNT(*) AS n FROM decisions WHERE kind = 'entry' AND decision = 'PASS'").get().n,
  };
}
