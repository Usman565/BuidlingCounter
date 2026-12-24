// Council Terminal — phone UI. Vanilla JS, no build step.

/* ==========================================================================
   Utilities
   ========================================================================== */
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (n, d = 2) => (n == null || Number.isNaN(Number(n)) ? '—' : Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const usd = (n, d = 2) => (n == null ? '—' : `${n < 0 ? '−' : ''}$${num(Math.abs(n), d)}`);
const sUsd = (n, d = 2) => (n == null ? '—' : `${n > 0 ? '+' : n < 0 ? '−' : ''}$${num(Math.abs(n), d)}`);
const sPct = (n, d = 2) => (n == null ? '—' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${num(Math.abs(n), d)}%`);
const tone = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : '');
const compact = (n) => (n == null ? '—' : n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}K` : String(n));
const ago = (ts) => {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
};
const clock = (ts) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dateTime = (ts) => new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/* ==========================================================================
   Icons (24px, stroke)
   ========================================================================== */
const ICONS = {
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2.5"/><path d="M8.5 7V5.5A1.5 1.5 0 0 1 10 4h4a1.5 1.5 0 0 1 1.5 1.5V7"/><path d="M3 12.5h18"/>',
  council: '<path d="M20 14.5a2 2 0 0 1-2 2H8l-4 3.5V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2Z"/><path d="M8 9h8M8 12.5h5"/>',
  trend: '<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  news: '<path d="M5 4h11a2 2 0 0 1 2 2v13a1.5 1.5 0 0 0 3 0V9h-3"/><path d="M5 4v14.5A1.5 1.5 0 0 0 6.5 20H19.5"/><path d="M8.5 8.5h6M8.5 12h6M8.5 15.5h3.5"/>',
  team: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  bolt: '<path d="M13 2 4.5 13.5H12L11 22l8.5-11.5H12Z"/>',
  pause: '<rect x="6.5" y="5" width="3.5" height="14" rx="1"/><rect x="14" y="5" width="3.5" height="14" rx="1"/>',
  play: '<path d="M7 4.5v15l12-7.5Z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>',
  radar: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><path d="M12 12 18 6"/>',
  candles: '<path d="M7 3v4M7 15v6M17 3v3M17 14v7"/><rect x="5" y="7" width="4" height="8" rx="1"/><rect x="15" y="6" width="4" height="8" rx="1"/>',
  arrowUp: '<path d="M7 17 17 7M9 7h8v8"/>',
  arrowDown: '<path d="M7 7l10 10M17 9v8H9"/>',
  shield: '<path d="M12 3 4.5 6v5.5c0 4.5 3.2 8.2 7.5 9.5 4.3-1.3 7.5-5 7.5-9.5V6Z"/><path d="m9 12 2 2 4-4"/>',
  gavel: '<path d="m14 5 5 5M11.5 7.5l5 5M9 10l5 5"/><path d="m12.5 13.5-7 7"/><path d="M4 21h8"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  sparkles: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  alert: '<path d="M12 4 2.5 20h19Z"/><path d="M12 10v4.5M12 17.5v.01"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.6-4.5L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.6 4.5L20 16"/><path d="M20 20v-4h-4"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  inbox: '<path d="M3 13.5 5.5 5h13L21 13.5V19a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z"/><path d="M3 13.5h5l1.5 2.5h5l1.5-2.5h5"/>',
};
const icon = (name, cls = '') => `<i data-icon="${name}" class="${cls}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg></i>`;
function hydrateIcons(root = document) {
  root.querySelectorAll('i[data-icon]:empty').forEach((el) => {
    el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[el.dataset.icon] || ''}</svg>`;
  });
}

/* ==========================================================================
   Agents (presentation)
   ========================================================================== */
const AGENTS = {
  scout: { name: 'Scout', icon: 'radar', c: '#4ea8ff' },
  news: { name: 'News Analyst', icon: 'news', c: '#f5c451' },
  technical: { name: 'Technician', icon: 'candles', c: '#a78bfa' },
  bull: { name: 'Bull', icon: 'arrowUp', c: '#2fd480' },
  bear: { name: 'Bear', icon: 'arrowDown', c: '#f2555a' },
  risk: { name: 'Risk Manager', icon: 'shield', c: '#fb923c' },
  chair: { name: 'Chair', icon: 'gavel', c: '#e5e7eb' },
  monitor: { name: 'Monitor', icon: 'eye', c: '#94a3b8' },
};
const agent = (id) => AGENTS[id] || { name: id, icon: 'sparkles', c: '#94a3b8' };
const avatar = (id) => `<div class="avatar" style="--c:${agent(id).c}">${icon(agent(id).icon)}</div>`;
const VERDICT_TONE = { LONG: 'up', SHORT: 'down', EXIT: 'down', HOLD: 'info', PASS: '', ERROR: 'down' };
const verdictPill = (v) => `<span class="pill ${VERDICT_TONE[v] ?? ''}">${esc(v === 'LONG' ? 'Long' : v === 'SHORT' ? 'Short' : v ? v[0] + v.slice(1).toLowerCase() : '…')}</span>`;

/* ==========================================================================
   API
   ========================================================================== */
let token = localStorage.getItem('token') || '';
class AuthError extends Error {}
async function api(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { 'x-token': token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) throw new AuthError('locked');
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || res.statusText);
  return j;
}

/* ==========================================================================
   State
   ========================================================================== */
const S = {
  tab: 'portfolio',
  state: null,
  lab: null,
  quotes: [],
  movers: [],
  scan: [],
  news: [],
  decisions: [],
  closed: [],
  board: null,
  live: null,
  connected: false,
  lastQuotesAt: 0,
  ui: { marketSeg: 'watchlist', newsFilter: 'all', decisionFilter: 'all' },
  sheet: null,
};
const TITLES = { portfolio: 'Portfolio', council: 'Council', markets: 'Markets', news: 'News', team: 'Team' };

/* ==========================================================================
   Charts
   ========================================================================== */
function sparkline(values, { w = 72, h = 28, color } = {}) {
  const v = (values || []).filter((x) => x != null);
  if (v.length < 2) return `<svg width="${w}" height="${h}"></svg>`;
  const min = Math.min(...v);
  const max = Math.max(...v);
  const r = max - min || 1;
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * w).toFixed(1)},${(h - 2 - ((x - min) / r) * (h - 4)).toFixed(1)}`).join(' ');
  const c = color || (v.at(-1) >= v[0] ? 'var(--up)' : 'var(--down)');
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline fill="none" stroke="${c}" stroke-width="1.6" stroke-linejoin="round" points="${pts}"/></svg>`;
}

let gradId = 0;
function areaChart(values, { w = 360, h = 132, levels = [], padR = 0, showMinMax = false } = {}) {
  const v = (values || []).filter((x) => x != null);
  if (v.length < 2) return '';
  const lv = levels.filter((l) => l.y != null);
  const all = [...v, ...lv.map((l) => l.y)];
  let min = Math.min(...all);
  let max = Math.max(...all);
  const pad = (max - min) * 0.08 || 1;
  min -= pad;
  max += pad;
  const W = w - padR;
  const X = (i) => (i / (v.length - 1)) * W;
  const Y = (y) => h - ((y - min) / (max - min)) * h;
  const line = v.map((y, i) => `${X(i).toFixed(1)},${Y(y).toFixed(1)}`).join(' ');
  const up = v.at(-1) >= v[0];
  const c = up ? 'var(--up)' : 'var(--down)';
  const id = `g${++gradId}`;
  const lines = lv.map((l) => `
    <line x1="0" x2="${W}" y1="${Y(l.y).toFixed(1)}" y2="${Y(l.y).toFixed(1)}" stroke="${l.c}" stroke-width="1" stroke-dasharray="3 4" opacity=".85"/>
    <rect x="${W + 4}" y="${(Y(l.y) - 8).toFixed(1)}" width="${padR - 6}" height="16" rx="4" fill="${l.c}" opacity=".16"/>
    <text x="${W + 4 + (padR - 6) / 2}" y="${(Y(l.y) + 3.5).toFixed(1)}" text-anchor="middle" fill="${l.c}" font-size="10" font-weight="600">${esc(l.label)}</text>`).join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${up ? '#2fd480' : '#f2555a'}" stop-opacity=".22"/><stop offset="1" stop-color="${up ? '#2fd480' : '#f2555a'}" stop-opacity="0"/></linearGradient></defs>
    <polygon fill="url(#${id})" points="0,${h} ${line} ${W},${h}"/>
    <polyline fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke" points="${line}"/>
    <circle cx="${X(v.length - 1).toFixed(1)}" cy="${Y(v.at(-1)).toFixed(1)}" r="3.5" fill="${c}"/>
    ${lines}
    ${showMinMax ? `<text x="4" y="12" fill="var(--text-3)" font-size="10">${num(max - pad)}</text><text x="4" y="${h - 4}" fill="var(--text-3)" font-size="10">${num(min + pad)}</text>` : ''}
  </svg>`;
}

function ring(pct, color) {
  const r = 22;
  const C = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, pct || 0));
  return `<div class="ring"><svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="${r}" fill="none" stroke="var(--surface-3)" stroke-width="5"/>
    <circle cx="26" cy="26" r="${r}" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" stroke-dasharray="${(C * p) / 100} ${C}"/></svg><b>${Math.round(p)}%</b></div>`;
}

