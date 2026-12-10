// Council Terminal — phone UI (no framework, no build step).

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n, d = 2) => (n == null || Number.isNaN(n) ? '—' : Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const money = (n, d = 0) => (n == null ? '—' : `${n < 0 ? '-' : ''}$${fmt(Math.abs(n), d)}`);
const signed = (n, d = 2, suf = '') => (n == null ? '—' : `${n > 0 ? '+' : ''}${fmt(n, d)}${suf}`);
const cls = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : 'dim');
const ago = (ts) => {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return `${Math.round(s)}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
};
const time = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

// ---------- API ----------
let token = localStorage.getItem('token') || '';
async function api(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { 'x-token': token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) {
    token = prompt('Passcode for this terminal:') || '';
    localStorage.setItem('token', token);
    return api(path, body);
  }
  const j = await res.json();
  if (!res.ok) throw new Error(j.error || res.statusText);
  return j;
}

// ---------- State ----------
const S = {
  tab: 'desk',
  state: null,
  quotes: [],
  scan: [],
  news: [],
  decisions: [],
  events: [],
  equity: [],
  live: null, // current council session {decisionId, symbol, messages: []}
  roster: {},
  newsFilter: 'all',
  logFilter: 'all',
};

// ---------- Charts ----------
function spark(values, w = 80, h = 24, color) {
  const v = (values || []).filter((x) => x != null);
  if (v.length < 2) return `<svg width="${w}" height="${h}"></svg>`;
  const min = Math.min(...v);
  const max = Math.max(...v);
  const rng = max - min || 1;
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * w).toFixed(1)},${(h - 2 - ((x - min) / rng) * (h - 4)).toFixed(1)}`).join(' ');
  const c = color || (v.at(-1) >= v[0] ? 'var(--up)' : 'var(--down)');
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline fill="none" stroke="${c}" stroke-width="1.4" points="${pts}"/></svg>`;
}

function bigChart(values, levels = []) {
  const w = 360;
  const h = 170;
  const v = (values || []).filter((x) => x != null);
  if (v.length < 2) return '<div class="empty">No chart data</div>';
  const all = [...v, ...levels.map((l) => l.y).filter((y) => y != null)];
  const min = Math.min(...all);
  const max = Math.max(...all);
  const rng = max - min || 1;
  const Y = (x) => (h - 14 - ((x - min) / rng) * (h - 28)).toFixed(1);
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * (w - 40)).toFixed(1)},${Y(x)}`).join(' ');
  const c = v.at(-1) >= v[0] ? 'var(--up)' : 'var(--down)';
  const lv = levels
    .filter((l) => l.y != null)
    .map((l) => `<line x1="0" x2="${w - 40}" y1="${Y(l.y)}" y2="${Y(l.y)}" stroke="${l.c}" stroke-dasharray="3 3" stroke-width="1"/>
      <text x="${w - 38}" y="${Number(Y(l.y)) + 3}" fill="${l.c}" font-size="9">${esc(l.label)}</text>`)
    .join('');
  return `<svg width="100%" viewBox="0 0 ${w} ${h}" style="background:#050505;border:1px solid #1a1a1a">
    <text x="${w - 38}" y="12" fill="#666" font-size="9">${fmt(max)}</text>
    <text x="${w - 38}" y="${h - 4}" fill="#666" font-size="9">${fmt(min)}</text>
    ${lv}<polyline fill="none" stroke="${c}" stroke-width="1.6" points="${pts}"/></svg>`;
}

// ---------- Render: top ----------
function renderTop() {
  const m = S.state?.engine?.market;
  const el = $('#mkt');
  if (m) {
    el.textContent = `${m.label}${S.state.engine.paused ? ' · PAUSED' : ' · AUTO'}`;
    el.className = `pill ${m.isOpen ? 'open' : ''}`;
  }
  const idx = ['SPY', 'QQQ', ...(S.state?.watchlist || []).filter((s) => !['SPY', 'QQQ'].includes(s))];
  const byS = Object.fromEntries(S.quotes.map((q) => [q.symbol, q]));
  $('#strip').innerHTML = idx
    .map((s) => byS[s])
    .filter(Boolean)
    .map((q) => `<span data-sym="${esc(q.symbol)}"><b>${esc(q.symbol)}</b>${fmt(q.price)} <span class="${cls(q.changePct)}">${signed(q.changePct, 2, '%')}</span></span>`)
    .join('');
}

