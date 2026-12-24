import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { db, setSetting } from './db.js';
import { bus, logEvent } from './bus.js';
import { allSnapshots, getSnapshot, refreshSymbol, getMovers } from './market/index.js';
import { marketStatus } from './market/clock.js';
import { latestNews } from './news.js';
import { runScans, SCAN_LIST } from './scanner.js';
import { getAccount, closedPositions, closePosition, resetAccount, equityHistory, pendingOrders } from './broker.js';
import { rosterView } from './agents/roster.js';
import { riskLimits } from './agents/risk.js';
import { convene, councilBusy } from './agents/council.js';
import { llmStats } from './llm.js';
import { finnhubStatus } from './market/finnhub.js';
import { secStatus } from './market/sec.js';
import { agentScoreboard, tradeStats } from './monitor.js';
import { labView } from './lab/index.js';
import { oneRead, checkRead } from './lab/reader.js';
import { health } from './health.js';
import { snapshot, stageRestore } from './backup.js';
import { startEngine, engineState, setPaused, councilTick, lastScan } from './engine.js';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};
async function readBody(req) {
  let s = '';
  for await (const c of req) {
    s += c;
    if (s.length > 1e5) break;
  }
  try {
    return s ? JSON.parse(s) : {};
  } catch {
    return {};
  }
}

function decisionWithMessages(id) {
  const d = db.prepare('SELECT * FROM decisions WHERE id = ?').get(id);
  if (!d) return null;
  const messages = db.prepare('SELECT * FROM messages WHERE decision_id = ? ORDER BY id').all(id).map((m) => ({
    ...m, data: m.data_json ? JSON.parse(m.data_json) : null, data_json: undefined,
  }));
  const position = db.prepare('SELECT * FROM positions WHERE decision_id = ?').get(id) || null;
  return { ...d, context: JSON.parse(d.context_json || '{}'), outcome: d.outcome_json ? JSON.parse(d.outcome_json) : null, messages, position };
}