const RACE = { drift: '#f5a524', spy: '#4ea8ff', qqq: '#a78bfa', random: '#7d8693' };
const RACE_SHORT = { drift: 'Rule', spy: 'SPY', qqq: 'QQQ', random: 'Random' };
/** All accounts on one scale, labelled at the line ends. */
function raceChart(accounts, { w = 358, h = 176 } = {}) {
  const all = accounts.flatMap((a) => a.curve); const start = accounts[0].curve[0];
  let min = Math.min(...all, start * 0.99); let max = Math.max(...all, start * 1.01);
  const pad = (max - min) * 0.06; min -= pad; max += pad;
  const W = w - 58; const Y = (v) => h - ((v - min) / (max - min)) * h;
  const ends = accounts.map((a) => ({ id: a.id, y: Y(a.curve.at(-1)) })).sort((p, q) => p.y - q.y);
  ends.forEach((e, i) => { e.t = Math.max(e.y, i ? ends[i - 1].t + 14 : 8); });
  const over = ends.at(-1).t - (h - 6); if (over > 0) for (let i = ends.length - 1; i >= 0; i--) ends[i].t = Math.min(ends[i].t, i === ends.length - 1 ? h - 6 : ends[i + 1].t - 14);
  const line = (a) => a.curve.map((v, i) => `${((i / Math.max(1, a.curve.length - 1)) * W).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="Value of each account since the start">
    <line x1="0" x2="${W}" y1="${Y(start).toFixed(1)}" y2="${Y(start).toFixed(1)}" stroke="var(--hairline-2)" stroke-dasharray="3 4"/>
    ${[...accounts].reverse().map((a) => `<polyline fill="none" stroke="${RACE[a.id]}" stroke-width="${a.id === 'drift' ? 2.4 : 1.5}" stroke-linejoin="round" points="${line(a)}"/>`).join('')}
    ${ends.map((e) => `<text x="${W + 7}" y="${(e.t + 4).toFixed(1)}" fill="${RACE[e.id]}" font-size="12" font-weight="600">${RACE_SHORT[e.id]}</text>`).join('')}</svg>`;
}

/* ==========================================================================
   Shared components
   ========================================================================== */
const empty = (ic, title, text) => `<div class="empty">${icon(ic)}<b>${esc(title)}</b>${esc(text)}</div>`;
const sectionHead = (title, right = '') => `<div class="section-head"><div class="section-title">${esc(title)}</div>${right}</div>`;
const badge = (sym, side = '') => `<div class="ticker-badge ${side}">${esc(sym.slice(0, 4))}</div>`;
const changePill = (pct) => `<span class="change-pill ${pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat'}">${sPct(pct)}</span>`;

function impactBars(n) {
  return `<span class="impact" title="Impact ${n}/5">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= n ? 'on' : ''}" style="height:${4 + i * 2}px"></i>`).join('')}</span>`;
}

function positionItem(p) {
  const long = p.side === 'long';
  const lo = Math.min(p.stop, p.target ?? p.stop);
  const hi = Math.max(p.stop, p.target ?? p.stop);
  const at = (x) => Math.max(0, Math.min(100, ((x - lo) / (hi - lo || 1)) * 100));
  return `<button class="position" data-action="quote" data-sym="${esc(p.symbol)}">
    <div style="display:flex;gap:12px;align-items:center">
      ${badge(p.symbol, p.side)}
      <div class="row-main">
        <div class="row-title">${esc(p.symbol)} <span class="pill ${long ? 'up' : 'down'}">${long ? 'Long' : 'Short'} ${p.qty}</span></div>
        <div class="row-sub num">Avg ${num(p.entry_price)} · Last ${num(p.price)}</div>
      </div>
      <div class="row-end num"><div class="v ${tone(p.unrealized)}">${sUsd(p.unrealized)}</div><div class="s ${tone(p.unrealized)}">${sPct(p.unrealizedPct)}${p.rNow != null ? ` · ${p.rNow > 0 ? '+' : ''}${num(p.rNow, 1)}R` : ''}</div></div>
    </div>
    <div class="track ${long ? '' : 'rev'}"><span class="mk entry" style="left:${at(p.entry_price)}%"></span><span class="mk" style="left:${at(p.price)}%"></span></div>
    <div class="track-labels num"><span>${long ? 'Stop' : 'Target'} ${num(long ? p.stop : p.target)}</span><span>${long ? 'Target' : 'Stop'} ${num(long ? p.target : p.stop)}</span></div>
  </button>`;
}

function decisionItem(d) {
  const v = d.decision || (d.status === 'deliberating' ? null : d.status.toUpperCase());
  const o = d.outcome;
  const sub = d.kind === 'exit-review' ? `Exit review · ${d.summary || d.trigger || ''}` : d.summary || d.trigger || '';
  return `<button class="row" data-action="decision" data-id="${d.id}">
    ${badge(d.symbol, v === 'LONG' ? 'long' : v === 'SHORT' ? 'short' : '')}
    <div class="row-main">
      <div class="row-title">${esc(d.symbol)} ${v ? verdictPill(v) : '<span class="pill accent">Debating</span>'}${d.executed && d.kind === 'entry' ? '<span class="pill">Traded</span>' : ''}</div>
      <div class="row-sub">${esc(sub)}</div>
      ${o ? `<div class="row-sub ${o.kind === 'pass' ? (o.sign > 0 ? 'accent' : o.sign < 0 ? 'up' : '') : tone(o.sign)}" style="margin-top:3px">${o.kind === 'pass' ? (!o.sign ? 'Flat since' : d.decision === 'PASS' ? (o.sign > 0 ? 'Missed winner' : 'Good pass') : o.sign > 0 ? 'Right call' : 'Wrong call') : o.sign > 0 ? 'Winner' : 'Loser'}${o.r != null ? ` · ${o.r > 0 ? '+' : ''}${num(o.r, 2)}R` : ''}</div>` : ''}
    </div>
    <div class="row-end">${d.kind === 'entry' && d.confidence != null && v !== 'ERROR' ? `<div class="v num">${Math.round(d.confidence)}%</div>` : ''}<div class="s faint">${ago(d.created_at)}</div></div>
  </button>`;
}

function newsItem(n) {
  const s = n.sentiment;
  const label = !n.analyzed ? '<span class="pill">Scoring</span>' : s > 0.15 ? '<span class="pill up">Bullish</span>' : s < -0.15 ? '<span class="pill down">Bearish</span>' : '<span class="pill">Neutral</span>';
  return `<a class="news-card" href="${esc(n.link)}" target="_blank" rel="noopener">
    <div class="news-meta"><span>${esc(n.publisher)}</span><span>·</span><span>${ago(n.published_at)}</span></div>
    <div class="news-title">${esc(n.title)}</div>
    ${n.summary ? `<div class="news-sum">${esc(n.summary)}</div>` : ''}
    <div class="news-foot">${n.tickers.slice(0, 4).map((t) => `<span class="tchip" data-action="quote" data-sym="${esc(t)}">${esc(t)}</span>`).join('')}${n.id.startsWith('sec-') ? '<span class="pill info">Filing</span>' : ''}${label}${n.analyzed ? impactBars(n.impact) : ''}</div>
  </a>`;
}

/* ==========================================================================
   Council transcript (timeline)
   ========================================================================== */
function cleanText(m) {
  let t = m.text || '';
  if (m.agent === 'technical') t = t.replace(/\nPLAN .*$/s, '').replace(/\s*Plan (LONG|SHORT) [^]*?\(2R\)\./, '');
  if (m.agent === 'chair') t = t.replace(/^[A-Z]+(?: \d+ [A-Z.]+)? — confidence \d+%\.\n?/, '').replace(/^(HOLD|EXIT) — /, '');
  return esc(t).replace(/^• /gm, '<span class="faint">•</span> ');
}

function turn(m) {
  const a = agent(m.agent);
  const plan = m.agent === 'technical' && m.data?.plan?.bias && m.data.plan.bias !== 'none' ? m.data.plan : null;
  const showMeter = ['technical', 'bull', 'bear', 'scout'].includes(m.agent) && m.conviction != null;
  return `<div class="turn">${avatar(m.agent)}
    <div>
      <div class="turn-head"><span class="turn-name" style="color:${a.c}">${esc(a.name)}</span>
        ${m.agent === 'risk' ? (m.stance > 0 ? '<span class="pill up">Approved</span>' : '<span class="pill down">Veto</span>') : ''}
        <span class="turn-model">${esc(shortModel(m.model))}</span></div>
      <div class="turn-text">${cleanText(m)}</div>
      ${plan ? `<div class="signals"><span class="signal">Entry <b class="num">${num(plan.entry)}</b></span><span class="signal" style="color:var(--down)">Stop <b class="num">${num(plan.stop)}</b></span><span class="signal" style="color:var(--up)">Target <b class="num">${num(plan.target)}</b></span></div>` : ''}
      ${showMeter ? `<div class="meter" style="--c:${a.c}">${m.agent === 'bear' ? 'Against' : m.agent === 'technical' ? 'Setup quality' : m.agent === 'scout' ? 'Signal score' : 'Conviction'}<div class="meter-bar"><i style="width:${Math.min(100, m.conviction * 10)}%"></i></div><span class="num">${num(m.conviction, 1)}/10</span></div>` : ''}
    </div></div>`;
}
const shortModel = (m) => (!m || m === 'rules' ? 'rules' : m.split('/').pop());

function debateSummary(msgs) {
  const bull = msgs.find((m) => m.agent === 'bull');
  const bear = msgs.find((m) => m.agent === 'bear');
  if (!bull || !bear) return '';
  return `<div class="debate">
    <div class="side"><span class="up" style="font-weight:650">Bull ${num(bull.conviction, 1)}</span><div class="bar"><i style="width:${bull.conviction * 10}%;background:var(--up)"></i></div></div>
    <div class="vs">VS</div>
    <div class="side r"><span class="down" style="font-weight:650">${num(bear.conviction, 1)} Bear</span><div class="bar"><i style="width:${bear.conviction * 10}%;background:var(--down)"></i></div></div>
  </div>`;
}

function verdictBlock(msgs, decision) {
  const chair = msgs.find((m) => m.agent === 'chair');
  if (!chair) return '';
  const v = chair.data?.decision || (chair.text.match(/^(\w+)/) || [])[1];
  const conf = chair.data?.confidence ?? (decision?.confidence || 0);
  const color = v === 'LONG' || v === 'HOLD' ? 'var(--up)' : v === 'SHORT' || v === 'EXIT' ? 'var(--down)' : 'var(--text-3)';
  const executed = decision?.executed && decision.qty;
  const sub = v === 'PASS' ? 'No trade — capital preserved' : v === 'EXIT' ? 'Position closed' : v === 'HOLD' ? 'Position kept' : executed ? `${decision.qty} shares · executed` : S.state?.engine?.councilTrades ? 'Approved' : 'Opinion only, no trade placed';
  return `<div class="verdict">${decision?.kind === 'exit-review' ? avatar('chair') : ring(conf, color)}
    <div style="flex:1"><div class="faint" style="font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.04em">Chair's verdict</div>
      <div class="verdict-label" style="color:${color}">${esc(v === 'LONG' ? 'Buy' : v === 'SHORT' ? 'Sell short' : v ? v[0] + v.slice(1).toLowerCase() : '')}</div>
      <div class="muted" style="font-size:13px">${esc(sub)}</div></div></div>`;
}

function sessionCard(sess, { compactHead = false } = {}) {
  const msgs = sess.messages || [];
  const chairDone = msgs.some((m) => m.agent === 'chair');
  return `<div class="card">
    ${compactHead ? '' : `<div class="session-head">${badge(sess.symbol)}<div class="row-main"><div class="row-title">${esc(sess.symbol)} ${sess.done ? '' : '<span class="pill up">Live</span>'}</div>
      <div class="row-sub">${esc(prettyTrigger(sess.trigger))}${sess.at ? ` · ${ago(sess.at)}` : ''}</div></div>
      ${sess.decisionId ? `<button class="btn secondary sm" data-action="decision" data-id="${sess.decisionId}">Details</button>` : ''}</div><div class="divider"></div>`}
    <div class="timeline" style="padding-top:14px">${msgs.map(turn).join('')}
      ${!sess.done && !chairDone ? `<div class="turn">${avatar('chair')}<div><div class="typing"><span></span><span></span><span></span></div></div></div>` : ''}
    </div>
    ${debateSummary(msgs)}
    ${verdictBlock(msgs, sess.decision)}
  </div>`;
}

/* ==========================================================================
   Paper test
   ========================================================================== */
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const asDay = (d, o) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
const dayName = (d) => asDay(d, { weekday: 'short', month: 'short', day: 'numeric' });
const shortDay = (d) => asDay(d, { month: 'short', day: 'numeric' });

const problemCard = (L) => (L.error ? `<div class="card card-pad warn">${icon('alert', 'sm')}<div>Prices could not be recorded: ${esc(L.error)}. The app keeps trying and will catch up.</div></div>` : '');

function verdictCard(L) {
  const V = L.rule.verdict; const v = L.verdict;
  const bar = (n, of) => `<div class="meter-bar"><i style="width:${Math.min(100, (n / of) * 100)}%"></i></div>`;
  const check = (ok, text) => `<div class="check ${L.sessions ? (ok ? 'yes' : 'no') : ''}">${icon(L.sessions ? (ok ? 'check' : 'x') : 'clock', 'sm')}<span>${text}</span></div>`;
  return `<div class="card card-pad">
    <div class="row-title">${v.ready ? (v.passed ? 'Passed the live test' : 'Did not pass the live test') : 'Too early to judge'}</div>
    <div class="muted" style="font-size:13px;margin-top:2px">${v.ready ? (v.passed ? 'A good sign, but one year is not proof.' : 'The rule missed at least one of the marks set before the start.') : 'These marks were set before the first trade. All three must hold at the end.'}</div>
    <div class="progress num" style="--c:var(--accent)"><span>${Math.min(L.sessions, V.sessions)} of ${V.sessions} days</span>${bar(L.sessions, V.sessions)}</div>
    <div class="progress num" style="--c:var(--accent)"><span>${Math.min(v.trades, V.trades)} of ${V.trades} trades</span>${bar(v.trades, V.trades)}</div>
    <div class="checks">${check(v.checks.spy, 'Ahead of SPY')}${check(v.checks.qqq, 'Ahead of QQQ')}${check(v.checks.random, `Ahead of ${V.beatRandomPct}% of random pickers`)}</div></div>`;
}

function auditCard(L) {
  const one = (label, a) => `<div class="kpi"><div class="kpi-label">${label}</div><div class="kpi-value num ${tone(a.vsSpy)}">${a.n ? sPct(a.vsSpy * 100, 1) : '—'}</div><div class="kpi-sub num">${a.n ? `average vs SPY, ${a.n} finished` : 'none finished yet'}</div></div>`;
  return `<div class="kpis">${one('Jumps it bought', L.audit.taken)}${one('Jumps it skipped', L.audit.skipped)}</div>
    <div class="note">Each jump is followed for ${L.rule.holdSessions} trading days, bought or not. If skipped ones keep doing better, the volume filter isn't helping.</div>`;
}

