import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rsi, sma, atr, vwap } from '../server/indicators.js';
import { marketStatus } from '../server/market/clock.js';
import { ruleScore } from '../server/agents/newsAnalyst.js';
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
