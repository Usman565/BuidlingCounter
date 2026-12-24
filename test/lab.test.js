import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RULE, alignBars, replay, scanDay, ruleHash } from '../server/lab/rule.js';
import { nextSession, prevSession, lastFinishedSession, lastOpenedSession } from '../server/market/clock.js';

const rule = { ...RULE, list: ['AAA', 'BBB', 'CCC'], startingCash: 100000, costPerSide: 0, randomPickers: 20 };
const N = 60;
const dates = Array.from({ length: N }, (_, i) => new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10));
const flat = () => dates.map(() => ({ o: 100, c: 100, v: 1000, div: 0, split: 1 }));
const world = (edit) => {
  const b = { SPY: flat(), QQQ: flat(), AAA: flat(), BBB: flat(), CCC: flat() }; edit?.(b);
  return { b, X: alignBars(dates, (s, d) => b[s][dates.indexOf(d)], Object.keys(b)) };
};
const go = (X, o = {}) => replay({ X, dates, start: 25, nextSession: () => '2026-03-02', rule, ...o });
const jumpAt = (b, s, i, v = 3000) => { for (let k = i; k < N; k++) b[s][k] = { ...b[s][k], o: k === i ? 100 : 110, c: 110 }; b[s][i].v = v; };

test('buys at the next open, holds 20 sessions, sells at the open after', () => {
  const { X } = world((b) => { jumpAt(b, 'AAA', 30); b.AAA[31].o = 112; b.AAA[51].o = 121; });
  const r = go(X); const t = r.trades[0];
  assert.deepEqual([t.symbol, t.inDate, t.outDate, t.inPrice, t.outPrice], ['AAA', dates[31], dates[51], 112, 121]);
  assert.ok(Math.abs(r.main.curve.at(-1) - 100000 * (1 + 0.1 * (121 / 112 - 1))) < 1e-6);
  assert.equal(go(world().X).main.curve.at(-1), 100000);
});

test('a jump on normal volume is skipped but still tracked', () => {
  const { X } = world((b) => { jumpAt(b, 'AAA', 30, 1500); b.AAA[51].o = 121; });
  const r = go(X);
  assert.equal(r.trades.length, 0);
  assert.equal(r.log[0].result, 'volume');
  assert.ok(r.log[0].finished && Math.abs(r.log[0].ret - 0.1) < 1e-9);
});

test('signals before the start date are ignored, and later prices cannot change earlier days', () => {
  assert.equal(go(world((b) => jumpAt(b, 'AAA', 24)).X).trades.length, 0);
  const a = go(world((b) => jumpAt(b, 'AAA', 30)).X); const c = go(world((b) => { jumpAt(b, 'AAA', 30); b.AAA[45].c = 500; jumpAt(b, 'BBB', 45); }).X);
  assert.deepEqual(a.main.curve.slice(0, 18), c.main.curve.slice(0, 18));
});

test('splits and dividends do not create fake gains, losses or signals', () => {
  const split = world((b) => { for (let k = 35; k < N; k++) b.AAA[k] = { o: 10, c: 10, v: 10000, div: 0, split: k === 35 ? 10 : 1 }; });
  assert.deepEqual(scanDay(split.X, 35, rule), { signals: [], lowVolume: [] });
  const held = world((b) => { jumpAt(b, 'AAA', 30); for (let k = 35; k < N; k++) b.AAA[k] = { o: 11, c: 11, v: 10000, div: 0, split: k === 35 ? 10 : 1 }; });
  assert.ok(Math.abs(go(held.X).main.curve.at(-1) - 100000) < 1e-6);
  const div = world((b) => { for (let k = 40; k < N; k++) b.SPY[k] = { ...b.SPY[k], o: 98, c: 98, div: k === 40 ? 2 : 0 }; });
  assert.ok(Math.abs(go(div.X).spy.curve.at(-1) - 100000) < 1e-6);
});

test('an unfinished live day is shown but makes no decisions', () => {
  const { X } = world((b) => jumpAt(b, 'AAA', N - 1));
  const r = go(X, { done: N - 1 });
  assert.equal(r.log.length, 0);
  assert.equal(r.next, null);
});

test('full slots, random pickers and the rule lock', () => {
  const r = go(world((b) => { jumpAt(b, 'AAA', 30); jumpAt(b, 'BBB', 30); }).X, { rule: { ...rule, slots: 1 } });
  assert.deepEqual(r.log.map((g) => g.result).sort(), ['full', 'taken']);
  const x = go(world((b) => jumpAt(b, 'AAA', 30)).X); const y = go(world((b) => jumpAt(b, 'AAA', 30)).X);
  assert.deepEqual(x.random, y.random);
  assert.notEqual(ruleHash({ ...RULE, slots: 9 }), ruleHash());
  // If this fails, the locked rule was changed: the live test will restart as a new attempt.
  assert.equal(ruleHash(), '77f34edcb676');
});

test('session calendar', () => {
  assert.equal(nextSession('2026-12-24'), '2026-12-28'); // Christmas, then a weekend
  assert.equal(prevSession('2026-12-28'), '2026-12-24');
  assert.equal(lastFinishedSession(Date.UTC(2026, 11, 24, 18, 10)), '2026-12-23'); // half day, 1:10pm ET
  assert.equal(lastFinishedSession(Date.UTC(2026, 11, 24, 18, 25)), '2026-12-24');
  assert.equal(lastOpenedSession(Date.UTC(2026, 11, 24, 1, 50)), '2026-12-23'); // 8:50pm ET, long after the close
  assert.equal(lastOpenedSession(Date.UTC(2026, 11, 24, 14, 29)), '2026-12-23'); // a minute before the bell
  assert.equal(lastOpenedSession(Date.UTC(2026, 11, 24, 14, 30)), '2026-12-24');
  assert.equal(lastFinishedSession(Date.UTC(2026, 11, 26, 18, 0)), '2026-12-24');
});