const NEWS = { strong: ['Strong news', 'up'], neutral: ['Neutral news', 'info'], weak: ['Weak news', 'down'], insufficient: ['Unclear news', ''], pending: ['Reading', 'accent'] };
const WHY_NOT = { no_key: 'no AI key', capped: 'monthly limit reached', failed: 'the AI call failed', late: 'recorded after the next open' };
const CATALYST = { earnings: 'Earnings', raised_outlook: 'Raised outlook', deal_or_contract: 'Deal or contract', merger_or_sale: 'Merger or sale', product_or_approval: 'Product or approval', legal_or_regulatory: 'Legal or regulatory', management: 'Management', analyst: 'Analyst opinion', sector_or_market: 'Sector or market move', speculation: 'Speculation', unknown: 'Unknown' };
const FLAG = { selling_new_shares: 'Selling new shares', debt_or_cash_problem: 'Debt or cash problem', one_off_gain: 'One-off gain', not_binding: 'Not binding', accounting_concern: 'Accounting concern', mixed_results: 'Mixed results', rumor_only: 'Rumor only', old_news: 'Old news' };
const newsPill = (n) => (NEWS[n] ? `<span class="pill ${NEWS[n][1]}">${NEWS[n][0]}</span>` : '');

const HEALTH = { ok: ['Working', 'up'], warn: ['Check', 'accent'], bad: ['Stopped', 'down'], wait: ['Waiting', ''], off: ['Off', ''] };
const worst = (H) => (H.items.some((i) => i.status === 'bad') ? 'bad' : H.items.some((i) => i.status === 'warn') ? 'warn' : 'ok');
const span = (ms) => (ms < 3600e3 ? `${Math.max(1, Math.round(ms / 60e3))} min` : ms < 48 * 3600e3 ? plural(Math.round(ms / 3600e3), 'hour') : plural(Math.round(ms / 864e5), 'day'));
/** Shown on the home tab only when something needs you. */
function healthAlert() {
  const bad = S.health?.items.filter((i) => i.status === 'bad') || [];
  return bad.length ? `<button class="card reader warn" data-action="health">${icon('alert', 'sm')}<div><b>${esc(bad[0].name)}</b>: ${esc(bad[0].text || 'stopped working')}${bad.length > 1 ? `, and ${bad.length - 1} more` : ''}</div></button>` : '';
}
async function loadHealth() { try { S.health = await api('/api/health'); } catch { /* keep the last one */ } }

async function showHealth() {
  await loadHealth(); const H = S.health; if (!H) return;
  openSheet('System health', `
    <div class="list health">${H.items.map((i) => `<div class="row plain"><div class="row-main"><div class="row-title">${esc(i.name)}</div>
      <div class="row-sub">${[i.text && esc(i.text), i.at && `last ${ago(i.at)}`, i.fails && `${plural(i.fails, 'failed request')} today`].filter(Boolean).join(' · ') || 'No problems'}</div></div>
      <span class="pill ${HEALTH[i.status][1]}">${HEALTH[i.status][0]}</span></div>`).join('')}</div>
    <div class="note">Running for ${span(Date.now() - H.upSince)}, started ${plural(H.boots, 'time')} since ${dateTime(H.first)}.${H.wasOffFor > 600e3 ? ` It was off for ${span(H.wasOffFor)} before this start.` : ''}</div>
    <div class="section">${sectionHead('Backups')}<div class="card card-pad"><div class="muted" style="font-size:14px">The server makes a checked copy every day and keeps 14. Those sit on the same disk, so save your own copy each week.</div>
      <button class="btn block" style="margin-top:14px" data-action="backup">Download a copy</button>
      <button class="btn secondary block" style="margin-top:8px" data-action="restore">Restore from a copy</button></div></div>`);
}

async function downloadBackup() {
  const res = await fetch('/api/backup', { headers: token ? { 'x-token': token } : {} });
  if (!res.ok) throw new Error('The copy could not be made');
  const blob = await res.blob(); const name = `council-terminal-${new Date().toISOString().slice(0, 10)}.db.gz`;
  const file = new File([blob], name, { type: 'application/gzip' });
  if (/iPhone|iPad/.test(navigator.userAgent) && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60e3); toast('Copy saved', 'check');
}

function restoreBackup() {
  const pick = document.createElement('input'); pick.type = 'file';
  pick.onchange = async () => {
    const f = pick.files[0];
    if (!f || !confirm(`Replace everything on the server with ${f.name}? The current records are set aside on the server, not deleted.`)) return;
    try {
      const res = await fetch('/api/restore', { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...(token ? { 'x-token': token } : {}) }, body: f });
      const j = await res.json(); if (!res.ok) throw new Error(j.error);
      toast(`Restored to ${j.lastDay || 'an empty start'}. Restarting`, 'check', 6000); setTimeout(() => location.reload(), 12000);
    } catch (e) { toast(e.message, 'alert', 6000); }
  };
  pick.click();
}

function readerCard(L) {
  const R = L.reader;
  const status = !R.key ? ['No AI key', 'accent'] : R.error ? ['Problem', 'down'] : R.spent + 0.1 > R.cap ? ['Limit reached', 'accent'] : ['Reading', 'up'];
  return `<button class="card reader" data-action="lab-reader">
    <div style="display:flex;gap:8px;align-items:center;justify-content:space-between"><div class="row-title">${plural(R.recorded, 'jump')} recorded</div><span class="pill ${status[1]}">${status[0]}</span></div>
    <div class="muted" style="font-size:13px;margin-top:4px">${R.key ? 'After each jump, AI reads the company\'s filings and headlines and labels the reason. It never trades.' : 'Headlines and filings are being saved. Add an OpenRouter key on the server so AI can read them.'}</div>
    <div class="progress num" style="--c:var(--accent)"><span>${R.judged} of ${R.needed}</span><div class="meter-bar"><i style="width:${Math.min(100, (R.judged / R.needed) * 100)}%"></i></div></div></button>`;
}

function showReader() {
  const R = S.lab.reader; const T = R.tests;
  const ask = (result, q, a) => { const ok = R.judged >= R.needed ? result : null; return `<div class="check ${ok == null ? '' : ok ? 'yes' : 'no'}" style="align-items:flex-start">${icon(ok == null ? 'clock' : ok ? 'check' : 'x', 'sm')}<div><div style="color:var(--text)">${q}</div><div class="faint" style="font-size:13px">${a}</div></div></div>`; }; // no ticks or crosses before the review
  const table = (list, name) => `<div class="list">${list.map((g) => `<div class="row plain"><div class="row-main"><div class="row-title">${name(g.name)}</div><div class="row-sub num">${g.finished} of ${g.n} finished${g.wins == null ? '' : `, ${Math.round(g.wins * 100)}% beat SPY`}</div></div><div class="row-end num"><div class="v ${tone(g.vsSpy)}">${g.vsSpy == null ? '—' : sPct(g.vsSpy * 100, 1)}</div><div class="s faint">vs SPY</div></div></div>`).join('')}</div>`;
  const missed = Object.entries(R.missed).map(([k, n]) => `${n}: ${WHY_NOT[k]}`).join(', ');
  openSheet('News reader', `
    <div class="card card-pad"><div class="row-title">${R.judged >= R.needed ? 'Ready for its first review' : `First review at ${R.needed} finished jumps`}</div>
      <div class="muted" style="font-size:13px;margin-top:2px">These questions were fixed before the first reading. Early answers mean little.</div>
      <div class="checks" style="gap:14px">
        ${ask(T.sorts.ok, 'Can it tell strong jumps from weak ones?', T.sorts.gap == null ? 'Needs finished strong and weak jumps' : `Strong minus weak: ${sPct(T.sorts.gap * 100, 1)}${T.sorts.range ? `, likely between ${sPct(T.sorts.range[0] * 100, 1)} and ${sPct(T.sorts.range[1] * 100, 1)}` : ', too few to give a range'}`)}
        ${ask(T.beatsSpy.ok, 'Do its strong jumps beat SPY?', T.beatsSpy.value == null ? 'None finished yet' : `${sPct(T.beatsSpy.value * 100, 1)} on average over ${S.lab.rule.holdSessions} trading days`)}
        ${ask(T.improves.ok, 'Would skipping weak news improve the account?', T.improves.ok == null ? 'Same as the rule so far' : `${usd(T.improves.filtered, 0)} after AI costs, against ${usd(T.improves.rule, 0)}. Worst drop ${sPct(T.improves.filteredDrop * 100, 1)}, against ${sPct(T.improves.ruleDrop * 100, 1)}`)}
      </div></div>
    <div class="section" style="margin-top:20px">${sectionHead('Your check')}<div class="card card-pad"><div class="row-title num">${Math.min(R.checks.checked, R.checks.of)} of ${R.checks.of} readings checked</div>
      <div class="muted" style="font-size:13px;margin-top:2px">${R.checks.checked ? `You agreed with ${R.checks.right} of ${R.checks.checked}. ` : ''}Compare each reading with its sources before trusting the labels.</div>
      ${R.checks.next && R.checks.checked < R.checks.of ? `<button class="btn block" style="margin-top:14px" data-action="lab-read" data-sym="${esc(R.checks.next.symbol)}" data-date="${esc(R.checks.next.date)}">Check the next one</button>` : ''}</div></div>
    <div class="section">${sectionHead('By label')}${table(R.labels, (n) => NEWS[n][0])}</div>
    ${R.catalysts.length ? `<div class="section">${sectionHead('By reason')}${table(R.catalysts, (n) => CATALYST[n])}</div>` : ''}
    ${R.insiders.n ? `<div class="section">${sectionHead('Insiders bought in the last 90 days')}${table([R.insiders], () => 'Insider buying')}</div>` : ''}
    <div class="section">${sectionHead('Running')}<div class="card"><div class="stats">
      <div class="stat"><span>Recorded</span><span>${R.recorded}</span></div><div class="stat"><span>Read by AI</span><span>${R.read}</span></div>
      <div class="stat"><span>Waiting</span><span>${R.waiting}</span></div><div class="stat"><span>Spent this month</span><span>${usd(R.spent)} of ${usd(R.cap, 0)}</span></div></div></div>
      <div class="note">${R.coverage != null ? `AI has read ${Math.round(R.coverage * 100)}% of jumps since it started. ${R.coverage < 0.9 ? 'That is low, so read the results with care. ' : ''}` : ''}${missed ? `Not read: ${esc(missed)}. ` : ''}${R.error ? `Last problem: ${esc(R.error)}. ` : ''}Model ${esc(shortModel(R.model))}, spec ${esc(R.spec)}.</div></div>`);
}