// ---------- Tabs ----------
const VIEWS = {
  desk() {
    const a = S.state?.account;
    if (!a) return '<div class="empty">Loading…</div>';
    const eq = S.equity.map((e) => e.equity);
    const pending = S.state.pending || [];
    return `
      <div class="panel">
        <div class="row"><span class="dim">PAPER EQUITY</span><span class="dim">${esc(S.state.engine.paused ? 'COUNCIL PAUSED' : 'AGENTS TRADING AUTOMATICALLY')}</span></div>
        <div class="row"><span class="big">${money(a.equity, 2)}</span>${eq.length > 1 ? spark(eq, 110, 34) : ''}</div>
        <div class="kpis">
          <div class="kpi"><label>DAY P&L</label><span class="${cls(a.dayPnl)}">${signed(a.dayPnl, 0)}</span> <small class="${cls(a.dayPnl)}">${signed(a.dayPnlPct, 2, '%')}</small></div>
          <div class="kpi"><label>TOTAL P&L</label><span class="${cls(a.totalPnl)}">${signed(a.totalPnl, 0)}</span> <small class="${cls(a.totalPnl)}">${signed(a.totalPnlPct, 2, '%')}</small></div>
          <div class="kpi"><label>CASH</label><span>${money(a.cash)}</span></div>
          <div class="kpi"><label>LONG</label><span>${money(a.longValue)}</span></div>
          <div class="kpi"><label>SHORT</label><span>${money(a.shortValue)}</span></div>
          <div class="kpi"><label>BUY PWR</label><span>${money(a.buyingPower)}</span></div>
        </div>
      </div>
      <h2>OPEN POSITIONS <small>${a.positions.length}</small></h2>
      ${a.positions.length ? `<div class="list">${a.positions.map(positionRow).join('')}</div>` : '<div class="empty">No open positions. The council is hunting.</div>'}
      ${pending.length ? `<h2>QUEUED FOR THE OPEN <small>${pending.length}</small></h2><div class="list">${pending
        .map((o) => `<button class="item" data-decision="${o.decision_id}"><div class="row"><span><span class="sym">${esc(o.symbol)}</span> <span class="tag ${o.action === 'buy' ? 'long' : 'short'}">${o.action.toUpperCase()} ${o.qty}</span></span><span class="dim">stop ${fmt(o.stop)} · tgt ${fmt(o.target)}</span></div></button>`)
        .join('')}</div>` : ''}
      <h2>WATCHLIST <small>tap for detail</small></h2>
      <div class="list">${watchRows()}</div>
      <h2>ACTIVITY</h2>
      <div class="feed">${S.events.slice(0, 15).map(evRow).join('') || '<div class="empty">—</div>'}</div>`;
  },

  council() {
    const live = S.live;
    const busy = S.state?.engine?.councilBusy;
    return `
      <div class="panel">
        <div class="row"><span class="amber">ASK THE COUNCIL</span><span class="dim">${busy ? '<span class="thinking">IN SESSION…</span>' : 'idle'}</span></div>
        <div class="row" style="margin-top:8px">
          <input id="ask-sym" placeholder="Ticker e.g. NVDA (blank = best scans)" autocapitalize="characters" style="flex:1" />
          <button class="btn" id="ask-go">CONVENE</button>
        </div>
      </div>
      ${live ? `<h2>${live.done ? 'LAST SESSION' : 'LIVE SESSION'} <small>${esc(live.symbol)} · ${esc(live.trigger || '')}</small></h2>${transcript(live)}` : ''}
      <h2>RECENT DECISIONS</h2>
      <div class="list">${S.decisions.slice(0, 25).map(decisionRow).join('') || '<div class="empty">No decisions yet.</div>'}</div>`;
  },

  scan() {
    return `
      <h2>SCANNER <small>${S.scan.length} setups · auto-refresh</small></h2>
      ${S.scan.length ? `<div class="list">${S.scan.map(scanRow).join('')}</div>` : '<div class="empty">Nothing flagged right now.</div>'}`;
  },

  news() {
    const held = new Set((S.state?.account?.positions || []).map((p) => p.symbol));
    let items = S.news;
    if (S.newsFilter === 'hot') items = items.filter((n) => n.impact >= 3);
    if (S.newsFilter === 'held') items = items.filter((n) => n.tickers.some((t) => held.has(t)));
    return `
      <div class="seg" data-seg="newsFilter">
        ${['all', 'hot', 'held'].map((k) => `<button data-v="${k}" class="${S.newsFilter === k ? 'on' : ''}">${{ all: 'ALL', hot: 'IMPACT 3+', held: 'MY POSITIONS' }[k]}</button>`).join('')}
      </div>
      ${items.map(newsRow).join('') || '<div class="empty">No headlines.</div>'}`;
  },

  log() {
    const f = S.logFilter;
    let ds = S.decisions;
    if (f === 'trades') ds = ds.filter((d) => d.executed || d.kind === 'exit-review');
    if (f === 'passes') ds = ds.filter((d) => d.decision === 'PASS');
    return `
      <div class="seg" data-seg="logFilter">
        ${['all', 'trades', 'passes', 'closed'].map((k) => `<button data-v="${k}" class="${f === k ? 'on' : ''}">${k.toUpperCase()}</button>`).join('')}
      </div>
      ${f === 'closed' ? closedList() : `<div class="list">${ds.map(decisionRow).join('') || '<div class="empty">Nothing yet.</div>'}</div>`}`;
  },

  agents() {
    const st = S.state;
    if (!st) return '';
    const board = Object.fromEntries((S.board?.agents || []).map((b) => [b.agent, b]));
    const t = S.board?.stats || st.stats;
    const L = st.limits;
    return `
      <div class="panel">
        <div class="switch"><span><b class="amber">AUTO-TRADING</b><br><small class="dim">Agents place paper trades with no approval</small></span>
          <button class="btn ${st.engine.paused ? '' : 'red'}" id="pause">${st.engine.paused ? '▶ RESUME' : '❚❚ PAUSE'}</button></div>
        <div class="dim" style="font-size:11px">AI: ${st.llm.enabled ? `<span class="up">ON</span> · ${st.llm.calls} calls · ${st.llm.failures} failed` : '<span class="amber">RULES MODE</span> — set OPENROUTER_API_KEY on the server to give each agent its own AI model'}</div>
      </div>
      <h2>SCORECARD</h2>
      <div class="panel grid2">
        <div><span>Trades</span><span>${t.trades}</span></div>
        <div><span>Win rate</span><span>${t.winRate ?? '—'}%</span></div>
        <div><span>Avg win</span><span class="up">${money(t.avgWin)}</span></div>
        <div><span>Avg loss</span><span class="down">${money(t.avgLoss)}</span></div>
        <div><span>Profit factor</span><span>${t.profitFactor ?? '—'}</span></div>
        <div><span>Avg R</span><span>${t.avgR ?? '—'}</span></div>
        <div><span>Decisions</span><span>${t.decisions}</span></div>
        <div><span>Passes</span><span>${t.passes}</span></div>
      </div>
      <h2>THE COUNCIL <small>hit rate = stance vs outcome</small></h2>
      ${st.roster.map((a) => {
        const b = board[a.id];
        return `<div class="panel agent-card" style="--c:${a.color}">
          <div class="row"><b style="color:${a.color}">${esc(a.name)}</b><span class="dim">${b ? `${b.hitRate}% · ${b.right}/${b.calls}` : 'no graded calls'}</span></div>
          <div class="dim" style="font-size:11.5px;margin-top:3px">${esc(a.role)}</div>
          <div style="font-size:10.5px;margin-top:3px" class="blue">${esc(a.model)}</div></div>`;
      }).join('')}
      <h2>RISK LIMITS</h2>
      <div class="panel">
        <label class="field">Chair confidence needed to trade (%)<input type="number" id="s-minConfidence" value="${L.minConfidence}"></label>
        <label class="field">Risk per trade (% of equity)<input type="number" step="0.1" id="s-riskPerTradePct" value="${L.riskPerTradePct}"></label>
        <label class="field">Max position size (% of equity)<input type="number" id="s-maxPositionPct" value="${L.maxPositionPct}"></label>
        <label class="field">Max open positions<input type="number" id="s-maxOpenPositions" value="${L.maxOpenPositions}"></label>
        <label class="field">Daily loss limit (%)<input type="number" step="0.5" id="s-maxDailyLossPct" value="${L.maxDailyLossPct}"></label>
        <div class="switch"><span>Allow short selling</span><input type="checkbox" id="s-allowShorts" ${L.allowShorts ? 'checked' : ''} style="width:auto"></div>
        <button class="btn" id="save-settings">SAVE LIMITS</button>
      </div>
      <h2>ACCOUNT</h2>
      <div class="panel btns"><button class="btn ghost" id="reset">RESET PAPER ACCOUNT</button></div>`;
  },
};

