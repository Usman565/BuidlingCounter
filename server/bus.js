import { EventEmitter } from 'node:events';
import { db } from './db.js';

export const bus = new EventEmitter();
bus.setMaxListeners(100);

/** Push a live update to every connected phone (Server-Sent Events). */
export function emit(type, data) {
  bus.emit('push', { type, data, ts: Date.now() });
}

/** Record something in the activity log and push it live. */
export function logEvent(type, text, data = null) {
  const ts = Date.now();
  const r = db
    .prepare('INSERT INTO events (ts, type, text, data_json) VALUES (?, ?, ?, ?)')
    .run(ts, type, text, data ? JSON.stringify(data) : null);
  const ev = { id: Number(r.lastInsertRowid), ts, type, text, data };
  emit('event', ev);
  console.log(`[${new Date(ts).toISOString()}] ${type}: ${text}`);
  return ev;
}