const routes = {
  'GET /api/state': () => ({
    account: getAccount(),
    pending: pendingOrders(),
    engine: engineState(),
    roster: rosterView(),
    limits: riskLimits(),
    llm: llmStats(),
    sec: secStatus(),
    finnhub: finnhubStatus(),
    stats: tradeStats(),
    watchlist: config.watchlist,
  }),
  'GET /api/lab': () => labView(),
  'GET /api/lab/read': (q) => ({ read: oneRead(q.get('symbol'), q.get('date')) }),
  'GET /api/health': () => health(),
  'POST /api/lab/check': (q, body) => checkRead(String(body.symbol), String(body.date), Boolean(body.ok)),
  'GET /api/quotes': () => ({ quotes: allSnapshots().map(({ dailySpark, ...s }) => s), movers: getMovers(), market: marketStatus() }),
  'GET /api/scan': () => ({ candidates: lastScan().length ? lastScan() : runScans(), scans: SCAN_LIST }),
  'GET /api/news': (q) => ({ news: latestNews(Number(q.get('limit')) || 80, q.get('symbol')) }),
  'GET /api/decisions': (q) => {
    const limit = Math.min(200, Number(q.get('limit')) || 50);
    const sym = q.get('symbol');
    const rows = sym
      ? db.prepare('SELECT * FROM decisions WHERE symbol = ? ORDER BY id DESC LIMIT ?').all(sym, limit)
      : db.prepare('SELECT * FROM decisions ORDER BY id DESC LIMIT ?').all(limit);
    return { decisions: rows.map((d) => ({ ...d, context_json: undefined, outcome: d.outcome_json ? JSON.parse(d.outcome_json) : null })) };
  },
  'GET /api/positions': () => ({ open: getAccount().positions, closed: closedPositions(100), pending: pendingOrders() }),
  'GET /api/events': (q) => ({ events: db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT ?').all(Number(q.get('limit')) || 100) }),
  'GET /api/equity': () => ({ equity: equityHistory() }),
  'GET /api/scoreboard': () => ({ agents: agentScoreboard(), stats: tradeStats() }),

  'POST /api/pause': (q, body) => {
    setPaused(Boolean(body.paused));
    return engineState();
  },
  'POST /api/council/run': async (q, body) => {
    if (councilBusy()) return { ok: false, message: 'Council is already in session' };
    const sym = (body.symbol || '').toUpperCase().trim();
    if (!sym) {
      councilTick(true);
      return { ok: true, message: 'Council convened on the best scanner candidates' };
    }
    if (!/^[A-Z.]{1,6}$/.test(sym)) return { ok: false, message: 'Bad symbol' };
    if (!getSnapshot(sym)) await refreshSymbol(sym);
    const cand = runScans().find((c) => c.symbol === sym) || {
      symbol: sym, score: 1, bias: (getSnapshot(sym)?.changePct ?? 0) < 0 && body.side !== 'long' ? 'short' : 'long',
      hits: [{ id: 'manual', label: 'Requested by you', bias: 0, why: 'You asked the council to look at this' }],
    };
    if (body.side === 'long' || body.side === 'short') cand.bias = body.side;
    convene(cand, 'requested by you');
    return { ok: true, message: `Council convened on ${sym}` };
  },
  'POST /api/settings': (q, body) => {
    const allowed = { minConfidence: [0, 100], riskPerTradePct: [0.1, 5], maxPositionPct: [1, 100], maxOpenPositions: [1, 30], maxDailyLossPct: [0.5, 20] };
    for (const [k, [lo, hi]] of Object.entries(allowed)) {
      if (body[k] !== undefined && Number.isFinite(Number(body[k]))) setSetting(k, Math.max(lo, Math.min(hi, Number(body[k]))));
    }
    if (body.allowShorts !== undefined) setSetting('allowShorts', Boolean(body.allowShorts));
    logEvent('system', 'Risk settings updated');
    return { limits: riskLimits() };
  },
  'POST /api/reset': (q, body) => {
    resetAccount(Number(body.cash) > 0 ? Number(body.cash) : config.startingCash);
    return { account: getAccount() };
  },
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  // Health check for the hosting platform (no data, no passcode needed)
  if (p === '/health') return json(res, 200, { ok: true });
  // For an outside uptime monitor: 503 when the paper test has stopped collecting. Says nothing else.
  if (p === '/health/test') { const { ok } = health(); return json(res, ok ? 200 : 503, { ok }); }

  if (p.startsWith('/api/')) {
    if (config.appToken) {
      const tok = req.headers['x-token'] || url.searchParams.get('token');
      if (tok !== config.appToken) return json(res, 401, { error: 'unauthorized' });
    }
    if (p === '/api/stream') return stream(req, res);
    if (p === '/api/backup' && req.method === 'GET') return sendBackup(res);
    if (p === '/api/restore' && req.method === 'POST') return takeRestore(req, res);
    let m = p.match(/^\/api\/decisions\/(\d+)$/);
    if (m && req.method === 'GET') {
      const d = decisionWithMessages(Number(m[1]));
      return d ? json(res, 200, d) : json(res, 404, { error: 'not found' });
    }
    m = p.match(/^\/api\/quote\/([A-Za-z.]{1,8})$/);
    if (m && req.method === 'GET') {
      const sym = m[1].toUpperCase();
      try {
        const snap = getSnapshot(sym) && Date.now() - getSnapshot(sym).updatedAt < 120e3 ? getSnapshot(sym) : await refreshSymbol(sym);
        return json(res, 200, { quote: snap, news: latestNews(20, sym), decisions: db.prepare('SELECT * FROM decisions WHERE symbol = ? ORDER BY id DESC LIMIT 10').all(sym) });
      } catch (e) {
        return json(res, 404, { error: e.message });
      }
    }
    m = p.match(/^\/api\/positions\/(\d+)\/close$/);
    if (m && req.method === 'POST') {
      const pos = db.prepare('SELECT * FROM positions WHERE id = ?').get(Number(m[1]));
      if (!pos || pos.status !== 'open') return json(res, 404, { error: 'not open' });
      if (!marketStatus().isOpen) return json(res, 400, { error: 'Market is closed — can only close during the regular session' });
      const snap = await refreshSymbol(pos.symbol);
      const pnl = closePosition(pos.id, snap.price, 'closed by you');
      return json(res, 200, { pnl });
    }
    const h = routes[`${req.method} ${p}`];
    if (!h) return json(res, 404, { error: 'no route' });
    try {
      const body = req.method === 'POST' ? await readBody(req) : null;
      return json(res, 200, await h(url.searchParams, body));
    } catch (e) {
      return json(res, 500, { error: e.message });
    }
  }

  // Static files (the phone app)
  let file = path.join(PUBLIC, p === '/' ? 'index.html' : p);
  if (!file.startsWith(PUBLIC)) return json(res, 403, { error: 'forbidden' });
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC, 'index.html');
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
});

function sendBackup(res) {
  try {
    const { gz } = snapshot(db);
    res.writeHead(200, { 'content-type': 'application/gzip', 'content-length': gz.length, 'cache-control': 'no-store',
      'content-disposition': `attachment; filename="council-terminal-${new Date().toISOString().slice(0, 10)}.db.gz"` });
    res.end(gz, () => setSetting('lastDownload', Date.now()));
  } catch (e) { json(res, 500, { error: e.message }); }
}

/** Replacing the whole record is only possible with a passcode set. */
async function takeRestore(req, res) {
  if (!config.appToken) return json(res, 403, { error: 'Set APP_TOKEN on the server first' });
  try {
    const parts = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 300e6) throw new Error('That file is too large'); parts.push(c); }
    const info = stageRestore(Buffer.concat(parts));
    logEvent('system', `Restoring a backup with prices to ${info.lastDay}. Restarting.`);
    json(res, 200, { ok: true, ...info });
    setTimeout(stop, 500); // the host starts it again, and the restore happens before the database opens
  } catch (e) { json(res, 400, { error: e.message }); }
}

function stop() {
  try { db.close(); } catch { /* already closed */ }
  process.exit(0);
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

function stream(req, res) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  res.write('retry: 3000\n\n');
  const onPush = (msg) => res.write(`event: ${msg.type}\ndata: ${JSON.stringify(msg.data)}\n\n`);
  bus.on('push', onPush);
  const ka = setInterval(() => res.write(': ping\n\n'), 25e3);
  req.on('close', () => {
    bus.off('push', onPush);
    clearInterval(ka);
  });
}

server.listen(config.port, () => {
  console.log(`Council Terminal on http://localhost:${config.port}  (AI council: ${llmStats().enabled ? 'ON' : 'rules only'})`);
  if (process.env.NO_ENGINE !== 'true') startEngine();
});