// ---------- Row templates ----------
function positionRow(p) {
  const lo = Math.min(p.stop, p.target ?? p.stop, p.price);
  const hi = Math.max(p.stop, p.target ?? p.stop, p.price);
  const pct = ((p.price - lo) / (hi - lo || 1)) * 100;
  const pctE = ((p.entry_price - lo) / (hi - lo || 1)) * 100;
  const stopLeft = p.side === 'long';
  return `<button class="item" data-decision="${p.decision_id ?? ''}" data-pos="${p.id}">
    <div class="row"><span><span class="sym">${esc(p.symbol)}</span> <span class="tag ${p.side}">${p.side.toUpperCase()} ${p.qty}</span></span>
      <span class="${cls(p.unrealized)}"><b>${signed(p.unrealized, 0)}</b> ${signed(p.unrealizedPct, 1, '%')}</span></div>
    <div class="row dim" style="font-size:11px;margin-top:3px"><span>in ${fmt(p.entry_price)} → ${fmt(p.price)}</span><span>${p.rNow != null ? `${signed(p.rNow, 2)}R` : ''} · ${ago(p.opened_at)}</span></div>
    <div class="bar"><span class="st" style="${stopLeft ? 'left:0' : 'right:0;left:auto'};width:8%"></span><span class="tg" style="${stopLeft ? 'right:0' : 'left:0;right:auto'};width:8%"></span>
      <i style="left:${pctE}%;background:#666"></i><i style="left:${pct}%"></i></div>
    <div class="row dim" style="font-size:10px;margin-top:2px"><span>${stopLeft ? `STOP ${fmt(p.stop)}` : `TGT ${fmt(p.target)}`}</span><span>${stopLeft ? `TGT ${fmt(p.target)}` : `STOP ${fmt(p.stop)}`}</span></div>
  </button>`;
}

