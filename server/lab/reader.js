// Record-only news reader. For every jump the rule sees, bought or not, it saves the sources and one AI reading of them.
// It never places a trade. Saved sources and readings can't be edited or deleted: the database itself refuses.
import { config } from '../config.js';
import { db } from '../db.js';
import { emit, logEvent } from '../bus.js';
import { nyParts, nextSession, prevSession, openTime } from '../market/clock.js';
import { gatherSources } from './sources.js';
import { pulse } from '../pulse.js';
import { READER, readerHash, buildPrompt, checkReading } from './reader-spec.js';

db.exec(`
CREATE TABLE IF NOT EXISTS lab_reads (
  symbol TEXT NOT NULL, date TEXT NOT NULL,
  created_at INTEGER NOT NULL, deadline INTEGER NOT NULL,
  market_json TEXT NOT NULL, sources_json TEXT NOT NULL, facts_json TEXT NOT NULL,
  status TEXT NOT NULL,              -- pending | read | no_key | capped | failed | late
  label TEXT, catalyst TEXT, reading_json TEXT,
  model TEXT, spec TEXT, analysed_at INTEGER,
  PRIMARY KEY (symbol, date)
);
CREATE TABLE IF NOT EXISTS lab_ai_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, symbol TEXT, date TEXT, cost REAL NOT NULL, ok INTEGER NOT NULL, note TEXT
);
CREATE TABLE IF NOT EXISTS lab_checks ( -- your own verdict on a reading; it never changes the reading
  symbol TEXT NOT NULL, date TEXT NOT NULL, ok INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (symbol, date)
);
CREATE TRIGGER IF NOT EXISTS lab_reads_final BEFORE UPDATE ON lab_reads WHEN OLD.status != 'pending'
  OR NEW.sources_json != OLD.sources_json OR NEW.market_json != OLD.market_json OR NEW.facts_json != OLD.facts_json OR NEW.created_at != OLD.created_at
  OR NEW.symbol != OLD.symbol OR NEW.date != OLD.date OR NEW.deadline != OLD.deadline
  BEGIN SELECT RAISE(ABORT, 'saved readings cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS lab_reads_keep BEFORE DELETE ON lab_reads BEGIN SELECT RAISE(ABORT, 'saved readings cannot be deleted'); END;
`);

export const readerKey = () => Boolean(config.openrouterKey) && process.env.LLM_DISABLED !== 'true';
const state = { busy: false, error: null, tries: new Map(), wait: 0 };
const count = () => db.prepare("SELECT COUNT(*) AS n FROM lab_reads WHERE status != 'pending'").get().n;
export const readsVersion = () => `${count()}|${db.prepare('SELECT COUNT(*) || TOTAL(cost) AS n FROM lab_ai_calls').get().n}`;
const month = (t) => nyParts(t).date.slice(0, 7);
export function spentThisMonth(now = Date.now()) {
  return db.prepare('SELECT at, cost FROM lab_ai_calls WHERE at > ?').all(now - 32 * 864e5).filter((c) => month(c.at) === month(now)).reduce((t, c) => t + c.cost, 0);
}
export const aiCostByDay = () => {
  const out = {};
  for (const c of db.prepare('SELECT at, cost FROM lab_ai_calls').all()) { const d = nyParts(c.at).date; out[d] = (out[d] || 0) + c.cost; }
  return out;
};
export const allReads = () => db.prepare("SELECT symbol, date, status, label, catalyst, spec, json_extract(facts_json, '$.insiders.buys') > 0 AS insider FROM lab_reads").all();
/** Jumps the simulated filter skips. Only a finished weak label from the current spec counts; a missing reading never does. */
export const weakJumps = (reads = allReads()) => new Set(reads.filter((r) => r.status === 'read' && r.label === 'weak' && r.spec === readerHash()).map((r) => `${r.symbol}|${r.date}`));

