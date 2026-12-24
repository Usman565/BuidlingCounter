// Daily checked copies of the database, a download, and a restore that is checked before it replaces anything.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

const DIR = path.join(config.dataDir, 'backups');
const PENDING = path.join(config.dataDir, 'restore.db');
const KEEP = 14;
const NAME = /^terminal-\d{4}-\d{2}-\d{2}\.db\.gz$/;

/** Open a copy and prove it is whole and really ours. Returns what it holds. */
export function inspect(file) {
  const d = new DatabaseSync(file, { readOnly: true });
  try {
    if (d.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('the copy is damaged');
    const has = (t) => d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
    for (const t of ['settings', 'lab_bars', 'lab_reads', 'lab_ai_calls']) if (!has(t)) throw new Error('this is not a Council Terminal backup');
    const n = (t) => d.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    return { prices: n('lab_bars'), jumps: n('lab_reads'), lastDay: d.prepare('SELECT MAX(date) AS d FROM lab_bars').get().d };
  } finally { d.close(); }
}

function copyTo(db, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.rmSync(file, { force: true });
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const got = inspect(file); const want = db.prepare('SELECT (SELECT COUNT(*) FROM lab_bars) AS prices, (SELECT COUNT(*) FROM lab_reads) AS jumps').get();
  if (got.prices !== want.prices || got.jumps !== want.jumps) throw new Error('the copy is missing records');
  return got;
}

/** A compressed, checked copy of the live database. */
export function snapshot(db) {
  const tmp = path.join(DIR, `tmp-${process.pid}.db`);
  try { const info = copyTo(db, tmp); return { info, gz: zlib.gzipSync(fs.readFileSync(tmp)) }; } finally { fs.rmSync(tmp, { force: true }); }
}

export const listBackups = () => (fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => NAME.test(f)).sort().reverse() : []);

export function dailyBackup(db, day) {
  const file = path.join(DIR, `terminal-${day}.db.gz`);
  const { info, gz } = snapshot(db);
  fs.writeFileSync(`${file}.part`, gz); fs.renameSync(`${file}.part`, file); // never leaves half a backup under a real name
  for (const old of listBackups().slice(KEEP)) fs.rmSync(path.join(DIR, old), { force: true });
  return { day, bytes: gz.length, ...info };
}

/** Check an uploaded backup and set it aside. It takes over at the next start. */
export function stageRestore(buf) {
  const raw = buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf, { maxOutputLength: 2e9 }) : buf;
  if (raw.subarray(0, 15).toString() !== 'SQLite format 3') throw new Error('this is not a Council Terminal backup');
  const tmp = `${PENDING}.part`;
  fs.writeFileSync(tmp, raw);
  try { const info = inspect(tmp); fs.renameSync(tmp, PENDING); return info; } finally { for (const s of ['', '-wal', '-shm']) fs.rmSync(tmp + s, { force: true }); }
}

/** Runs before the database opens. The replaced database is kept, not deleted. */
export function applyRestore(file) {
  if (!fs.existsSync(PENDING)) return;
  if (fs.existsSync(file)) {
    const old = new DatabaseSync(file); old.exec('PRAGMA wal_checkpoint(TRUNCATE)'); old.close(); // folds recent writes into the main file
    fs.mkdirSync(DIR, { recursive: true });
    fs.renameSync(file, path.join(DIR, `replaced-${new Date().toISOString().replace(/[:.]/g, '-')}.db`));
  }
  for (const s of ['-wal', '-shm']) fs.rmSync(file + s, { force: true });
  fs.renameSync(PENDING, file);
}