function watchRows() {
  const wl = S.state?.watchlist || [];
  const byS = Object.fromEntries(S.quotes.map((q) => [q.symbol, q]));
  const extra = S.quotes.filter((q) => !wl.includes(q.symbol)).sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  return [...wl.map((s) => byS[s]).filter(Boolean), ...extra]
    .map((q) => `<button class="item" data-sym="${esc(q.symbol)}"><div class="row">
      <span style="width:68px"><span class="sym">${esc(q.symbol)}</span>${wl.includes(q.symbol) ? '' : '<br><small class="dim">mover</small>'}</span>
      ${spark(q.spark, 90, 24)}
      <span style="text-align:right;min-width:92px">${fmt(q.price)}<br><small class="${cls(q.changePct)}">${signed(q.changePct, 2, '%')}</small></span>
      <span style="text-align:right;min-width:42px" class="dim"><small>RVOL</small><br>${q.relVol ?? '—'}</span></div></button>`)
    .join('');
}

function scanRow(c) {
  return `<button class="item" data-sym="${esc(c.symbol)}">
    <div class="row"><span><span class="sym">${esc(c.symbol)}</span> <span class="tag ${c.bias}">${c.bias.toUpperCase()}</span></span>
      <span>${fmt(c.price)} <span class="${cls(c.changePct)}">${signed(c.changePct, 1, '%')}</span> <span class="amber">★${c.score}</span></span></div>
    ${c.hits.map((h) => `<div style="font-size:11.5px;margin-top:3px"><span class="tag ${h.bias > 0 ? 'long' : h.bias < 0 ? 'short' : ''} ${h.id.startsWith('news') ? 'hot' : ''}">${esc(h.label)}</span> <span class="dim">${esc(h.why)}</span></div>`).join('')}
  </button>`;
}

function newsRow(n) {
  const s = n.sentiment;
  return `<a class="news-item ${n.analyzed ? (s > 0.1 ? 'pos' : s < -0.1 ? 'neg' : '') : ''}" href="${esc(n.link)}" target="_blank" rel="noopener">
    <div>${esc(n.title)}</div>
    ${n.summary ? `<div class="dim" style="font-size:11.5px;margin-top:2px">${esc(n.summary)}</div>` : ''}
    <div class="meta">${n.tickers.slice(0, 5).map((t) => `<span class="tag" data-sym="${esc(t)}">${esc(t)}</span>`).join('')}
      ${n.analyzed ? `<span class="impact">${'■'.repeat(n.impact)}${'□'.repeat(5 - n.impact)}</span> <span class="${cls(s)}">${signed(s, 2)}</span>` : '<span class="dim">scoring…</span>'}
      · ${esc(n.publisher)} · ${ago(n.published_at)}</div></a>`;
}