async function showRead(symbol, date) {
  const { read: r } = await api(`/api/lab/read?symbol=${encodeURIComponent(symbol)}&date=${date}`);
  if (!r) return showQuote(symbol);
  const a = r.reading; const words = { high: 'High', medium: 'Medium', low: 'Low', not_stated: 'Not stated', new: 'New', partly_new: 'Partly new', old: 'Old' };
  const F = r.facts;
  openSheet(`${badge(symbol)}<div style="min-width:0"><div>${esc(symbol)} ${newsPill(r.status === 'read' ? r.label : r.status)}</div><div class="faint" style="font-size:12px;font-weight:500">Jumped ${shortDay(date)}, beat SPY by ${num(r.market.over * 100, 1)}%</div></div>`, `
    ${a ? `<div class="card card-pad"><div style="font-size:15px;line-height:1.5">${esc(a.reason)}</div>
      ${a.label !== a.aiLabel ? '<div class="note" style="margin-left:0">The AI said strong, but its quotes were not found in the sources, so it was marked unclear.</div>' : ''}</div>
      <div class="card" style="margin-top:12px"><div class="stats"><div class="stat"><span>Reason</span><span>${CATALYST[a.catalyst]}</span></div><div class="stat"><span>Size for company</span><span>${words[a.materiality]}</span></div>
      <div class="stat"><span>Is it new?</span><span>${words[a.novelty]}</span></div><div class="stat"><span>Volume</span><span>${num(r.market.times, 1)}x</span></div></div></div>
      ${a.flags.length ? `<div class="section" style="margin-top:20px">${sectionHead('Red flags')}<div class="signals">${a.flags.map((f) => `<span class="pill down">${FLAG[f]}</span>`).join('')}</div></div>` : ''}
      <div class="section" style="margin-top:20px">${sectionHead('Evidence')}${a.evidence.length ? a.evidence.map((e) => `<div class="card card-pad quote"><div>“${esc(e.quote)}”</div><div class="faint">${e.found ? `Found word for word in source ${e.source}` : 'Not found in the source'}</div></div>`).join('') : '<div class="muted">No quotes given.</div>'}
      ${a.uncertainty ? `<div class="note">${esc(a.uncertainty)}</div>` : ''}</div>`
      : `<div class="card card-pad muted">${r.status === 'pending' ? 'Waiting for the AI to read it before the next open.' : `Not read by AI: ${WHY_NOT[r.status]}.`}</div>`}
    ${F.earnings || F.insiders ? `<div class="section" style="margin-top:20px">${sectionHead('Hard facts')}<div class="card">
      ${F.earnings ? `<div class="setting"><div class="setting-label">Latest earnings per share</div><div class="num">${num(F.earnings.actual)} vs ${num(F.earnings.estimate)} expected</div></div>` : ''}
      ${F.insiders ? `<div class="setting"><div class="setting-label">Insider trades, 90 days</div><div class="num">${plural(F.insiders.buys, 'buy')}, ${plural(F.insiders.sells, 'sale')}</div></div>` : ''}</div></div>` : ''}
    <div class="section">${sectionHead('Sources', `<span class="section-meta">${r.sources.length}</span>`)}${r.sources.length ? `<div class="list">${r.sources.map((x, i) => `<a class="row plain" href="${esc(/^https:/.test(x.link) ? x.link : '#')}" target="_blank" rel="noopener"><div class="row-main"><div class="setting-label">${i + 1}. ${esc(x.title)}</div><div class="row-sub">${esc(x.publisher)}, ${dateTime(x.publishedAt)}</div></div></a>`).join('')}</div>` : '<div class="muted">None saved.</div>'}</div>
    <div class="note">Saved ${dateTime(r.recordedAt)}${r.analysedAt ? `, read ${dateTime(r.analysedAt)} by ${esc(shortModel(r.model))}` : ''}. This record can't be edited.</div>`,
  a ? `<div style="display:flex;gap:8px"><button class="btn ${r.check === 0 ? '' : 'secondary'}" style="flex:1" data-action="lab-check" data-ok="0" data-sym="${esc(symbol)}" data-date="${esc(date)}">Looks wrong</button><button class="btn ${r.check === 1 ? '' : 'secondary'}" style="flex:1" data-action="lab-check" data-ok="1" data-sym="${esc(symbol)}" data-date="${esc(date)}">Looks right</button></div>`
    : `<button class="btn secondary block" data-action="quote" data-sym="${esc(symbol)}">View ${esc(symbol)}</button>`);
}

const JUMP = { taken: ['Bought', 'up'], extended: ['Held longer', 'info'], volume: ['Skipped', ''], full: ['Skipped', ''] };
function jumpItem(g) {
  const [label, c] = JUMP[g.result];
  const why = g.result === 'full' ? 'all 10 slots were full' : `volume ${num(g.times, 1)}x normal`;
  return `<button class="row" data-action="lab-read" data-sym="${esc(g.symbol)}" data-date="${esc(g.date)}">${badge(g.symbol)}
    <div class="row-main"><div class="row-title">${esc(g.symbol)} <span class="pill ${c}">${label}</span>${newsPill(g.news)}</div><div class="row-sub num wrap">${shortDay(g.date)}, beat SPY by ${num(g.over * 100, 1)}%<br>${cap(why)}</div></div>
    <div class="row-end num">${g.ret == null ? '<div class="s faint">Next open</div>' : `<div class="v ${tone(g.ret - g.spy)}">${sPct((g.ret - g.spy) * 100, 1)}</div><div class="s faint">${g.finished ? 'vs SPY' : 'so far'}</div>`}</div></button>`;
}
const labTrade = (t) => `<button class="row" data-action="quote" data-sym="${esc(t.symbol)}">${badge(t.symbol, t.pnl >= 0 ? 'long' : 'short')}
  <div class="row-main"><div class="row-title">${esc(t.symbol)}</div><div class="row-sub num wrap">${shortDay(t.inDate)} to ${shortDay(t.outDate)}<br>${num(t.inPrice)} → ${num(t.outPrice)}</div></div>
  <div class="row-end num"><div class="v ${tone(t.pnl)}">${sUsd(t.pnl, 0)}</div><div class="s ${tone(t.ret - t.spy)}">${sPct((t.ret - t.spy) * 100, 1)} vs SPY</div></div></button>`;

function ruleCard(L) {
  const R = L.rule;
  return `${sectionHead('The locked rule', `<span class="section-meta">Attempt ${L.attempt}</span>`)}<div class="card card-pad rule">
    <p>After each close, find large stocks that beat SPY by more than ${R.upOverSpy * 100}% that day on over ${R.volumeTimes} times their normal volume.</p>
    <p>Buy at the next open with ${100 / R.slots}% of the account and sell after ${R.holdSessions} trading days. Up to ${R.slots} stocks at once. Spare money sits in SPY.</p>
    <p class="faint">${R.stocks} stocks, ${R.costPerSide * 100}% cost per trade. Lock code ${esc(L.hash)}: any change to the rule starts a new attempt from zero.${L.missing.length ? ` No prices found for ${esc(L.missing.join(', '))}.` : ''}</p></div>`;
}

function oldCouncil() {
  const a = S.state.account;
  if (!a.positions.length && !S.closed.length) return '';
  return `<div class="section">${sectionHead('Old council account', `<span class="section-meta num">${usd(a.equity, 0)}</span>`)}
    ${a.positions.length ? `<div class="list">${a.positions.map(positionItem).join('')}</div>` : ''}
    ${S.closed.length ? '<button class="btn secondary block" style="margin-top:12px" data-action="history">Past council trades</button>' : ''}</div>`;
}

/* ==========================================================================
   Screens
   ========================================================================== */
