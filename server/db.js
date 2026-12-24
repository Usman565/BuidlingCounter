import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import { applyRestore } from './backup.js';

fs.mkdirSync(config.dataDir, { recursive: true });
const FILE = process.env.DB_FILE || path.join(config.dataDir, 'terminal.db');
applyRestore(FILE);
export const db = new DatabaseSync(FILE);

db.exec(`
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS account (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  cash REAL NOT NULL,
  starting_cash REAL NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,              -- long | short
  qty INTEGER NOT NULL,
  entry_price REAL NOT NULL,
  initial_stop REAL NOT NULL,
  stop REAL NOT NULL,
  target REAL,
  opened_at INTEGER NOT NULL,
  decision_id INTEGER,
  best_price REAL,                 -- most favourable price seen (for trailing)
  status TEXT NOT NULL DEFAULT 'open',
  exit_price REAL,
  closed_at INTEGER,
  exit_reason TEXT,
  pnl REAL,
  r_multiple REAL
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol TEXT NOT NULL,
  action TEXT NOT NULL,            -- buy | sell | short | cover
  qty INTEGER NOT NULL,
  status TEXT NOT NULL,            -- pending | filled | cancelled
  created_at INTEGER NOT NULL,
  filled_at INTEGER,
  fill_price REAL,
  decision_id INTEGER,
  position_id INTEGER,
  stop REAL,
  target REAL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'entry', -- entry | exit-review
  trigger TEXT,
  status TEXT NOT NULL DEFAULT 'deliberating', -- deliberating | decided | error
  decision TEXT,                   -- LONG | SHORT | PASS | HOLD | EXIT
  confidence REAL,
  entry REAL, stop REAL, target REAL, qty INTEGER,
  executed INTEGER DEFAULT 0,
  summary TEXT,
  context_json TEXT,
  outcome_json TEXT                -- hindsight check of the call (for passes and trades)
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  decision_id INTEGER NOT NULL,
  agent TEXT NOT NULL,
  model TEXT,
  stance INTEGER,                  -- +1 for the trade, -1 against, 0 neutral
  conviction REAL,                 -- 0..10
  text TEXT,
  data_json TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_decision ON messages(decision_id);

CREATE TABLE IF NOT EXISTS news (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  publisher TEXT,
  link TEXT,
  published_at INTEGER,
  tickers_json TEXT,
  sentiment REAL,                  -- -1..1
  impact INTEGER,                  -- 1..5
  summary TEXT,
  analyzed INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_news_pub ON news(published_at);

CREATE TABLE IF NOT EXISTS equity (
  ts INTEGER PRIMARY KEY,
  equity REAL NOT NULL,
  cash REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  type TEXT NOT NULL,
  text TEXT NOT NULL,
  data_json TEXT
);
`);

const acct = db.prepare('SELECT * FROM account WHERE id = 1').get();
if (!acct) {
  db.prepare('INSERT INTO account (id, cash, starting_cash, created_at) VALUES (1, ?, ?, ?)').run(
    config.startingCash,
    config.startingCash,
    Date.now(),
  );
}

export function getSetting(key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : fallback;
}
export function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    JSON.stringify(value),
  );
}

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