function decisionRow(d) {
  const dec = d.decision || (d.status === 'deliberating' ? '…' : d.status.toUpperCase());
  const o = d.outcome;
  return `<button class="item" data-decision="${d.id}">
    <div class="row"><span><span class="sym">${esc(d.symbol)}</span> <span class="tag ${dec === 'LONG' || dec === 'HOLD' ? 'long' : dec === 'SHORT' || dec === 'EXIT' ? 'short' : ''}">${esc(dec)}${d.executed ? ` ${d.qty}` : ''}</span>
      ${d.kind === 'exit-review' ? '<span class="tag hot">EXIT REVIEW</span>' : ''}</span>
      <span class="dim">${d.confidence != null && d.kind === 'entry' ? `${Math.round(d.confidence)}% · ` : ''}${ago(d.created_at)}</span></div>
    <div class="dim" style="font-size:11px;margin-top:3px">${esc((d.summary || d.trigger || '').slice(0, 140))}</div>
    ${o ? `<div style="font-size:11px;margin-top:3px" class="${o.sign > 0 ? (o.kind === 'pass' ? 'amber' : 'up') : o.sign < 0 ? (o.kind === 'pass' ? 'up' : 'down') : 'dim'}">⟲ ${esc(o.verdict)}${o.r != null ? ` (${signed(o.r, 2)}R)` : ''}</div>` : ''}
  </button>`;
}

function closedList() {
  const rows = S.closed || [];
  if (!rows.length) return '<div class="empty">No closed trades yet.</div>';
  return `<div class="list">${rows.map((p) => `<button class="item" data-decision="${p.decision_id ?? ''}">
    <div class="row"><span><span class="sym">${esc(p.symbol)}</span> <span class="tag ${p.side}">${p.side.toUpperCase()} ${p.qty}</span></span>
      <span class="${cls(p.pnl)}"><b>${signed(p.pnl, 0)}</b> ${p.r_multiple != null ? `${signed(p.r_multiple, 2)}R` : ''}</span></div>
    <div class="row dim" style="font-size:11px;margin-top:3px"><span>${fmt(p.entry_price)} → ${fmt(p.exit_price)}</span><span>${esc(p.exit_reason)} · ${ago(p.closed_at)}</span></div></button>`).join('')}</div>`;
}

function evRow(e) {
  return `<div class="ev ${esc(e.type)}"><time>${time(e.ts)}</time>${esc(e.text)}</div>`;
}

function agentMeta(id) {
  return S.state?.roster?.find((r) => r.id === id) || { name: id.toUpperCase(), color: '#888' };
}

function transcript(sess) {
  const msgs = sess.messages || [];
  const chair = msgs.find((m) => m.agent === 'chair');
  const dec = chair?.data?.decision || (chair ? (chair.text.match(/^(\w+)/) || [])[1] : null);
  return `${msgs.map((m) => {
    const a = agentMeta(m.agent);
    return `<div class="msg" style="--c:${a.color}"><div class="who"><span>${esc(a.name)}${m.conviction != null ? ` · ${fmt(m.conviction, 1)}/10` : ''}</span><small>${esc(m.model || '')}</small></div><div class="txt">${esc(m.text)}</div></div>`;
  }).join('')}
  ${!sess.done && !chair ? '<div class="msg"><div class="txt thinking">▌ council deliberating…</div></div>' : ''}
  ${dec ? `<div class="verdict ${esc(dec)}">${esc(dec)}${sess.decision?.executed ? ` · ${sess.decision.qty} SH EXECUTED` : ''}</div>` : ''}`;
}

// ---------- Sheets ----------
function openSheet(title, html) {
  $('#sheet-title').textContent = title;
  $('#sheet-body').innerHTML = html;
  $('#sheet').classList.remove('hidden');
  $('#sheet').scrollTop = 0;
}
function closeSheet() {
  $('#sheet').classList.add('hidden');
  S.sheet = null;
}

