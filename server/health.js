// One honest answer to "is it still collecting?", for the phone and for an outside uptime monitor.
import path from 'node:path';
import { config } from './config.js';
import { db, getSetting, setSetting } from './db.js';
import { logEvent, emit } from './bus.js';
import { pulses } from './pulse.js';
import { dailyBackup, listBackups } from './backup.js';
import { nyParts } from './market/clock.js';
import { labHealth } from './lab/index.js';
import { readerHealth } from './lab/reader.js';

const HOUR = 3600e3;
const booted = Date.now();
const last = getSetting('health', null);
Object.assign(pulses, last?.pulses || {});
const life = { first: last?.first || booted, boots: (last?.boots || 0) + 1, wasOffFor: last?.at ? Math.max(0, booted - last.at) : 0 };
const state = { backupTry: 0, backupError: null, bad: new Set() };

/** On Railway, is the database on a volume that survives updates? null when we can't tell. */
export function onVolume(env = process.env, dir = config.dataDir) {
  if (!Object.keys(env).some((k) => k.startsWith('RAILWAY_'))) return null;
  const v = env.RAILWAY_VOLUME_MOUNT_PATH;
  return Boolean(v) && !path.relative(path.resolve(v), path.resolve(dir)).startsWith('..');
}

const source = (id, name, need, now) => {
  const p = pulses[id]; const n = (p?.fails || []).filter((t) => t > now - 864e5).length;
  if (!p) return { id, name, status: 'wait', text: 'Not used yet', at: null, fails: 0 };
  const failing = p.fail > p.ok;
  return { id, name, at: p.ok || null, fails: n, status: failing && now - (p.ok || p.since || now) > need ? 'bad' : failing ? 'warn' : now - p.ok > need ? 'bad' : 'ok', text: failing ? p.error : null };
};

export function health(now = Date.now(), { lab = labHealth(now), ai = readerHealth(now), volume = onVolume() } = {}) {
  const items = []; const add = (id, name, status, text, at = null, fails = 0) => items.push({ id, name, status, text, at, fails });
  if (lab.enabled) {
    const early = now - booted < 0.25 * HOUR;
    add('scan', 'Daily scan', lab.behind ? (lab.overdue && !early ? 'bad' : 'warn') : !lab.lastLoop && !early ? 'bad' : lab.lastLoop && now - lab.lastLoop > 1.5 * HOUR ? 'bad' : 'ok',
      lab.behind ? (lab.error || `Waiting for ${lab.expected} prices`) : lab.recorded ? `Prices saved to ${lab.recorded}` : 'Starting', lab.lastLoop);
    if (lab.missing.length) add('missing', 'Missing stocks', lab.missing.length > 5 ? 'bad' : 'warn', `No prices for ${lab.missing.slice(0, 6).join(', ')}`);
    add('jumps', 'News saving', ai.unsavedFor > HOUR ? 'bad' : 'ok', ai.unsaved ? `${ai.unsaved} still to save` : `${ai.saved} jumps saved`, ai.lastSaved);
    add('ai', 'AI reader', !ai.key ? 'off' : ai.failing ? 'bad' : ai.failedLately ? 'warn' : ai.lastRead ? 'ok' : 'wait',
      !ai.key ? 'Add OPENROUTER_API_KEY on the server' : ai.failing ? ai.error : ai.failedLately ? `${ai.failedLately} not read this week` : ai.lastRead ? null : 'Waiting for the first jump', ai.lastRead);
    add('budget', 'AI budget', ai.left < 0.1 ? 'bad' : ai.left < 1 ? 'warn' : 'ok', `$${ai.left.toFixed(2)} of $${ai.cap} left this month`);
  }
  if (config.marketData !== 'sim') {
    items.push(source('yahoo', 'Yahoo prices and news', 2 * HOUR, now), source('sec', 'SEC filings', 6 * HOUR, now));
    if (config.finnhubKey) items.push(source('finnhub', 'Finnhub', 6 * HOUR, now)); else add('finnhub', 'Finnhub', 'off', 'Add FINNHUB_API_KEY on the server');
    if (!config.secContact) add('sec_contact', 'SEC contact', 'warn', 'Add SEC_CONTACT, an email the SEC asks automated tools to give');
  }
  const b = getSetting('lastBackup', null); const dl = getSetting('lastDownload', null);
  add('storage', 'Permanent storage', volume === false ? 'bad' : 'ok', volume === false ? 'No volume at /data. Records will be lost at the next update' : volume ? 'On the Railway volume' : `Records since ${nyParts(life.first).date}`);
  add('backup', 'Daily backup', state.backupError ? 'bad' : b && now - b.at < 36 * HOUR ? 'ok' : now - booted < HOUR ? 'wait' : 'bad', state.backupError || (b ? `${listBackups().length} kept, checked` : 'First one coming'), b?.at);
  add('download', 'Your own copy', dl ? (now - dl > 8 * 24 * HOUR ? 'warn' : 'ok') : now - life.first > 24 * HOUR ? 'warn' : 'wait', dl && now - dl <= 8 * 24 * HOUR ? null : 'Download one each week, in case the server is lost', dl);
  return { ok: !items.some((i) => i.status === 'bad'), items, upSince: booted, boots: life.boots, first: life.first, wasOffFor: life.wasOffFor };
}

export function healthTick(now = Date.now()) {
  setSetting('health', { at: now, first: life.first, boots: life.boots, pulses });
  const day = nyParts(now).date;
  if (getSetting('lastBackup', null)?.day !== day && now - booted > 2 * 60e3 && now - state.backupTry > HOUR) {
    state.backupTry = now;
    try { setSetting('lastBackup', { at: now, ...dailyBackup(db, day) }); state.backupError = null; } catch (e) { state.backupError = e.message; logEvent('error', `Backup: ${e.message}`); }
  }
  const bad = new Set(health(now).items.filter((i) => i.status === 'bad').map((i) => i.id));
  const fresh = health(now).items.filter((i) => bad.has(i.id) && !state.bad.has(i.id));
  for (const i of fresh) logEvent('error', `${i.name}: ${i.text || 'stopped working'}`);
  if (fresh.length || bad.size !== state.bad.size) emit('lab', {});
  state.bad = bad;
}
