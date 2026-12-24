import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-'));
const { db } = await import('../server/db.js');
const { readerTick, oneRead, spentThisMonth, readerBoard, gapRange } = await import('../server/lab/reader.js');
const { checkReading, READER, readerHash } = await import('../server/lab/reader-spec.js');
const { mergeStories } = await import('../server/lab/sources.js');
const { openTime } = await import('../server/market/clock.js');
const { RULE, alignBars, replay, rand } = await import('../server/lab/rule.js');

const jump = (symbol, date = '2026-12-21') => ({ symbol, date, over: 0.06, times: 3, result: 'taken' });
const evening = Date.parse('2026-12-21T21:30:00Z');
const src = [{ title: 'Acme raises outlook', publisher: 'SEC filing', link: 'https://x', publishedAt: evening - 1e6, text: 'Acme now expects full-year profit of $5 a share, up from $4.' }];
const gather = async (s) => ({ name: s, sources: src, earlier: [], facts: {}, problems: [] });
const answer = (o = {}) => ({ label: 'strong', catalyst: 'raised_outlook', reason: 'Raised its outlook.', materiality: 'high', novelty: 'new', red_flags: [], evidence: [{ source: 1, quote: 'Acme now expects full-year profit of $5 a share' }], uncertainty: 'None.', ...o });
const ask = (o, cost = 0.02) => async () => ({ raw: answer(o), cost, model: 'm' });
const yes = () => true;

test('opening bell in winter and summer', () => {
  assert.equal(new Date(openTime('2026-12-22')).toISOString(), '2026-12-22T14:30:00.000Z');
  assert.equal(new Date(openTime('2026-07-22')).toISOString(), '2026-07-22T13:30:00.000Z');
});

test('a made-up quote cannot support a strong label', () => {
  assert.equal(checkReading(answer(), src).label, 'strong');
  const bad = checkReading(answer({ evidence: [{ source: 1, quote: 'profit will triple next year' }] }), src);
  assert.deepEqual([bad.label, bad.aiLabel], ['insufficient', 'strong']);
  assert.throws(() => checkReading({ label: 'buy' }, src));
});

test('reads before the open, then the record is locked', async () => {
  await readerTick([jump('AAA')], evening, { gather, ask: ask(), hasKey: yes });
  const r = oneRead('AAA', '2026-12-21');
  assert.deepEqual([r.status, r.label, r.reading.backed], ['read', 'strong', true]);
  assert.throws(() => db.prepare("UPDATE lab_reads SET label = 'weak' WHERE symbol = 'AAA'").run(), /cannot be changed/);
  assert.throws(() => db.prepare('DELETE FROM lab_reads').run(), /cannot be deleted/);
});

test('without a key the sources are still saved, and nothing is read after the open', async () => {
  let asked = 0; const spy = async () => { asked++; return { raw: answer(), cost: 0, model: 'm' }; };
  await readerTick([jump('BBB')], evening, { gather, ask: spy, hasKey: () => false });
  assert.equal(oneRead('BBB', '2026-12-21').status, 'pending');
  assert.equal(oneRead('BBB', '2026-12-21').sources.length, 1);
  await readerTick([jump('BBB'), jump('CCC')], openTime('2026-12-22') + 1, { gather, ask: spy, hasKey: yes });
  assert.equal(oneRead('BBB', '2026-12-21').status, 'failed'); // key arrived too late
  assert.equal(oneRead('CCC', '2026-12-21').status, 'late');
  assert.equal(asked, 0);
});

test('the monthly cap stops calls but not recording', async () => {
  const t = Date.parse('2027-02-03T21:30:00Z');
  await readerTick([jump('DDD', '2027-02-03')], t, { gather, ask: ask({}, 4.95), hasKey: yes });
  let asked = 0;
  await readerTick([jump('EEE', '2027-02-03')], t + 6e4, { gather, ask: async () => { asked++; }, hasKey: yes });
  assert.equal(asked, 0);
  assert.equal(oneRead('EEE', '2027-02-03').status, 'pending');
  assert.ok(spentThisMonth(t) > 4.9 && spentThisMonth(t + 30 * 864e5) === 0);
  await readerTick([], openTime('2027-02-04'), { gather, hasKey: yes });
  assert.equal(oneRead('EEE', '2027-02-03').status, 'capped');
});