async function showQuote(sym) {
  S.sheet = { type: 'quote', sym };
  openSheet(sym, '<div class="empty thinking">Loading…</div>');
  try {
    const { quote: q, news, decisions } = await api(`/api/quote/${encodeURIComponent(sym)}`);
    const pos = S.state?.account?.positions.find((p) => p.symbol === sym);
    const lv = [
      { y: q.vwap, c: '#5ec8ff', label: 'VWAP' },
      ...(pos ? [{ y: pos.stop, c: '#ff4d4d', label: 'STOP' }, { y: pos.target, c: '#26e07f', label: 'TGT' }, { y: pos.entry_price, c: '#ff9e1b', label: 'IN' }] : []),
    ];
    S.sheetChart = { intraday: q.spark, daily: q.dailySpark, lv, q };
    openSheet(sym, `
      <div class="row"><div><div class="dim" style="font-size:11px">${esc(q.name)}</div><div class="big">${fmt(q.price)}</div></div>
        <div style="text-align:right"><div class="${cls(q.change)}" style="font-size:16px">${signed(q.change)} </div><div class="${cls(q.changePct)}">${signed(q.changePct, 2, '%')}</div></div></div>
      <div class="seg" id="chart-seg"><button data-v="intraday" class="on">TODAY 5m</button><button data-v="daily">3 MONTHS</button></div>
      <div id="chart">${bigChart(q.spark, lv)}</div>
      <h2>KEY STATS</h2>
      <div class="panel grid2">
        <div><span>Open</span><span>${fmt(q.open)}</span></div><div><span>Gap</span><span class="${cls(q.gapPct)}">${signed(q.gapPct, 2, '%')}</span></div>
        <div><span>Day range</span><span>${fmt(q.dayLow)}–${fmt(q.dayHigh)}</span></div><div><span>VWAP</span><span>${fmt(q.vwap)}</span></div>
        <div><span>Rel volume</span><span>${q.relVol ?? '—'}x</span></div><div><span>Volume</span><span>${(q.volume / 1e6).toFixed(1)}M</span></div>
        <div><span>RSI 14d</span><span>${q.rsi14 ?? '—'}</span></div><div><span>ATR 14d</span><span>${fmt(q.atr14)}</span></div>
        <div><span>SMA 20</span><span>${fmt(q.sma20)}</span></div><div><span>SMA 50</span><span>${fmt(q.sma50)}</span></div>
        <div><span>SMA 200</span><span>${fmt(q.sma200)}</span></div><div><span>From 52w hi</span><span>${signed(q.pctFrom52High, 1, '%')}</span></div>
        <div><span>5 day</span><span class="${cls(q.ret5d)}">${signed(q.ret5d, 1, '%')}</span></div><div><span>20 day</span><span class="${cls(q.ret20d)}">${signed(q.ret20d, 1, '%')}</span></div>
      </div>
      ${pos ? `<h2>POSITION</h2>${positionRow({ ...pos })}<div class="btns" style="margin-top:8px"><button class="btn red" data-close="${pos.id}">CLOSE POSITION NOW</button></div>` : ''}
      <h2>ASK THE COUNCIL</h2>
      <div class="btns"><button class="btn" data-ask="${esc(sym)}" data-side="long">DEBATE LONG</button><button class="btn ghost" data-ask="${esc(sym)}" data-side="short">DEBATE SHORT</button></div>
      ${decisions.length ? `<h2>PAST DECISIONS</h2><div class="list">${decisions.map(decisionRow).join('')}</div>` : ''}
      <h2>NEWS</h2>${news.map(newsRow).join('') || '<div class="empty">No recent headlines.</div>'}`);
  } catch (e) {
    openSheet(sym, `<div class="empty">${esc(e.message)}</div>`);
  }
}