const VIEWS = {
  portfolio() {
    const L = S.lab;
    if (!S.state || !L) return skeleton();
    if (!L.enabled) return `<div class="card">${empty('clock', 'Paper test is off', 'It needs real prices, so it does not run on the simulated market.')}</div>`;
    if (L.waiting) return `<div class="card">${empty('lock', 'The rule is locked', `The test starts from the close on ${dayName(L.firstClose)}. Its first trades can happen at the open on ${dayName(L.firstOpen)}.`)}</div>${healthAlert() || problemCard(L)}${ruleCard(L)}`;
    const by = Object.fromEntries(L.accounts.map((a) => [a.id, a]));
    const me = by.drift;
    const [dollars, cents] = num(me.value, 2).split('.');
    const lead = (me.value - by.spy.value) / L.rule.startingCash;
    const names = L.next ? L.next.buy.length + L.next.sell.length : 0;
    return `
      <div class="card hero-card">
        <div class="hero">
          <div class="hero-label">Ride big up days <span class="pill">${L.live ? 'Live' : 'At the close'}</span></div>
          <div class="hero-value num">$${dollars}<span class="cents">.${cents} ${L.rule.currency}</span></div>
          <div class="hero-delta num"><span class="${tone(me.ret)}">${sPct(me.ret * 100)}</span><span class="faint">since start</span>${L.sessions ? `<span class="faint">·</span><span class="${tone(lead)}">${sPct(lead * 100)}</span><span class="faint">vs SPY</span>` : ''}</div>
          <div class="race">${me.curve.length > 2 ? raceChart(L.accounts) : '<div class="chart-empty">The chart starts after the first two trading days</div>'}</div>
        </div>
      </div>
      ${healthAlert() || problemCard(L)}

      <div class="section">
        ${sectionHead('Scoreboard', `<span class="section-meta">${plural(L.sessions, 'trading day')}</span>`)}
        <div class="list">${[...L.accounts].sort((a, b) => b.value - a.value).map((a) => `<div class="row plain board">
          <span class="key" style="background:${RACE[a.id]}"></span>
          <div class="row-main"><div class="row-title">${esc(a.name)}</div><div class="row-sub num">Worst drop ${sPct(a.drop * 100, 1)}</div></div>
          <div class="row-end num"><div class="v">${usd(a.value, 0)}</div><div class="s ${tone(a.ret)}">${sPct(a.ret * 100)}</div></div></div>`).join('')}</div>
        <div class="note">Every account started with ${usd(L.rule.startingCash, 0)} ${L.rule.currency} on ${dayName(L.start)}. ${L.random.n && L.sessions ? `The rule is ahead of ${L.random.beat} of ${L.random.n} random stock pickers.` : ''}</div>
      </div>

      <div class="section">${verdictCard(L)}</div>

      ${L.next ? `<div class="section">
        ${sectionHead('Next open', `<span class="section-meta">${dayName(L.next.on)}</span>`)}
        ${names ? `<div class="list">${[...L.next.buy.map((x) => [x, 'Buy', 'up']), ...L.next.sell.map((x) => [x, 'Sell', 'down'])].map(([x, w, c]) => `<button class="row" data-action="quote" data-sym="${esc(x)}">${badge(x)}<div class="row-main"><div class="row-title">${esc(x)}</div><div class="row-sub">${w === 'Buy' ? 'Big up day on heavy volume' : 'Holding period is over'}</div></div><span class="pill ${c}">${w}</span></button>`).join('')}</div>` : `<div class="card card-pad muted">No trades planned. The rule checks ${L.rule.stocks} large stocks after every close.</div>`}
      </div>` : ''}

      <div class="section">
        ${sectionHead('Holdings', `<span class="section-meta">${plural(L.positions.length, 'stock')}, ${Math.round(L.inSpy * 100)}% in SPY</span>`)}
        ${L.positions.length ? `<div class="list">${L.positions.map((p) => `<button class="row" data-action="quote" data-sym="${esc(p.symbol)}">${badge(p.symbol, p.pnl >= 0 ? 'long' : 'short')}
          <div class="row-main"><div class="row-title">${esc(p.symbol)}</div><div class="row-sub num wrap">Bought ${shortDay(p.inDate)} at ${num(p.inPrice)}<br>${p.sessionsLeft ? `${plural(p.sessionsLeft, 'day')} left` : 'Sells next open'}</div></div>
          <div class="row-end num"><div class="v ${tone(p.pnl)}">${sUsd(p.pnl, 0)}</div><div class="s ${tone(p.ret)}">${sPct(p.ret * 100, 1)}</div></div></button>`).join('')}</div>` : `<div class="card">${empty('briefcase', 'No stocks yet', 'All the money waits in SPY until a large stock jumps on heavy volume.')}</div>`}
      </div>

      <div class="section">
        ${sectionHead('Taken and skipped', L.log.length ? '<button class="section-link" data-action="lab-log">See all</button>' : '')}
        ${auditCard(L)}
        ${L.log.length ? `<div class="list" style="margin-top:12px">${L.log.slice(0, 5).map(jumpItem).join('')}</div>` : ''}
      </div>

      <div class="section">${sectionHead('News reader', '<span class="section-meta">Record only</span>')}${readerCard(L)}</div>

      ${L.trades.length ? `<div class="section">${sectionHead('Finished trades', '<button class="section-link" data-action="lab-trades">See all</button>')}<div class="list">${L.trades.slice(0, 4).map(labTrade).join('')}</div></div>` : ''}
      <div class="section">${ruleCard(L)}</div>
      ${oldCouncil()}`;
  },

  council() {
    const busy = S.state?.engine?.councilBusy;
    const f = S.ui.decisionFilter;
    let ds = S.decisions;
    if (f === 'trades') ds = ds.filter((d) => d.executed || d.kind === 'exit-review');
    if (f === 'passes') ds = ds.filter((d) => d.decision === 'PASS');
    return `
      <div class="card card-pad">
        <div style="font-weight:650">Ask the council</div>
        <div class="muted" style="font-size:13px;margin-top:2px">${S.state?.engine?.councilTrades ? 'Name a ticker to debate it now, or leave blank for the best scanner setups.' : "Get the agents' view on any ticker. They failed their tests, so this is an opinion only and never places a trade."}</div>
        <form data-action="convene" style="display:flex;gap:10px;margin-top:12px;align-items:center">
          <label class="search">${icon('search', 'sm')}<input id="ask-sym" placeholder="Ticker, e.g. NVDA" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="6" /></label>
          <button class="btn" type="submit" style="flex:none" ${busy ? 'disabled' : ''}>${busy ? 'In session' : 'Convene'}</button>
        </form>
      </div>

      ${S.live ? `<div class="section">${sectionHead(S.live.done ? 'Latest session' : 'Live session', S.live.done ? `<span class="section-meta">${ago(S.live.at || Date.now())}</span>` : '<span class="pill up">Live</span>')}${sessionCard(S.live)}</div>` : ''}

      <div class="section">
        ${sectionHead('Decisions', `<span class="section-meta">${S.decisions.length}</span>`)}
        <div class="segmented" style="margin-bottom:12px">${[['all', 'All'], ['trades', 'Trades'], ['passes', 'Passes']].map(([k, l]) => `<button data-action="seg" data-key="decisionFilter" data-v="${k}" class="${f === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        ${ds.length ? `<div class="list">${ds.slice(0, 60).map(decisionItem).join('')}</div>` : `<div class="card">${empty('council', 'Nothing here yet', 'Every debate the council holds is recorded here — trades and passes.')}</div>`}
      </div>`;
  },

  markets() {
    const by = Object.fromEntries(S.quotes.map((q) => [q.symbol, q]));
    const seg = S.ui.marketSeg;
    const wl = S.state?.watchlist || [];
    let body = '';
    if (seg === 'watchlist') {
      const rows = wl.filter((s) => !['SPY', 'QQQ'].includes(s)).map((s) => by[s]).filter(Boolean);
      body = rows.length ? `<div class="list">${rows.map(quoteItem).join('')}</div>` : skeletonRows();
    } else if (seg === 'movers') {
      const rows = S.quotes.filter((q) => !wl.includes(q.symbol) && S.movers.some((m) => m.symbol === q.symbol)).sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
      body = rows.length ? `<div class="list">${rows.map(quoteItem).join('')}</div>` : `<div class="card">${empty('trend', 'No movers yet', "Today's biggest movers are pulled in from the market screener.")}</div>`;
    } else {
      body = S.scan.length ? `<div class="list">${S.scan.map(scanItem).join('')}</div>` : `<div class="card">${empty('radar', 'No setups flagged', 'The Scout re-runs every scan each minute while the market is open.')}</div>`;
    }
    return `
      <div class="index-cards">${['SPY', 'QQQ'].map((s) => by[s]).filter(Boolean).map((q) => `
        <button class="card index-card" data-action="quote" data-sym="${q.symbol}">
          <div class="sym">${q.symbol === 'SPY' ? 'S&P 500' : 'Nasdaq 100'} · ${q.symbol}</div>
          <div class="px num">${num(q.price)}</div>
          <div class="ch num ${tone(q.changePct)}">${sUsd(q.change)} (${sPct(q.changePct)})</div>
          <div class="spark">${sparkline(q.spark, { w: 150, h: 34 })}</div>
        </button>`).join('') || '<div class="card skeleton" style="height:120px"></div><div class="card skeleton" style="height:120px"></div>'}
      </div>
      <div class="section" style="margin-top:20px">
        <div class="segmented" style="margin-bottom:12px">${[['watchlist', 'Watchlist'], ['scanner', `Scanner${S.scan.length ? ` · ${S.scan.length}` : ''}`], ['movers', 'Movers']].map(([k, l]) => `<button data-action="seg" data-key="marketSeg" data-v="${k}" class="${seg === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        ${body}
        <div class="faint" style="font-size:12px;text-align:center;margin-top:12px">${S.lastQuotesAt ? `Prices updated ${ago(S.lastQuotesAt)}` : ''}</div>
      </div>`;
  },

  news() {
    const held = new Set((S.state?.account?.positions || []).map((p) => p.symbol));
    const f = S.ui.newsFilter;
    let items = S.news;
    if (f === 'impact') items = items.filter((n) => n.impact >= 3);
    if (f === 'held') items = items.filter((n) => n.tickers.some((t) => held.has(t)));
    if (f === 'bull') items = items.filter((n) => n.sentiment > 0.15);
    if (f === 'bear') items = items.filter((n) => n.sentiment < -0.15);
    const filters = [['all', 'All'], ['impact', 'High impact'], ['held', 'My positions'], ['bull', 'Bullish'], ['bear', 'Bearish']];
    return `
      <div class="chips">${filters.map(([k, l]) => `<button class="chip ${f === k ? 'on' : ''}" data-action="seg" data-key="newsFilter" data-v="${k}">${l}</button>`).join('')}</div>
      <div class="section" style="margin-top:14px">
        ${items.length ? `<div class="list">${items.slice(0, 80).map(newsItem).join('')}</div>` : `<div class="card">${empty('news', 'No headlines', f === 'held' ? 'No recent news on the stocks you hold.' : 'Headlines are pulled every two minutes.')}</div>`}
      </div>`;
  },

  team() {
    const st = S.state;
    if (!st) return skeleton();
    const board = Object.fromEntries((S.board?.agents || []).map((b) => [b.agent, b]));
    const t = S.board?.stats || st.stats;
    const L = st.limits;
    const paused = st.engine.paused;
    return `
      <div class="card">
        ${!st.engine.councilTrades ? `<div class="setting" style="padding-top:16px;padding-bottom:16px"><div style="display:flex;gap:12px;align-items:center"><div class="status-icon live">${icon('lock')}</div>
          <div><div class="setting-label" style="font-weight:650">Locked paper test</div><div class="setting-help">${S.lab?.waiting ? 'Waiting for its first close' : S.lab?.asOf ? `Runs on its own. Prices recorded to ${dayName(S.lab.live ? S.lab.dates.at(-2) : S.lab.asOf)}` : 'Off'}</div></div></div>
          <span class="pill ${S.lab?.error ? 'down' : 'up'}">${S.lab?.error ? 'Problem' : 'Running'}</span></div>` : `<div class="setting" style="padding-top:16px;padding-bottom:16px">
          <div style="display:flex;gap:12px;align-items:center">
            <div class="status-icon ${paused ? 'paused' : 'live'}">${icon(paused ? 'pause' : 'bolt')}</div>
            <div><div class="setting-label" style="font-weight:650">Auto-trading</div><div class="setting-help">${paused ? 'Paused — open positions are still managed' : 'Agents execute trades without asking'}</div></div>
          </div>
          <label class="toggle"><input type="checkbox" data-action="pause" ${paused ? '' : 'checked'}><span></span></label>
        </div>`}
        <button class="setting" style="width:100%;text-align:left" data-action="health">
          <div><div class="setting-label">System health</div><div class="setting-help">Data sources, AI budget and backups</div></div>
          ${S.health ? `<span class="pill ${worst(S.health) === 'ok' ? 'up' : worst(S.health) === 'bad' ? 'down' : 'accent'}">${{ ok: 'All good', warn: 'Check', bad: 'Problem' }[worst(S.health)]}</span>` : ''}
        </button>
        <div class="setting">
          <div><div class="setting-label">Council AI</div><div class="setting-help">${st.llm.enabled ? `${st.llm.calls} calls · ${st.llm.failures} fell back to rules` : 'The council uses fixed rules. The OpenRouter key is kept for the news reader.'}</div></div>
          <span class="pill ${st.llm.enabled ? 'up' : 'accent'}">${st.llm.enabled ? 'Connected' : 'Rules mode'}</span>
        </div>
        <div class="setting">
          <div><div class="setting-label">Finnhub</div><div class="setting-help">${!st.finnhub?.enabled ? 'Add FINNHUB_API_KEY on the server for the earnings calendar and backup prices' : st.finnhub.lastError ? esc(st.finnhub.lastError) : st.finnhub.earningsAt ? `Earnings calendar updated ${ago(st.finnhub.earningsAt)}` : 'Earnings calendar not loaded yet, so new trades are half size'}</div></div>
          <span class="pill ${st.finnhub?.lastOk && !st.finnhub.lastError ? 'up' : 'accent'}">${st.finnhub?.lastOk ? (st.finnhub.lastError ? 'Problem' : 'Connected') : 'Not connected'}</span>
        </div>
        <div class="setting">
          <div><div class="setting-label">SEC filings</div><div class="setting-help">${st.sec?.lastOk ? `${st.sec.covered} companies · checked ${ago(st.sec.lastOk)}` : st.sec?.lastError ? esc(st.sec.lastError) : 'Waiting for the first check'}</div></div>
          <span class="pill ${st.sec?.lastOk && !st.sec.failed ? 'up' : 'accent'}">${st.sec?.lastOk ? (st.sec.failed ? 'Partial' : 'Connected') : 'Not connected'}</span>
        </div>
      </div>

      ${st.engine.councilTrades ? `<div class="section">
        ${sectionHead('Performance')}
        <div class="card"><div class="stats">
          <div class="stat"><span>Closed trades</span><span>${t.trades}</span></div>
          <div class="stat"><span>Win rate</span><span>${t.winRate != null ? `${t.winRate}%` : '—'}</span></div>
          <div class="stat"><span>Avg win</span><span class="up">${t.avgWin != null ? usd(t.avgWin, 0) : '—'}</span></div>
          <div class="stat"><span>Avg loss</span><span class="down">${t.avgLoss != null ? usd(t.avgLoss, 0) : '—'}</span></div>
          <div class="stat"><span>Profit factor</span><span>${t.profitFactor ?? '—'}</span></div>
          <div class="stat"><span>Avg R</span><span>${t.avgR ?? '—'}</span></div>
          <div class="stat"><span>Debates held</span><span>${t.decisions}</span></div>
          <div class="stat"><span>Passed on</span><span>${t.passes}</span></div>
        </div></div>
      </div>` : ''}

      <div class="section">
        ${sectionHead(st.engine.councilTrades ? 'The council' : 'The council, opinions only', '<span class="section-meta">Hit rate</span>')}
        <div class="list">${st.roster.map((r) => {
          const b = board[r.id];
          return `<div class="agent">${avatar(r.id)}
            <div class="row-main"><div class="row-title">${esc(agent(r.id).name)}</div><div class="agent-role">${esc(r.role)}</div><span class="model-tag">${esc(shortModel(r.model))}</span></div>
            <div class="hit">${b && b.calls ? `<div class="v num ${b.hitRate >= 50 ? 'up' : 'down'}">${b.hitRate}%</div><div class="s">${b.right}/${b.calls} calls</div>` : '<div class="v faint">—</div><div class="s">No graded calls</div>'}</div>
          </div>`;
        }).join('')}</div>
        <div class="faint" style="font-size:12px;margin:8px 4px 0">A call is graded once the trade closes, or one day after a pass, by comparing the agent's stance with what the stock did.</div>
      </div>

      ${st.engine.councilTrades ? `<div class="section">
        ${sectionHead('Risk limits')}
        <div class="card">
          ${stepper('minConfidence', 'Confidence to trade', 'Chair must be at least this sure', L.minConfidence, '%')}
          ${stepper('riskPerTradePct', 'Risk per trade', 'Lost if the stop is hit', L.riskPerTradePct, '%')}
          ${stepper('maxPositionPct', 'Max position size', 'Share of account per stock', L.maxPositionPct, '%')}
          ${stepper('maxOpenPositions', 'Max open positions', 'Including queued orders', L.maxOpenPositions, '')}
          ${stepper('maxDailyLossPct', 'Daily loss limit', 'Stops new trades for the day', L.maxDailyLossPct, '%')}
          <div class="setting"><div><div class="setting-label">Allow short selling</div><div class="setting-help">Let the council bet on stocks falling</div></div>
            <label class="toggle"><input type="checkbox" data-action="shorts" ${L.allowShorts ? 'checked' : ''}><span></span></label></div>
        </div>
      </div>

      <div class="section">
        ${sectionHead('Account')}
        <div class="card card-pad">
          <div style="font-weight:600">Reset paper account</div>
          <div class="muted" style="font-size:13px;margin:2px 0 12px">Closes everything and starts over with fresh cash. Decision history is kept.</div>
          <button class="btn danger block" data-action="reset">Reset account</button>
        </div>
      </div>` : ''}`;
  },
};

const STEPS = {
  minConfidence: { step: 5, min: 30, max: 95 },
  riskPerTradePct: { step: 0.25, min: 0.25, max: 5 },
  maxPositionPct: { step: 5, min: 5, max: 100 },
  maxOpenPositions: { step: 1, min: 1, max: 20 },
  maxDailyLossPct: { step: 0.5, min: 0.5, max: 10 },
};
function stepper(key, label, help, value, unit) {
  return `<div class="setting"><div><div class="setting-label">${esc(label)}</div><div class="setting-help">${esc(help)}</div></div>
    <div class="stepper"><button data-action="step" data-key="${key}" data-dir="-1" aria-label="Decrease">−</button><output>${value}${unit}</output><button data-action="step" data-key="${key}" data-dir="1" aria-label="Increase">+</button></div></div>`;
}

function quoteItem(q) {
  return `<button class="row" data-action="quote" data-sym="${esc(q.symbol)}">
    ${badge(q.symbol)}
    <div class="row-main"><div class="row-title">${esc(q.symbol)}</div><div class="row-sub">${esc(q.name && q.name !== q.symbol ? q.name : `Vol ${compact(q.volume)}`)}</div></div>
    <div style="flex:none;margin-right:4px">${sparkline(q.spark, { w: 56, h: 26 })}</div>
    <div class="row-end"><div class="v num">${num(q.price)}</div><div style="margin-top:3px">${changePill(q.changePct)}</div></div>
  </button>`;
}

function scanItem(c) {
  const bars = Math.min(5, Math.max(1, Math.round(c.score / 1.6)));
  return `<button class="row" data-action="quote" data-sym="${esc(c.symbol)}" style="align-items:flex-start">
    ${badge(c.symbol, c.bias === 'long' ? 'long' : c.bias === 'short' ? 'short' : '')}
    <div class="row-main">
      <div class="row-title">${esc(c.symbol)} <span class="pill ${c.bias === 'long' ? 'up' : c.bias === 'short' ? 'down' : ''}">${c.bias === 'long' ? 'Bullish' : c.bias === 'short' ? 'Bearish' : 'Mixed'}</span></div>
      <div class="row-sub" style="white-space:normal">${esc(c.hits[0]?.why || '')}</div>
      <div class="signals">${c.hits.slice(0, 3).map((h) => `<span class="signal ${h.id.startsWith('news') ? 'news' : ''}">${esc(h.label)}</span>`).join('')}${c.hits.length > 3 ? `<span class="signal">+${c.hits.length - 3}</span>` : ''}</div>
    </div>
    <div class="row-end"><div class="v num">${num(c.price)}</div><div class="s num ${tone(c.changePct)}">${sPct(c.changePct)}</div>
      <div class="score" style="margin-top:8px" title="Signal strength">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= bars ? 'on' : ''}"></i>`).join('')}</div></div>
  </button>`;
}

function closedItem(p) {
  return `<button class="row" data-action="decision" data-id="${p.decision_id ?? ''}">
    ${badge(p.symbol, p.pnl >= 0 ? 'long' : 'short')}
    <div class="row-main"><div class="row-title">${esc(p.symbol)} <span class="pill">${p.side === 'long' ? 'Long' : 'Short'} ${p.qty}</span></div>
      <div class="row-sub num">${num(p.entry_price)} → ${num(p.exit_price)} · ${esc(cap(p.exit_reason))}</div></div>
    <div class="row-end num"><div class="v ${tone(p.pnl)}">${sUsd(p.pnl)}</div><div class="s faint">${p.r_multiple != null ? `${p.r_multiple > 0 ? '+' : ''}${num(p.r_multiple, 2)}R · ` : ''}${ago(p.closed_at)}</div></div>
  </button>`;
}
const prettyTrade = (t) => t.replace(/^(BOUGHT|SOLD|SHORTED|COVERED)\b/, (w) => w[0] + w.slice(1).toLowerCase()).replace(/ — /g, ' · ');
const prettyTrigger = (t) => cap(String(t || '').replace(/^exit-review$/, 'exit review').replace(/^news: /, 'news: '));
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');

function skeleton() {
  return `<div class="card skeleton" style="height:230px"></div><div class="card skeleton" style="height:140px;margin-top:12px"></div>${skeletonRows()}`;
}
function skeletonRows() {
  return `<div class="card skeleton" style="height:240px;margin-top:12px"></div>`;
}

/* ==========================================================================
   Sheets
   ========================================================================== */
function openSheet(titleHtml, bodyHtml, footHtml = '') {
  $('#sheet-title').innerHTML = titleHtml;
  $('#sheet-body').innerHTML = bodyHtml;
  $('#sheet-foot').innerHTML = footHtml;
  $('#sheet-foot').hidden = !footHtml;
  $('#sheet').hidden = false;
  $('#backdrop').hidden = false;
  document.body.classList.add('locked');
  hydrateIcons($('#sheet'));
}
function closeSheet() {
  $('#sheet').hidden = true;
  $('#backdrop').hidden = true;
  document.body.classList.remove('locked');
  S.sheet = null;
}

function confirmSheet({ title, text, action, danger = false, input = null }) {
  return new Promise((resolve) => {
    S.sheet = { type: 'confirm', resolve };
    openSheet(esc(title), `<p class="muted" style="margin:4px 0 16px;font-size:15px">${esc(text)}</p>
      ${input ? `<label class="search" style="margin-bottom:8px"><span class="faint">$</span><input id="confirm-input" inputmode="numeric" value="${esc(input)}" style="text-transform:none"></label>` : ''}`,
    `<div class="btn-row"><button class="btn secondary" data-action="confirm-no">Cancel</button><button class="btn ${danger ? 'danger' : ''}" data-action="confirm-yes">${esc(action)}</button></div>`);
  });
}

async function showQuote(sym) {
  S.sheet = { type: 'quote', sym };
  openSheet(`${badge(sym)}<span>${esc(sym)}</span>`, `<div class="skeleton" style="height:320px"></div>`);
  try {
    const { quote: q, news, decisions } = await api(`/api/quote/${encodeURIComponent(sym)}`);
    if (S.sheet?.sym !== sym) return;
    const pos = S.state?.account?.positions.find((p) => p.symbol === sym);
    const lv = [{ y: q.vwap, c: '#4ea8ff', label: 'VWAP' }];
    if (pos) lv.push({ y: pos.stop, c: '#f2555a', label: 'STOP' }, { y: pos.target, c: '#2fd480', label: 'TARGET' }, { y: pos.entry_price, c: '#f5a524', label: 'ENTRY' });
    S.sheet.chart = { intraday: q.spark, daily: [...(q.dailySpark || []), q.price], lv, q };
    const name = q.name && q.name !== sym ? q.name : '';
    openSheet(`${badge(sym, pos?.side || '')}<div style="min-width:0"><div>${esc(sym)}</div>${name ? `<div class="faint" style="font-size:12px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(name)}</div>` : ''}</div>`, `
      <div style="margin:6px 0 14px">
        <div class="hero-value num" style="font-size:34px">${num(q.price)}</div>
        <div class="hero-delta num"><span class="${tone(q.change)}">${sUsd(q.change)} (${sPct(q.changePct)})</span><span class="faint">Today</span></div>
      </div>
      <div class="card" style="overflow:hidden">
        <div id="qchart" style="padding-top:12px">${areaChart(q.spark, { h: 170, levels: lv, padR: 54 })}</div>
        <div style="padding:10px 12px 12px"><div class="segmented">${[['intraday', 'Today'], ['daily', '3 months']].map(([k, l], i) => `<button data-action="qchart" data-v="${k}" class="${i === 0 ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      </div>

      ${pos ? `<div class="section">${sectionHead('Your position')}<div class="list">${positionItem(pos)}</div>
        <button class="btn danger block" style="margin-top:10px" data-action="close-pos" data-id="${pos.id}" data-sym="${esc(sym)}">Close position at market</button></div>` : ''}

      <div class="section">${sectionHead('Key stats')}
        <div class="card"><div class="stats num">
          <div class="stat"><span>Open</span><span>${num(q.open)}</span></div><div class="stat"><span>Gap</span><span class="${tone(q.gapPct)}">${sPct(q.gapPct)}</span></div>
          <div class="stat"><span>Day low</span><span>${num(q.dayLow)}</span></div><div class="stat"><span>Day high</span><span>${num(q.dayHigh)}</span></div>
          <div class="stat"><span>VWAP</span><span>${num(q.vwap)}</span></div><div class="stat"><span>Rel. volume</span><span>${q.relVol != null ? `${num(q.relVol, 1)}×` : '—'}</span></div>
          <div class="stat"><span>Volume</span><span>${compact(q.volume)}</span></div><div class="stat"><span>Avg volume</span><span>${compact(q.avgVol20)}</span></div>
          <div class="stat"><span>RSI (14d)</span><span>${q.rsi14 ?? '—'}</span></div><div class="stat"><span>ATR (14d)</span><span>${num(q.atr14)}</span></div>
          <div class="stat"><span>SMA 20</span><span>${num(q.sma20)}</span></div><div class="stat"><span>SMA 50</span><span>${num(q.sma50)}</span></div>
          <div class="stat"><span>SMA 200</span><span>${num(q.sma200)}</span></div><div class="stat"><span>vs 52w high</span><span>${sPct(q.pctFrom52High, 1)}</span></div>
          <div class="stat"><span>5 days</span><span class="${tone(q.ret5d)}">${sPct(q.ret5d, 1)}</span></div><div class="stat"><span>20 days</span><span class="${tone(q.ret20d)}">${sPct(q.ret20d, 1)}</span></div>
        </div></div></div>

      ${decisions.length ? `<div class="section">${sectionHead('Council history')}<div class="list">${decisions.map((d) => decisionItem(d)).join('')}</div></div>` : ''}
      <div class="section">${sectionHead('News')}${news.length ? `<div class="list">${news.map(newsItem).join('')}</div>` : `<div class="card">${empty('news', 'No recent headlines', `Nothing on ${sym} in the last 48 hours.`)}</div>`}</div>`,
    `<div class="btn-row"><button class="btn success" data-action="debate" data-sym="${esc(sym)}" data-side="long">${icon('arrowUp', 'sm')} Debate long</button>
      <button class="btn secondary" data-action="debate" data-sym="${esc(sym)}" data-side="short">${icon('arrowDown', 'sm')} Debate short</button></div>`);
  } catch (e) {
    if (e instanceof AuthError) return lockScreen();
    openSheet(esc(sym), `<div class="card">${empty('alert', "Couldn't load quote", e.message)}</div>`);
  }
}

