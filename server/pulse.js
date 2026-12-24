// Remembers when each data source last worked. Kept in memory here; health.js saves it every minute.
export const pulses = {};
export function pulse(name, error = null) {
  const p = (pulses[name] ||= { ok: 0, fail: 0, error: null, fails: [] });
  if (!error) { p.ok = Date.now(); p.error = null; return; }
  if (!(p.fail > p.ok)) p.since = Date.now(); // when this run of failures began
  p.fail = Date.now(); p.error = String(error).slice(0, 160);
  p.fails = p.fails.filter((t) => t > Date.now() - 864e5).slice(-499); p.fails.push(Date.now());
}
/** Wrap a request so its result is remembered. */
export async function pulsed(name, fn) {
  try { const r = await fn(); pulse(name); return r; } catch (e) { pulse(name, e.message); throw e; }
}