test('failed calls stop after three tries and are paid for', async () => {
  const t = Date.parse('2027-03-03T21:30:00Z'); let asked = 0;
  const bad = async () => { asked++; throw Object.assign(new Error('unreadable'), { cost: 0.03 }); };
  for (let k = 0; k < 5; k++) await readerTick([jump('FFF', '2027-03-03')], t + k * 6e4, { gather, ask: bad, hasKey: yes });
  assert.equal(asked, 3);
  assert.equal(oneRead('FFF', '2027-03-03').status, 'failed');
  assert.ok(Math.abs(spentThisMonth(t) - 0.09) < 1e-9);
});

test('nothing published later gets in, and duplicates merge', () => {
  const n = (title, at, text = '') => ({ title, publishedAt: at, text });
  const m = mergeStories([n('Acme soars', 50), n('Acme soars', 60, 'long text'), n('Acme tomorrow', 200), n('Acme before', 5), n('Other firm rises', 50)], { symbol: 'ACM', name: 'Acme Inc.', since: 10, now: 100 });
  assert.deepEqual(m.fresh.map((x) => [x.title, x.text, x.publishedAt]), [['Acme soars', 'long text', 50]]);
  assert.deepEqual(m.earlier.map((x) => x.title), ['Acme before']);
});

test('a crash in the middle of a call still counts against the cap', async () => {
  const t = Date.parse('2027-05-05T21:30:00Z'); let seen;
  await readerTick([jump('GGG', '2027-05-05')], t, { gather, ask: async () => { seen = spentThisMonth(t); return { raw: answer(), cost: 0.02, model: 'm' }; }, hasKey: yes });
  assert.ok(Math.abs(seen - READER.reservePerCall) < 1e-9); assert.ok(Math.abs(spentThisMonth(t) - 0.02) < 1e-9);
});

test('a busy day is saved in batches', async () => {
  const many = Array.from({ length: 12 }, (_, k) => jump(`M${k}`, '2027-04-07')); const t = Date.parse('2027-04-07T21:30:00Z');
  const saved = () => many.filter((g) => oneRead(g.symbol, g.date)).length;
  await readerTick(many, t, { gather, ask: ask(), hasKey: yes }); assert.equal(saved(), 8);
  await readerTick(many, t + 6e4, { gather, ask: ask(), hasKey: yes }); assert.equal(saved(), 12);
});

test('the filtered account skips weak jumps and pays for the AI; the real one is untouched', () => {
  const rule = { ...RULE, list: ['AAA'], costPerSide: 0 }; const N = 60;
  const dates = Array.from({ length: N }, (_, i) => new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10));
  const flat = () => dates.map(() => ({ o: 100, c: 100, v: 1000 })); const b = { SPY: flat(), QQQ: flat(), AAA: flat() };
  for (let k = 30; k < N; k++) b.AAA[k] = { o: k === 30 ? 100 : 110, c: 110, v: k === 30 ? 3000 : 1000 }; for (let k = 40; k < N; k++) b.AAA[k] = { o: 55, c: 55, v: 1000 };
  const X = alignBars(dates, (s, d) => b[s][dates.indexOf(d)], Object.keys(b)); const o = { X, dates, start: 25, nextSession: () => '2026-03-02', rule, twins: false };
  const plain = replay(o); const cut = replay({ ...o, skip: (s, d) => d === dates[30], fee: (i) => (i === 31 ? 2 : 0) });
  assert.ok(Math.abs(plain.main.curve.at(-1) - 14250) < 1e-6);
  assert.ok(Math.abs(cut.main.curve.at(-1) - 14998) < 1e-6);
  assert.deepEqual(replay(o).main.curve, plain.main.curve);
});

test('the review questions', () => {
  const rows = Array.from({ length: 200 }, (_, k) => ({ i: k, label: k % 2 ? 'strong' : 'weak', x: k % 2 ? 0.02 : -0.02 }));
  const [lo, hi] = gapRange(rows, rand); assert.ok(lo > 0.03 && hi < 0.05);
  assert.equal(gapRange(rows.slice(0, 40), rand), null); // too few independent periods
  const log = [{ symbol: 'AAA', date: '2026-12-21', i: 1, finished: true, ret: 0.05, spy: 0.01 }];
  const B = readerBoard({ log, rule: [1, 1], filtered: [1, 1], rand, now: evening });
  assert.equal(B.judged, 1); assert.equal(B.tests.beatsSpy.ok, true); assert.equal(B.tests.sorts.ok, null); assert.equal(B.tests.improves.ok, null);
});

test('the reader spec is locked', () => {
  assert.equal(READER.monthlyCap, 5);
  assert.equal(readerHash(), 'a6849eb5f560'); // changing the spec starts a separate set of readings
});