async function showDecision(id, { quiet = false } = {}) {
  if (!id) return;
  S.sheet = { type: 'decision', id: Number(id) };
  if (!quiet) openSheet('Decision', `<div class="skeleton" style="height:320px"></div>`);
  const d = await api(`/api/decisions/${id}`);
  if (S.sheet?.id !== Number(id)) return;
  const sess = { symbol: d.symbol, messages: d.messages, done: d.status !== 'deliberating', decision: d };
  const long = d.context?.direction === 'short' ? false : true;
  let ladder = '';
  if (d.stop && d.target && d.entry) {
    const pts = [d.stop, d.entry, d.target];
    const lo = Math.min(...pts);
    const hi = Math.max(...pts);
    const at = (x) => ((x - lo) / (hi - lo || 1)) * 100;
    const rr = Math.abs(d.target - d.entry) / Math.abs(d.entry - d.stop);
    ladder = `<div class="card ladder">
      <div style="display:flex;justify-content:space-between;align-items:center"><div style="font-weight:650">Trade plan · ${long ? 'Long' : 'Short'}</div><span class="pill info num">${num(rr, 1)} : 1 reward/risk</span></div>
      <div class="ladder-track">
        <span class="seg-risk" style="left:${Math.min(at(d.stop), at(d.entry))}%;width:${Math.abs(at(d.entry) - at(d.stop))}%"></span>
        <span class="seg-reward" style="left:${Math.min(at(d.target), at(d.entry))}%;width:${Math.abs(at(d.target) - at(d.entry))}%"></span>
        <span class="ladder-pt" style="left:${at(d.stop)}%;background:var(--down)"><span class="t">Stop</span><span class="b down">${num(d.stop)}</span></span>
        <span class="ladder-pt" style="left:${at(d.entry)}%"><span class="t">Entry</span><span class="b">${num(d.entry)}</span></span>
        <span class="ladder-pt" style="left:${at(d.target)}%;background:var(--up)"><span class="t">Target</span><span class="b up">${num(d.target)}</span></span>
      </div>
      ${d.qty ? `<div class="muted num" style="font-size:13px;text-align:center">${d.qty} shares · ${usd(d.qty * d.entry, 0)} position · ${usd(d.qty * Math.abs(d.entry - d.stop), 0)} at risk</div>` : ''}
    </div>`;
  }
  const p = d.position;
  const result = p ? `<div class="card card-pad" style="margin-top:12px;display:flex;justify-content:space-between;align-items:center">
      <div><div class="faint" style="font-size:12px">Trade</div><div style="font-weight:600" class="num">${p.side === 'long' ? 'Bought' : 'Shorted'} ${p.qty} @ ${num(p.entry_price)}${p.status === 'closed' ? ` → ${num(p.exit_price)}` : ''}</div>
      <div class="faint" style="font-size:12px">${p.status === 'closed' ? esc(cap(p.exit_reason)) : 'Still open'}</div></div>
      ${p.status === 'closed' ? `<div class="num ${tone(p.pnl)}" style="font-weight:700;font-size:17px">${sUsd(p.pnl)}</div>` : '<span class="pill accent">Open</span>'}</div>` : '';
  const hind = d.outcome && d.outcome.kind === 'pass' ? `<div class="card card-pad" style="margin-top:12px"><div class="faint" style="font-size:12px">In hindsight</div><div style="font-weight:600">${d.outcome.sign > 0 ? 'Missed winner' : d.outcome.sign < 0 ? 'Good pass' : 'Little changed'} · ${d.outcome.r > 0 ? '+' : ''}${num(d.outcome.r, 2)}R since</div></div>` : '';
  openSheet(`${badge(d.symbol)}<div style="min-width:0"><div>${esc(d.symbol)} ${d.decision ? verdictPill(d.decision) : ''}</div><div class="faint" style="font-size:12px;font-weight:500">${dateTime(d.created_at)}</div></div>`, `
    <div class="muted" style="font-size:13px;margin:2px 2px 12px;display:flex;gap:6px;align-items:center">${icon('bolt', 'sm')} ${esc(prettyTrigger(d.trigger))}</div>
    ${ladder}${result}${hind}
    <div class="section" style="margin-top:20px">${sectionHead('The debate')}${sessionCard(sess, { compactHead: true })}</div>`,
  `<button class="btn secondary block" data-action="quote" data-sym="${esc(d.symbol)}">View ${esc(d.symbol)}</button>`);
}