async function showDecision(id) {
  if (!id) return;
  S.sheet = { type: 'decision', id: Number(id) };
  openSheet('DECISION', '<div class="empty thinking">Loading…</div>');
  const d = await api(`/api/decisions/${id}`);
  const sess = { messages: d.messages, done: d.status !== 'deliberating', decision: d };
  openSheet(`${d.symbol} · ${new Date(d.created_at).toLocaleString()}`, `
    <div class="dim" style="font-size:11px">Trigger: ${esc(d.trigger)}</div>
    ${d.stop ? `<div class="panel grid2" style="margin-top:8px"><div><span>Entry</span><span>${fmt(d.entry)}</span></div><div><span>Stop</span><span class="down">${fmt(d.stop)}</span></div>
      <div><span>Target</span><span class="up">${fmt(d.target)}</span></div><div><span>Confidence</span><span>${d.confidence != null ? Math.round(d.confidence) + '%' : '—'}</span></div></div>` : ''}
    ${d.position ? `<div class="panel">Trade: ${d.position.side.toUpperCase()} ${d.position.qty} @ ${fmt(d.position.entry_price)}
      ${d.position.status === 'closed' ? ` → ${fmt(d.position.exit_price)} <b class="${cls(d.position.pnl)}">${signed(d.position.pnl, 0)}</b> (${esc(d.position.exit_reason)})` : ' <span class="amber">OPEN</span>'}</div>` : ''}
    ${d.outcome ? `<div class="panel">Hindsight: <b>${esc(d.outcome.verdict)}</b>${d.outcome.r != null ? ` (${signed(d.outcome.r, 2)}R)` : ''}</div>` : ''}
    <h2>TRANSCRIPT</h2>${transcript(sess)}
    <div class="btns"><button class="btn ghost" data-sym="${esc(d.symbol)}">OPEN ${esc(d.symbol)}</button></div>`);
}

// ---------- Render ----------
function render() {
  renderTop();
  if (S.tab === 'council' && document.activeElement?.id === 'ask-sym') return; // don't clobber typing
  if (S.tab === 'agents' && document.activeElement?.tagName === 'INPUT') return;
  $('#view').innerHTML = VIEWS[S.tab]();
}

let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    render();
  });
}

function toast(msg, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast.h);
  toast.h = setTimeout(() => t.classList.add('hidden'), ms);
}

// ---------- Data loading ----------
async function loadAll() {
  const [state, quotes, scan, news, decisions, events, equity, board, positions] = await Promise.all([
    api('/api/state'), api('/api/quotes'), api('/api/scan'), api('/api/news?limit=100'), api('/api/decisions?limit=80'),
    api('/api/events?limit=60'), api('/api/equity'), api('/api/scoreboard'), api('/api/positions'),
  ]);
  Object.assign(S, {
    state, quotes: quotes.quotes, scan: scan.candidates, news: news.news, decisions: decisions.decisions,
    events: events.events, equity: equity.equity, board, closed: positions.closed,
  });
  if (!S.live) {
    const last = S.decisions[0];
    if (last) {
      const d = await api(`/api/decisions/${last.id}`);
      S.live = { decisionId: d.id, symbol: d.symbol, trigger: d.trigger, messages: d.messages, done: d.status !== 'deliberating', decision: d };
    }
  }
  scheduleRender();
}

async function refreshLight() {
  const [state, decisions, events] = await Promise.all([api('/api/state'), api('/api/decisions?limit=80'), api('/api/events?limit=60')]);
  Object.assign(S, { state, decisions: decisions.decisions, events: events.events });
  scheduleRender();
}

// ---------- Live stream ----------
function connect() {
  const es = new EventSource(`/api/stream${token ? `?token=${encodeURIComponent(token)}` : ''}`);
  es.onopen = () => $('#live').classList.add('on');
  es.onerror = () => $('#live').classList.remove('on');
  es.addEventListener('quotes', (e) => {
    S.quotes = JSON.parse(e.data);
    scheduleRender();
  });
  es.addEventListener('scan', (e) => {
    S.scan = JSON.parse(e.data);
    if (S.tab === 'scan') scheduleRender();
  });
  es.addEventListener('account', (e) => {
    if (S.state) S.state.account = JSON.parse(e.data);
    scheduleRender();
  });
  es.addEventListener('news', async () => {
    S.news = (await api('/api/news?limit=100')).news;
    if (S.tab === 'news') scheduleRender();
  });
  es.addEventListener('event', (e) => {
    const ev = JSON.parse(e.data);
    S.events.unshift(ev);
    if (ev.type === 'trade') toast(`⚡ ${ev.text}`, 6000);
    if (ev.type === 'trade' || ev.type === 'order') refreshLight();
    scheduleRender();
  });
  es.addEventListener('council_start', (e) => {
    const d = JSON.parse(e.data);
    S.live = { decisionId: d.decisionId, symbol: d.symbol, trigger: d.trigger, messages: [], done: false };
    if (S.state) S.state.engine.councilBusy = true;
    if (S.tab !== 'council') toast(`◆ Council convened on ${d.symbol}`);
    scheduleRender();
  });
  es.addEventListener('council_msg', (e) => {
    const m = JSON.parse(e.data);
    if (S.live?.decisionId === m.decision_id) S.live.messages.push(m);
    scheduleRender();
  });
  es.addEventListener('council_end', async (e) => {
    const d = JSON.parse(e.data);
    if (S.live?.decisionId === d.decisionId) {
      S.live.done = true;
      try {
        S.live.decision = await api(`/api/decisions/${d.decisionId}`);
      } catch {}
    }
    if (S.tab !== 'council') toast(`◆ ${d.symbol}: ${d.decision}${d.confidence != null ? ` (${Math.round(d.confidence)}%)` : ''}`);
    await refreshLight();
  });
  es.addEventListener('engine', () => refreshLight());
}