// The first 20 readings are for you to check by hand
const FIRST_CHECKS = 20;
const checks = () => {
  const c = db.prepare('SELECT COUNT(*) AS n, TOTAL(ok) AS ok FROM lab_checks').get();
  const next = db.prepare("SELECT r.symbol, r.date FROM lab_reads r LEFT JOIN lab_checks c ON c.symbol = r.symbol AND c.date = r.date WHERE r.status = 'read' AND c.at IS NULL ORDER BY r.analysed_at LIMIT 1").get() || null;
  return { checked: c.n, right: c.ok, next };
};
export function checkRead(symbol, date, ok, now = Date.now()) {
  if (!db.prepare("SELECT 1 FROM lab_reads WHERE symbol = ? AND date = ? AND status = 'read'").get(symbol, date)) throw new Error('No reading to check');
  db.prepare('INSERT INTO lab_checks (symbol, date, ok, at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET ok = excluded.ok, at = excluded.at').run(symbol, date, ok ? 1 : 0, now);
  emit('lab', {});
  return checks();
}

export function readerHealth(now = Date.now()) {
  const one = (sql, ...a) => db.prepare(sql).get(...a); const spent = spentThisMonth(now);
  return {
    key: readerKey(), error: state.error, failing: Boolean(state.error), cap: READER.monthlyCap, left: Math.max(0, READER.monthlyCap - spent),
    saved: one('SELECT COUNT(*) AS n FROM lab_reads').n, lastSaved: one('SELECT MAX(created_at) AS t FROM lab_reads').t, lastRead: one('SELECT MAX(analysed_at) AS t FROM lab_reads').t,
    failedLately: one("SELECT COUNT(*) AS n FROM lab_reads WHERE status IN ('failed', 'late') AND created_at > ?", now - 7 * 864e5).n,
    unsaved: state.unsaved || 0, unsavedFor: state.unsavedSince ? now - state.unsavedSince : 0,
  };
}
export function oneRead(symbol, date) {
  const r = db.prepare('SELECT * FROM lab_reads WHERE symbol = ? AND date = ?').get(symbol, date);
  if (!r) return null;
  const { sources, earlier } = JSON.parse(r.sources_json);
  return {
    symbol, date, check: db.prepare('SELECT ok FROM lab_checks WHERE symbol = ? AND date = ?').get(symbol, date)?.ok ?? null, status: r.status, label: r.label, model: r.model, spec: r.spec, recordedAt: r.created_at, analysedAt: r.analysed_at,
    market: JSON.parse(r.market_json), facts: JSON.parse(r.facts_json), reading: r.reading_json ? JSON.parse(r.reading_json) : null,
    sources: sources.map(({ text, ...s }) => s), earlier: earlier.length,
  };
}

const setFinal = (r, status) => { db.prepare("UPDATE lab_reads SET status = ? WHERE symbol = ? AND date = ? AND status = 'pending'").run(status, r.symbol, r.date); };