async function showHistory() {
  S.sheet = { type: 'history' };
  const { closed } = await api('/api/positions');
  S.closed = closed;
  openSheet('Trade history', closed.length ? `<div class="list">${closed.map(closedItem).join('')}</div>` : `<div class="card">${empty('inbox', 'No closed trades yet', '')}</div>`);
}

/* ==========================================================================
   Render
   ========================================================================== */
function renderChrome() {
  $('#appbar-title').textContent = TITLES[S.tab];
  const chip = $('#mkt');
  const m = S.state?.engine?.market;
  let text = 'Connecting';
  let cls = 'status-chip offline';
  if (m && S.connected) {
    if (m.isOpen) { text = m.minutesToClose != null ? `Open · ${Math.floor(m.minutesToClose / 60)}h ${m.minutesToClose % 60}m left` : 'Market open'; cls = 'status-chip open'; }
    else if (m.session === 'pre') { text = 'Pre-market'; cls = 'status-chip ext'; }
    else if (m.session === 'post') { text = 'After hours'; cls = 'status-chip ext'; }
    else { text = m.label === 'HOLIDAY' ? 'Holiday · closed' : 'Market closed'; cls = 'status-chip'; }
  } else if (m) {
    text = 'Reconnecting';
  }
  chip.className = cls;
  chip.querySelector('.status-text').textContent = text;
  $('#council-badge').hidden = !(S.live && !S.live.done);
}

function render() {
  renderChrome();
  const active = document.activeElement;
  if (active?.id === 'ask-sym') return; // don't clobber typing
  $('#view').innerHTML = VIEWS[S.tab]();
  hydrateIcons($('#view'));
}

let queued = false;
function scheduleRender() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    render();
  });
}

function toast(msg, ic = 'bolt', ms = 3800) {
  const t = $('#toast');
  t.innerHTML = `${icon(ic)}<span>${esc(msg)}</span>`;
  t.hidden = false;
  clearTimeout(toast.h);
  toast.h = setTimeout(() => (t.hidden = true), ms);
}