// ---------- Events ----------
document.addEventListener('click', async (e) => {
  const t = e.target.closest('button, [data-sym], a');
  if (!t) return;
  if (t.closest('#tabs') && t.dataset.tab) {
    S.tab = t.dataset.tab;
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b === t));
    window.scrollTo(0, 0);
    if (S.tab === 'agents') S.board = await api('/api/scoreboard');
    if (S.tab === 'log') S.closed = (await api('/api/positions')).closed;
    return render();
  }
  if (t.id === 'sheet-close') return closeSheet();
  const seg = t.closest('[data-seg]');
  if (seg && t.dataset.v) {
    S[seg.dataset.seg] = t.dataset.v;
    if (seg.dataset.seg === 'logFilter' && t.dataset.v === 'closed') S.closed = (await api('/api/positions')).closed;
    return render();
  }
  if (t.closest('#chart-seg') && t.dataset.v) {
    t.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === t));
    const c = S.sheetChart;
    $('#chart').innerHTML = t.dataset.v === 'daily' ? bigChart([...(c.daily || []), c.q.price], [{ y: c.q.sma20, c: '#b48cff', label: 'SMA20' }, { y: c.q.sma50, c: '#5ec8ff', label: 'SMA50' }]) : bigChart(c.intraday, c.lv);
    return;
  }
  if (t.tagName === 'A' && t.dataset.sym === undefined) return; // news link
  if (t.dataset.ask) {
    e.preventDefault();
    const r = await api('/api/council/run', { symbol: t.dataset.ask, side: t.dataset.side });
    toast(r.message);
    if (r.ok) {
      closeSheet();
      document.querySelector('#tabs [data-tab="council"]').click();
    }
    return;
  }
  if (t.dataset.close) {
    if (!confirm('Override the council and close this position at market?')) return;
    try {
      const r = await api(`/api/positions/${t.dataset.close}/close`, {});
      toast(`Closed. P&L ${signed(r.pnl, 0)}`);
      closeSheet();
      refreshLight();
    } catch (err) {
      toast(err.message);
    }
    return;
  }
  if (t.dataset.decision !== undefined && t.dataset.decision !== '') return showDecision(t.dataset.decision);
  if (t.dataset.sym) {
    e.preventDefault();
    return showQuote(t.dataset.sym);
  }
  if (t.id === 'ask-go') {
    const sym = $('#ask-sym').value.trim().toUpperCase();
    $('#ask-sym').blur();
    const r = await api('/api/council/run', sym ? { symbol: sym } : {});
    return toast(r.message);
  }
  if (t.id === 'pause') {
    await api('/api/pause', { paused: !S.state.engine.paused });
    return refreshLight();
  }
  if (t.id === 'save-settings') {
    const body = {};
    for (const k of ['minConfidence', 'riskPerTradePct', 'maxPositionPct', 'maxOpenPositions', 'maxDailyLossPct']) body[k] = Number($(`#s-${k}`).value);
    body.allowShorts = $('#s-allowShorts').checked;
    document.activeElement?.blur();
    await api('/api/settings', body);
    toast('Risk limits saved');
    return refreshLight();
  }
  if (t.id === 'reset') {
    const cash = prompt('Reset the paper account. Starting cash:', '100000');
    if (!cash) return;
    await api('/api/reset', { cash: Number(cash) });
    toast('Account reset');
    return loadAll();
  }
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

loadAll().then(connect).catch((e) => {
  $('#view').innerHTML = `<div class="empty">Can't reach the terminal server: ${esc(e.message)}</div>`;
});
setInterval(() => refreshLight().catch(() => {}), 60e3);
