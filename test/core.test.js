import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rsi, sma, atr, vwap } from '../server/indicators.js';
import { marketStatus } from '../server/market/clock.js';
import { ruleScore } from '../server/agents/newsAnalyst.js';
import { scoreFiling, parseFilings } from '../server/market/sec.js';
import { earningsTiming, indexEarnings, mergeNews } from '../server/market/finnhub.js';
import { sizeTrade } from '../server/agents/risk.js';
import { trailedStop } from '../server/monitor.js';
import { sanitizePlan } from '../server/agents/technical.js';

test('indicators', () => {
  assert.equal(sma([1, 2, 3, 4], 2), 3.5);
  assert.equal(rsi(Array.from({ length: 30 }, (_, i) => i), 14), 100);
  const bars = Array.from({ length: 20 }, (_, i) => ({ h: i + 2, l: i, c: i + 1, v: 10 }));
  assert.ok(Math.abs(atr(bars, 14) - 2) < 1e-9);
  assert.equal(vwap([{ h: 2, l: 0, c: 1, v: 1 }, { h: 4, l: 2, c: 3, v: 1 }]), 2);
});

test('market clock', () => {
  // Wed 2026-12-09 10:00 ET = 15:00 UTC
  assert.equal(marketStatus(Date.UTC(2026, 11, 9, 15, 0)).session, 'regular');
  assert.equal(marketStatus(Date.UTC(2026, 11, 9, 22, 0)).session, 'post');
  assert.equal(marketStatus(Date.UTC(2026, 11, 12, 15, 0)).label, 'WEEKEND');
  assert.equal(marketStatus(Date.UTC(2026, 11, 25, 15, 0)).label, 'HOLIDAY');
});

test('news rule scoring', () => {
  const up = ruleScore('Nvidia beats earnings estimates and raises guidance');
  const down = ruleScore('Boeing shares plunge after FDA probe and guidance cut');
  assert.ok(up.sentiment > 0 && up.impact >= 3);
  assert.ok(down.sentiment < 0 && down.impact >= 3);
});

test('technician plan repair', () => {
  const snap = { price: 100, atr14: 2 };
  const bad = sanitizePlan({ bias: 'long', stop: 105, target: 90 }, snap, 'long');
  assert.ok(bad.stop < 100 && bad.target > 100 && bad.repaired);
  const ok = sanitizePlan({ bias: 'short', stop: 103, target: 94 }, snap, 'short');
  assert.equal(ok.stop, 103);
  assert.equal(ok.target, 94);
});

test('SEC filings', () => {
  assert.deepEqual(scoreFiling('8-K', '2.02,9.01'), { label: 'earnings results', sentiment: 0, impact: 4 });
  assert.equal(scoreFiling('8-K', '5.02,4.02').sentiment, -0.9);
  assert.equal(scoreFiling('8-K', '9.01'), null);
  assert.equal(scoreFiling('4', ''), null);
  const sub = { filings: { recent: {
    form: ['8-K', '4', '8-K'], items: ['1.05', '', '2.02'], accessionNumber: ['1-26-3', '1-26-2', '1-26-1'],
    acceptanceDateTime: ['2026-12-09T21:00:00.000Z', '2026-12-09T20:00:00.000Z', '2026-01-01T00:00:00.000Z'], primaryDocument: ['a.htm', 'b', 'c'],
  } } };
  const f = parseFilings('XYZ', 7, sub, Date.UTC(2026, 11, 8));
  assert.equal(f.length, 1);
  assert.equal(f[0].id, 'sec-1-26-3');
  assert.ok(f[0].link.endsWith('/7/1263/a.htm'));
});

test('Finnhub earnings timing', () => {
  const fri = Date.UTC(2027, 0, 22, 17); // Friday noon ET
  assert.equal(earningsTiming({ date: '2027-01-25', hour: 'bmo' }, fri).sessions, 1); // Monday is the next session
  assert.equal(earningsTiming({ date: '2027-01-26', hour: 'amc' }, fri).sessions, 2);
  assert.equal(earningsTiming({ date: '2027-01-22', hour: 'bmo' }, fri), null); // already out
  assert.equal(earningsTiming({ date: '2027-01-22', hour: 'amc' }, fri).sessions, 0);
  assert.equal(earningsTiming({ date: '2027-01-21', hour: '' }, fri), null);
  const m = indexEarnings([
    { symbol: 'X', date: '2027-04-01', epsActual: null }, { symbol: 'X', date: '2027-01-10', epsActual: null },
    { symbol: 'Y', date: '2027-01-10', epsActual: 1.2 },
  ]);
  assert.equal(m.get('X').date, '2027-01-10');
  assert.equal(m.has('Y'), false);
});

test('Finnhub news merge', () => {
  const n = (id, source, headline) => ({ id, source, headline, datetime: 2000, url: 'u', summary: '' });
  const rows = mergeNews([
    { symbol: 'NVDA', name: 'NVIDIA Corporation', items: [n(1, 'Benzinga', 'NVDA and AMD rally'), n(2, 'Yahoo', 'NVDA up'), n(3, 'CNBC', 'Oil slips')] },
    { symbol: 'AMD', name: 'Advanced Micro Devices, Inc.', items: [n(1, 'Benzinga', 'NVDA and AMD rally'), n(4, 'CNBC', 'Advanced robots')] },
  ], 0);
  assert.deepEqual(rows.map((r) => [r.id, r.tickers]), [['fh-1', ['NVDA', 'AMD']]]);
});

test('sizing and trailing stop', () => {
  const limits = { riskPerTradePct: 1, maxPositionPct: 20 };
  const base = { equity: 100000, buyingPower: 100000, entry: 100, limits };
  assert.deepEqual(sizeTrade({ ...base, stop: 90 }), { qty: 100, capped: false }); // $1,000 / $10
  assert.deepEqual(sizeTrade({ ...base, stop: 99 }), { qty: 200, capped: true }); // 20% cap
  assert.equal(sizeTrade({ ...base, stop: 90, cut: true }).qty, 50);
  assert.equal(sizeTrade({ ...base, stop: 90, buyingPower: 500 }).qty, 5);
  const t = { entry: 100, stop: 90, R: 10, dir: 1 };
  assert.equal(trailedStop({ ...t, best: 105 }), 90);
  assert.equal(trailedStop({ ...t, best: 110 }), 100);
  assert.equal(trailedStop({ ...t, best: 118 }), 108);
  assert.equal(trailedStop({ entry: 100, stop: 110, R: 10, dir: -1, best: 82 }), 92);
});
