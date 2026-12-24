import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'health-'));
process.env.DATA_DIR = dir;
const { db } = await import('../server/db.js');
await import('../server/lab/index.js');
const { dailyBackup, listBackups, stageRestore, snapshot } = await import('../server/backup.js');
const { health, onVolume } = await import('../server/health.js');
const { weakJumps, readerBoard } = await import('../server/lab/reader.js');
const { readerHash } = await import('../server/lab/reader-spec.js');
const { pulses } = await import('../server/pulse.js');
const { secGet } = await import('../server/market/sec.js');
const { rand } = await import('../server/lab/rule.js');

const bar = (s, d) => db.prepare('INSERT OR IGNORE INTO lab_bars VALUES (?, ?, 1, 1, 1, 0, 1)').run(s, d);
const read = (s, status, label, spec = readerHash()) => db.prepare(`INSERT INTO lab_reads (symbol, date, created_at, deadline, market_json, sources_json, facts_json, status, label, spec)
  VALUES (?, '2026-12-21', 1, 2, '{}', '{"sources":[],"earlier":[]}', '{"insiders":{"buys":2}}', ?, ?, ?)`).run(s, status, label, spec);

test('a backup can be restored, and later records are set aside, not lost', () => {
  bar('SPY', '2026-12-21'); read('AAA', 'read', 'weak');
  const b = dailyBackup(db, '2026-12-21');
  assert.deepEqual([b.prices, b.jumps, b.lastDay], [1, 1, '2026-12-21']);
  bar('SPY', '2026-12-22');
  const gz = fs.readFileSync(path.join(dir, 'backups', listBackups()[0]));
  // Restore into a second data folder through a real, separate start of the app
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-'));
  fs.writeFileSync(path.join(other, 'restore.db'), zlib.gunzipSync(gz)); fs.writeFileSync(path.join(other, 'terminal.db'), snapshotRaw());
  const out = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `const { db } = await import('${path.resolve('server/db.js')}');
    let locked = false; try { db.exec("UPDATE lab_reads SET label = 'strong'"); } catch { locked = true; }
    console.log(JSON.stringify([db.prepare('SELECT MAX(date) AS d FROM lab_bars').get().d, db.prepare('SELECT label FROM lab_reads').get().label, locked]));`],
  { env: { ...process.env, DATA_DIR: other }, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out.stdout), ['2026-12-21', 'weak', true], out.stderr);
  assert.equal(fs.readdirSync(path.join(other, 'backups')).filter((f) => f.startsWith('replaced-')).length, 1);
  assert.equal(fs.existsSync(path.join(other, 'restore.db')), false);
});
const snapshotRaw = () => zlib.gunzipSync(snapshot(db).gz);

test('a wrong or damaged file is refused', () => {
  assert.throws(() => stageRestore(Buffer.from('hello')), /not a Council Terminal backup/);
  const raw = snapshotRaw(); assert.throws(() => stageRestore(raw.subarray(0, raw.length / 2)));
  assert.equal(fs.existsSync(path.join(dir, 'restore.db')), false);
});

test('only 14 daily copies are kept', () => {
  for (let d = 1; d <= 20; d++) dailyBackup(db, `2027-01-${String(d).padStart(2, '0')}`);
  assert.equal(listBackups().length, 14); assert.match(listBackups()[0], /2027-01-20/);
});

test('knows whether Railway storage is permanent', () => {
  assert.equal(onVolume({}, '/data'), null);
  assert.equal(onVolume({ RAILWAY_PROJECT_ID: 'x' }, '/data'), false);
  assert.equal(onVolume({ RAILWAY_PROJECT_ID: 'x', RAILWAY_VOLUME_MOUNT_PATH: '/data' }, '/data'), true);
  assert.equal(onVolume({ RAILWAY_PROJECT_ID: 'x', RAILWAY_VOLUME_MOUNT_PATH: '/other' }, '/data'), false);
});

test('health turns bad when collecting stops', () => {
  const now = Date.now();
  const lab = { enabled: true, recorded: '2026-12-22', expected: '2026-12-22', behind: false, overdue: false, missing: [], lastLoop: now, error: null };
  const ai = { key: true, failing: false, failedLately: 0, saved: 1, unsaved: 0, unsavedFor: 0, left: 5, cap: 5, lastRead: now };
  for (const k of ['yahoo', 'sec', 'finnhub']) pulses[k] = { ok: now, fail: 0, error: null, fails: [] };
  const at = (o = {}) => health(now + (o.later || 0), { lab: { ...lab, ...o.lab }, ai: { ...ai, ...o.ai }, volume: o.volume ?? true });
  const status = (h, id) => h.items.find((i) => i.id === id).status;
  assert.equal(at().ok, true);
  assert.equal(status(at({ later: 2 * 3600e3 }), 'scan'), 'bad'); // the loop hasn't run for two hours
  assert.equal(at({ volume: false }).ok, false);
  assert.equal(status(at({ ai: { failing: true, error: 'x' } }), 'ai'), 'bad');
  assert.equal(status(at({ ai: { key: false } }), 'ai'), 'off');
  assert.equal(status(at({ ai: { unsaved: 2, unsavedFor: 2 * 3600e3 } }), 'jumps'), 'bad');
  pulses.yahoo = { ok: now - 3 * 3600e3, fail: now, error: 'HTTP 429', fails: [now] };
  assert.equal(status(at(), 'yahoo'), 'bad');
  pulses.yahoo = { ok: 0, since: now, fail: now, error: 'HTTP 429', fails: [now] }; // a fresh start that hits a limit is not an outage
  assert.equal(status(at(), 'yahoo'), 'warn');
});

test('missing or outdated readings never change the filtered account', () => {
  for (const [k, st] of ['no_key', 'capped', 'failed', 'late', 'pending'].entries()) read(`X${k}`, st, null);
  read('OLD', 'read', 'weak', 'old-spec');
  assert.deepEqual([...weakJumps()], ['AAA|2026-12-21']);
  const log = ['AAA', 'X0', 'X1', 'X2', 'X3', 'X4'].map((symbol) => ({ symbol, date: '2026-12-21', i: 1, finished: true, ret: 0.05, spy: 0.01 }));
  const B = readerBoard({ log, rule: [1], filtered: [1], rand });
  assert.equal(B.judged, 1); assert.equal(B.coverage, 1 / 5);
  assert.equal(B.labels.find((l) => l.name === 'weak').wins, 1); assert.equal(B.insiders.n, 6);
});

test('SEC requests are spaced out across the whole app', async () => {
  const real = globalThis.fetch; const at = [];
  globalThis.fetch = async () => { at.push(Date.now()); return new Response('{}'); };
  await Promise.all(Array.from({ length: 5 }, () => secGet('https://data.sec.gov/x'))); globalThis.fetch = real;
  assert.ok(at.at(-1) - at[0] >= 780, `${at.at(-1) - at[0]}`);
});