function lockScreen(error = '') {
  closeSheet();
  $('#tabs').hidden = true;
  $('#appbar').hidden = true;
  $('#view').innerHTML = `<div class="lock"><div class="brand-lg"></div><h1>Council Terminal</h1><p>Enter your passcode to continue.</p>
    <form data-action="unlock"><input id="pass" type="password" autocomplete="current-password" autofocus />
    ${error ? `<div class="down" style="font-size:13px">${esc(error)}</div>` : ''}<button class="btn block" type="submit">Unlock</button></form></div>`;
}

/* ==========================================================================
   Data
   ========================================================================== */
async function loadAll() {
  const [state, quotes, scan, news, decisions, lab, board, positions] = await Promise.all([
    api('/api/state'), api('/api/quotes'), api('/api/scan'), api('/api/news?limit=100'), api('/api/decisions?limit=100'),
    api('/api/lab'), api('/api/scoreboard'), api('/api/positions'), loadHealth(),
  ]);
  Object.assign(S, { state, lab, quotes: quotes.quotes, movers: quotes.movers, scan: scan.candidates, news: news.news, decisions: decisions.decisions, board, closed: positions.closed });
  S.lastQuotesAt = Math.max(0, ...S.quotes.map((q) => q.updatedAt || 0));
  if (!S.live && S.decisions[0]) {
    const d = await api(`/api/decisions/${S.decisions[0].id}`);
    S.live = { decisionId: d.id, symbol: d.symbol, trigger: d.trigger, messages: d.messages, done: d.status !== 'deliberating', decision: d, at: d.created_at };
  }
  scheduleRender();
}

async function refreshLight() {
  const [state, decisions, positions, lab] = await Promise.all([api('/api/state'), api('/api/decisions?limit=100'), api('/api/positions'), api('/api/lab'), loadHealth()]);
  Object.assign(S, { state, lab, decisions: decisions.decisions, closed: positions.closed });
  scheduleRender();
}

function connect() {
  const es = new EventSource(`/api/stream${token ? `?token=${encodeURIComponent(token)}` : ''}`);
  es.onopen = () => { S.connected = true; renderChrome(); };
  es.onerror = () => { S.connected = false; renderChrome(); };
  es.addEventListener('quotes', (e) => {
    S.quotes = JSON.parse(e.data);
    S.lastQuotesAt = Date.now();
    if (S.tab === 'markets' || S.tab === 'portfolio') scheduleRender();
  });
  es.addEventListener('lab', () => refreshLight());
  es.addEventListener('scan', (e) => {
    S.scan = JSON.parse(e.data);
    if (S.tab === 'markets') scheduleRender();
  });
  es.addEventListener('account', (e) => {
    if (S.state) S.state.account = JSON.parse(e.data);
    if (S.tab === 'portfolio') scheduleRender();
  });
  es.addEventListener('news', async () => {
    S.news = (await api('/api/news?limit=100')).news;
    if (S.tab === 'news') scheduleRender();
  });
  es.addEventListener('event', (e) => {
    const ev = JSON.parse(e.data);
    if (ev.type === 'trade') toast(prettyTrade(ev.text), 'check', 6000);
    if (ev.type === 'trade' || ev.type === 'order') refreshLight();
  });
  es.addEventListener('council_start', (e) => {
    const d = JSON.parse(e.data);
    S.live = { decisionId: d.decisionId, symbol: d.symbol, trigger: d.trigger, messages: [], done: false, at: d.created_at };
    if (S.state) S.state.engine.councilBusy = true;
    if (S.tab !== 'council') toast(`Council convened on ${d.symbol}`, 'council');
    scheduleRender();
  });
  es.addEventListener('council_msg', (e) => {
    const m = JSON.parse(e.data);
    if (S.live?.decisionId === m.decision_id) S.live.messages.push(m);
    if (S.sheet?.type === 'decision' && S.sheet.id === m.decision_id) showDecision(m.decision_id, { quiet: true });
    if (S.tab === 'council' || S.tab === 'portfolio') scheduleRender();
  });
  es.addEventListener('council_end', async (e) => {
    const d = JSON.parse(e.data);
    if (S.live?.decisionId === d.decisionId) {
      S.live.done = true;
      try { S.live.decision = await api(`/api/decisions/${d.decisionId}`); } catch {}
    }
    if (S.tab !== 'council' && d.decision !== 'ERROR') toast(`${d.symbol}: ${d.decision === 'PASS' ? 'council passed' : !S.state?.engine?.councilTrades ? 'council has an opinion' : d.decision === 'LONG' ? 'council is buying' : d.decision === 'SHORT' ? 'council is shorting' : d.decision.toLowerCase()}${d.confidence != null ? ` (${Math.round(d.confidence)}%)` : ''}`, 'gavel');
    await refreshLight();
  });
  es.addEventListener('engine', () => refreshLight());
}

/* ==========================================================================
   Interaction
   ========================================================================== */
let settingsTimer;
function pushSettings(patch) {
  Object.assign(S.state.limits, patch);
  scheduleRender();
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(async () => {
    await api('/api/settings', S.state.limits);
    toast('Risk limits saved', 'check', 2000);
  }, 600);
}

function switchTab(tab) {
  if (!VIEWS[tab]) return;
  S.tab = tab;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  window.scrollTo({ top: 0 });
  render();
  if (tab === 'team') api('/api/scoreboard').then((b) => { S.board = b; scheduleRender(); });
}

async function convene(symbol, side) {
  try {
    const r = await api('/api/council/run', symbol ? { symbol, side } : {});
    toast(r.message, r.ok ? 'council' : 'alert');
    if (r.ok) {
      closeSheet();
      switchTab('council');
    }
  } catch (e) {
    toast(e.message, 'alert');
  }
}

document.addEventListener('click', async (e) => {
  if (e.target.id === 'backdrop') return closeSheet();
  const tabBtn = e.target.closest('#tabs button');
  if (tabBtn) return switchTab(tabBtn.dataset.tab);
  const el = e.target.closest('[data-action]');
  if (!el || el.tagName === 'FORM' || el.tagName === 'INPUT') return;
  const a = el.dataset.action;
  if (a === 'quote') { e.preventDefault(); e.stopPropagation(); return showQuote(el.dataset.sym); }
  if (a === 'decision') return el.dataset.id ? showDecision(el.dataset.id) : null;
  if (a === 'tab') return switchTab(el.dataset.tab);
  if (a === 'close-sheet') return closeSheet();
  if (a === 'history') return showHistory();
  if (a === 'health') return showHealth();
  if (a === 'backup') return downloadBackup().catch((e) => toast(e.message, 'alert'));
  if (a === 'restore') return restoreBackup();
  if (a === 'lab-check') {
    S.lab.reader.checks = await api('/api/lab/check', { symbol: el.dataset.sym, date: el.dataset.date, ok: el.dataset.ok === '1' }).then((c) => ({ ...S.lab.reader.checks, ...c }));
    toast('Check saved', 'check', 1500); return showReader();
  }
  if (a === 'lab-reader') return showReader();
  if (a === 'lab-read') return showRead(el.dataset.sym, el.dataset.date);
  if (a === 'lab-log') return openSheet('Taken and skipped', `<div class="list">${S.lab.log.map(jumpItem).join('')}</div>`);
  if (a === 'lab-trades') return openSheet('Finished trades', `<div class="list">${S.lab.trades.map(labTrade).join('')}</div>`);
  if (a === 'seg') { S.ui[el.dataset.key] = el.dataset.v; return render(); }
  if (a === 'debate') return convene(el.dataset.sym, el.dataset.side);
  if (a === 'qchart') {
    el.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === el));
    const c = S.sheet?.chart;
    if (!c) return;
    $('#qchart').innerHTML = el.dataset.v === 'daily'
      ? areaChart(c.daily, { h: 170, padR: 54, levels: [{ y: c.q.sma20, c: '#a78bfa', label: 'SMA20' }, { y: c.q.sma50, c: '#4ea8ff', label: 'SMA50' }] })
      : areaChart(c.intraday, { h: 170, padR: 54, levels: c.lv });
    return;
  }
  if (a === 'step') {
    const k = el.dataset.key;
    const cfg = STEPS[k];
    const v = Math.round((Number(S.state.limits[k]) + cfg.step * Number(el.dataset.dir)) * 100) / 100;
    return pushSettings({ [k]: Math.max(cfg.min, Math.min(cfg.max, v)) });
  }
  if (a === 'confirm-yes' || a === 'confirm-no') {
    const r = S.sheet?.resolve;
    const val = $('#confirm-input')?.value;
    closeSheet();
    return r?.(a === 'confirm-yes' ? val ?? true : false);
  }
  if (a === 'close-pos') {
    const sym = el.dataset.sym;
    const id = el.dataset.id;
    const ok = await confirmSheet({ title: `Close ${sym}?`, text: 'This overrides the council and closes the whole position at the current market price.', action: 'Close position', danger: true });
    if (!ok) return;
    try {
      const r = await api(`/api/positions/${id}/close`, {});
      toast(`${sym} closed · ${sUsd(r.pnl)}`, 'check');
      refreshLight();
    } catch (err) {
      toast(err.message, 'alert');
    }
    return;
  }
  if (a === 'reset') {
    const cash = await confirmSheet({ title: 'Reset paper account', text: 'All positions and queued orders are cleared. Choose your new starting cash.', action: 'Reset', danger: true, input: '100000' });
    if (!cash) return;
    await api('/api/reset', { cash: Number(String(cash).replace(/[^0-9.]/g, '')) || 100000 });
    toast('Account reset', 'refresh');
    return loadAll();
  }
});

document.addEventListener('change', async (e) => {
  const a = e.target.dataset?.action;
  if (a === 'pause') {
    await api('/api/pause', { paused: !e.target.checked });
    toast(e.target.checked ? 'Auto-trading resumed' : 'Council paused', e.target.checked ? 'play' : 'pause');
    refreshLight();
  }
  if (a === 'shorts') pushSettings({ allowShorts: e.target.checked });
});

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const a = e.target.dataset.action;
  if (a === 'convene') {
    const input = $('#ask-sym');
    const sym = input.value.trim().toUpperCase();
    input.value = '';
    input.blur();
    return convene(sym || null);
  }
  if (a === 'unlock') {
    token = $('#pass').value;
    localStorage.setItem('token', token);
    $('#tabs').hidden = false;
    $('#appbar').hidden = false;
    return boot();
  }
});

window.addEventListener('scroll', () => $('#appbar').classList.toggle('scrolled', window.scrollY > 4), { passive: true });
document.addEventListener('keydown', (e) => e.key === 'Escape' && !$('#sheet').hidden && closeSheet());

/* ==========================================================================
   Boot
   ========================================================================== */
async function boot() {
  hydrateIcons();
  render();
  try {
    await loadAll();
    connect();
  } catch (e) {
    if (e instanceof AuthError) return lockScreen(token ? 'Wrong passcode' : '');
    $('#view').innerHTML = `<div class="card" style="margin-top:20px">${empty('alert', "Can't reach the terminal", e.message)}</div>`;
    hydrateIcons($('#view'));
  }
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
boot();
setInterval(() => refreshLight().catch(() => {}), 60e3);
setInterval(() => S.tab === 'portfolio' && scheduleRender(), 30e3); // keep relative times fresh