async function askAI(prompt) {
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${config.openrouterKey}`, 'content-type': 'application/json', 'x-title': 'Council Terminal' },
    body: JSON.stringify({
      model: READER.model, max_tokens: READER.maxOutput, reasoning: { effort: 'low' }, usage: { include: true },
      response_format: { type: 'json_schema', json_schema: { name: 'reading', strict: true, schema: READER.schema } },
      messages: [{ role: 'system', content: READER.system }, { role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(120e3),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.error) throw Object.assign(new Error(j?.error?.message || `HTTP ${res.status}`), { cost: 0 });
  const u = j.usage || {};
  const cost = Number.isFinite(u.cost) ? u.cost : (u.prompt_tokens || 0) * READER.price.in + (u.completion_tokens || 0) * READER.price.out;
  const text = j.choices?.[0]?.message?.content || '';
  try {
    return { raw: JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)), cost, model: j.model || READER.model };
  } catch {
    throw Object.assign(new Error('the answer was not readable'), { cost });
  }
}

/** jumps: [{symbol, date, over, times, result}] since the test began. deps lets the tests stand in for the network. */
export async function readerTick(jumps, now = Date.now(), { gather = gatherSources, ask = askAI, hasKey = readerKey } = {}) {
  if (state.busy) return;
  state.busy = true;
  const before = count(); const began = Date.now(); const clock = () => now + (Date.now() - began); // slow calls must not run past the bell
  try {
    // 1. Save the sources for new jumps, with or without AI
    const have = new Set(db.prepare('SELECT symbol, date FROM lab_reads').all().map((r) => `${r.symbol}|${r.date}`));
    let batch = 0;
    for (const g of jumps.filter((x) => !have.has(`${x.symbol}|${x.date}`))) {
      const deadline = openTime(nextSession(g.date));
      const late = clock() >= deadline; // the server was asleep: keep the row, but a reading now could know what happened next
      let got = { name: g.symbol, sources: [], earlier: [], facts: {}, problems: ['recorded after the next open'] };
      if (!late) {
        if (++batch > 8) continue; // a busy day would use up Finnhub's calls per minute: the rest go next minute
        try { got = await gather(g.symbol, g.date, openTime(prevSession(g.date)), now); } catch (e) { got.problems = [e.message]; }
        const key = `src|${g.symbol}|${g.date}`; const n = (state.tries.get(key) || 0) + 1; state.tries.set(key, n);
        if (got.problems.length && n < 4 && now + 10 * 60e3 < deadline) continue; // a feed failed: try again in a minute
      }
      db.prepare('INSERT OR IGNORE INTO lab_reads (symbol, date, created_at, deadline, market_json, sources_json, facts_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        g.symbol, g.date, now, deadline, JSON.stringify({ date: g.date, name: got.name, over: g.over, times: g.times, result: g.result }),
        JSON.stringify({ sources: got.sources, earlier: got.earlier, problems: got.problems }), JSON.stringify(got.facts), late ? 'late' : 'pending');
    }
    // 2. One AI reading each, only before the next open
    for (const r of db.prepare("SELECT * FROM lab_reads WHERE status = 'pending' ORDER BY date, symbol").all()) {
      const key = `ai|${r.symbol}|${r.date}`; const over = clock() >= r.deadline - 2 * 60e3; // a call can take two minutes
      const room = spentThisMonth(now) + READER.reservePerCall <= READER.monthlyCap;
      if (over || (state.tries.get(key) || 0) >= 3) { setFinal(r, !hasKey() ? 'no_key' : !room ? 'capped' : 'failed'); continue; }
      if (!hasKey() || !room || now < state.wait) continue; // stays pending until the open in case that changes
      const market = JSON.parse(r.market_json); const { sources, earlier } = JSON.parse(r.sources_json);
      // Counted at the full reserve before asking, so a crash mid-call can never hide spending from the cap
      const call = db.prepare('INSERT INTO lab_ai_calls (at, symbol, date, cost, ok, note) VALUES (?, ?, ?, ?, 0, ?)').run(now, r.symbol, r.date, READER.reservePerCall, 'started').lastInsertRowid;
      const settle = (cost, ok, note) => db.prepare('UPDATE lab_ai_calls SET cost = ?, ok = ?, note = ? WHERE id = ?').run(cost, ok, note, call);
      let paid = null;
      try {
        const a = await ask(buildPrompt({ symbol: r.symbol, name: market.name, market, facts: JSON.parse(r.facts_json), sources, earlier }));
        paid = a.cost; const reading = checkReading(a.raw, sources);
        settle(a.cost, 1, null); pulse('ai');
        db.prepare("UPDATE lab_reads SET status = 'read', label = ?, catalyst = ?, reading_json = ?, model = ?, spec = ?, analysed_at = ? WHERE symbol = ? AND date = ? AND status = 'pending'")
          .run(reading.label, reading.catalyst, JSON.stringify(reading), a.model, readerHash(), clock(), r.symbol, r.date);
        state.error = null; state.wait = 0;
      } catch (e) {
        // A timeout may still be billed, so an unknown cost counts at the full reserve
        const cost = e.cost ?? paid ?? READER.reservePerCall;
        settle(cost, 0, e.message.slice(0, 200)); pulse('ai', e.message);
        state.error = e.message;
        if (cost > 0) state.tries.set(key, (state.tries.get(key) || 0) + 1); else state.wait = now + 10 * 60e3; // refused outright: free, so just wait
        logEvent('error', `News reader on ${r.symbol}: ${e.message}`);
      }
    }
  } finally {
    state.busy = false;
    const kept = new Set(db.prepare('SELECT symbol, date FROM lab_reads').all().map((r) => `${r.symbol}|${r.date}`));
    state.unsaved = jumps.filter((g) => !kept.has(`${g.symbol}|${g.date}`)).length;
    state.unsavedSince = state.unsaved ? state.unsavedSince || now : 0;
    if (count() !== before) emit('lab', {});
  }
}

const mean = (a) => (a.length ? a.reduce((p, q) => p + q, 0) / a.length : null);
/** 95% range for strong minus weak. Whole 20-session blocks are redrawn, because jumps close in time move together. */
export function gapRange(rows, rand) {
  const blocks = new Map(); for (const r of rows) { const k = Math.floor(r.i / READER.review.holdSessions); if (!blocks.has(k)) blocks.set(k, []); blocks.get(k).push(r); }
  const B = [...blocks.values()]; if (B.length < 5) return null;
  const out = [];
  for (let k = 0; k < 1000; k++) {
    let a = 0, n = 0, b = 0, m = 0;
    for (let j = 0; j < B.length; j++) for (const r of B[Math.floor(rand(`${k}|${j}`) * B.length)]) { if (r.label === 'strong') { a += r.x; n++; } else if (r.label === 'weak') { b += r.x; m++; } }
    if (n && m) out.push(a / n - b / m);
  }
  if (out.length < 900) return null;
  out.sort((p, q) => p - q); return [out[Math.floor(out.length * 0.025)], out[Math.floor(out.length * 0.975)]];
}

/** The research board. log: every jump with its 20-session result; rule and filtered: finished account curves. */
export function readerBoard({ log, rule, filtered, rand, now = Date.now() }) {
  const spec = readerHash(); const reads = new Map(allReads().map((r) => [`${r.symbol}|${r.date}`, r]));
  const rows = log.map((g) => ({ ...reads.get(`${g.symbol}|${g.date}`), i: g.i, finished: g.finished, x: g.ret - g.spy })).filter((r) => r.status);
  const judged = rows.filter((r) => r.status === 'read' && r.spec === spec && r.label !== 'insufficient'); const done = judged.filter((r) => r.finished);
  const tally = (all, f) => ({ n: all.length, finished: f.length, vsSpy: mean(f.map((r) => r.x)), wins: f.length ? f.filter((r) => r.x > 0).length / f.length : null });
  const group = (k, v) => { const all = rows.filter((r) => r.status === 'read' && r.spec === spec && r[k] === v); const f = all.filter((r) => r.finished); return { name: v, ...tally(all, f) }; };
  const labels = ['strong', 'neutral', 'weak', 'insufficient'].map((l) => group('label', l)); const by = Object.fromEntries(labels.map((l) => [l.name, l]));
  const gap = by.strong.finished && by.weak.finished ? by.strong.vsSpy - by.weak.vsSpy : null; const range = gap == null ? null : gapRange(done, rand);
  const drop = (c) => { let p = c[0], d = 0; for (const v of c) { p = Math.max(p, v); d = Math.min(d, v / p - 1); } return d; };
  const missed = {}; for (const r of rows) if (!['read', 'pending'].includes(r.status)) missed[r.status] = (missed[r.status] || 0) + 1;
  const a = rule.at(-1); const b = filtered.at(-1);
  const buyers = rows.filter((r) => r.insider); const { checked, right, next } = checks();
  const firstRead = Math.min(...rows.filter((r) => r.status === 'read').map((r) => r.i)); const due = rows.filter((r) => r.i >= firstRead && r.status !== 'pending');
  return {
    key: readerKey(), error: state.error, spec, model: READER.model, spent: spentThisMonth(now), cap: READER.monthlyCap,
    recorded: rows.length, read: rows.filter((r) => r.status === 'read').length, waiting: rows.filter((r) => r.status === 'pending').length, missed,
    judged: done.length, needed: READER.review.finished, labels,
    catalysts: [...new Set(rows.filter((r) => r.catalyst && r.spec === spec).map((r) => r.catalyst))].map((c) => group('catalyst', c)).sort((p, q) => q.n - p.n),
    insiders: tally(buyers, buyers.filter((r) => r.finished)), // from Finnhub's data, not the AI's opinion
    coverage: due.length ? due.filter((r) => r.status === 'read').length / due.length : null, // unread jumps are bought like any other, so gaps only dilute the comparison
    checks: { checked, right, next, of: FIRST_CHECKS },
    tests: {
      sorts: { gap, range, ok: range ? range[0] > 0 : null }, // strong ahead of weak by more than luck explains
      beatsSpy: { value: by.strong.vsSpy, ok: by.strong.finished ? by.strong.vsSpy > 0 : null },
      improves: { rule: a, filtered: b, ruleDrop: drop(rule), filteredDrop: drop(filtered), ok: judged.length && a !== b ? b > a : null },
    },
  };
}
