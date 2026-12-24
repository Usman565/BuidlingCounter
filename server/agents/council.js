// The council: runs a full deliberation on a candidate and executes the Chair's decision.
import { config } from '../config.js';
import { db } from '../db.js';
import { emit, logEvent } from '../bus.js';
import { getSnapshot, refreshSymbol } from '../market/index.js';
import { recentNewsFor } from '../news.js';
import { submitEntry, closePosition, positionView } from '../broker.js';
import { nextEarnings, describeEarnings } from '../market/finnhub.js';
import { describeSnapshot, describeNews, marketRegime } from './context.js';
import { technicalView, sanitizePlan } from './technical.js';
import { bullCase, bearCase } from './debaters.js';
import { riskReview, hardRisk, riskLimits } from './risk.js';
import { chairDecision } from './chair.js';
import { chatJSON } from '../llm.js';
import { modelFor } from './roster.js';

let inSession = false;
export const councilBusy = () => inSession;

function addMessage(decisionId, agent, { text, model = 'rules', stance = 0, conviction = null, data = null }) {
  const created_at = Date.now();
  const r = db
    .prepare(
      `INSERT INTO messages (decision_id, agent, model, stance, conviction, text, data_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(decisionId, agent, model, stance, conviction, text, data ? JSON.stringify(data) : null, created_at);
  const msg = { id: Number(r.lastInsertRowid), decision_id: decisionId, agent, model, stance, conviction, text, data, created_at };
  emit('council_msg', msg);
  return msg;
}

function newsView(symbol, dir) {
  const news = recentNewsFor(symbol, 24 * 3600e3).filter((n) => n.analyzed);
  const weighted = news.filter((n) => n.impact >= 2 && !(n.id.startsWith('sec-') && !n.sentiment)); // neutral filings carry no tone
  const tone = weighted.length
    ? weighted.reduce((s, n) => s + n.sentiment * n.impact, 0) / weighted.reduce((s, n) => s + n.impact, 0)
    : 0;
  const top = [...news].sort((a, b) => b.impact - a.impact || b.published_at - a.published_at).slice(0, 3);
  const text = top.length
    ? `News tone ${tone > 0.15 ? 'BULLISH' : tone < -0.15 ? 'BEARISH' : 'MIXED/NEUTRAL'} (${tone.toFixed(2)}) across ${news.length} headline(s) in 24h. ` +
      top.map((n) => `[${n.impact}/5 ${n.sentiment > 0 ? '+' : ''}${n.sentiment}] ${n.title}${n.summary ? ` — ${n.summary}` : ''}`).join(' | ')
    : 'No material headlines in the last 24h — this is a pure technical setup.';
  return { news, tone: Math.round(tone * 100) / 100, text, stance: Math.abs(tone) < 0.15 ? 0 : Math.sign(tone) * dir };
}

/**
 * Convene the council on one candidate.
 * @param {object} cand scanner candidate {symbol, hits, score, bias}
 * @param {string} trigger why the council met
 */
export async function convene(cand, trigger = 'scan') {
  if (inSession) return null;
  inSession = true;
  const symbol = cand.symbol;
  const dRow = db
    .prepare("INSERT INTO decisions (symbol, created_at, kind, trigger, status) VALUES (?, ?, 'entry', ?, 'deliberating')")
    .run(symbol, Date.now(), trigger);
  const decisionId = Number(dRow.lastInsertRowid);
  emit('council_start', { decisionId, symbol, trigger, created_at: Date.now() });

  try {
    let snap = getSnapshot(symbol);
    if (!snap || snap.priceOnly || Date.now() - snap.updatedAt > 120e3) snap = await refreshSymbol(symbol);
    const regime = marketRegime();
    const prelimDir = cand.bias === 'short' ? -1 : 1;

    // 1. SCOUT
    addMessage(decisionId, 'scout', {
      stance: 1,
      conviction: Math.min(10, cand.score),
      text: `Flagged ${symbol} @ ${snap.price} (${snap.changePct > 0 ? '+' : ''}${snap.changePct}%, rel vol ${snap.relVol ?? '—'}x). ` +
        `Score ${cand.score}, leaning ${cand.bias.toUpperCase()}.\n` + cand.hits.map((h) => `• ${h.label}: ${h.why}`).join('\n'),
      data: { hits: cand.hits },
    });

    // 2. NEWS ANALYST
    const nv = newsView(symbol, prelimDir);
    addMessage(decisionId, 'news', { stance: nv.stance, text: nv.text, model: modelFor('news') || 'rules', data: { tone: nv.tone } });

    const earnings = nextEarnings(symbol);
    const brief =
      `MARKET: ${regime.text}\n\nSTOCK:\n${describeSnapshot(snap)}\n${earnings ? `EVENT: ${symbol} ${describeEarnings(earnings)}\n` : ''}\nHEADLINES (24h):\n${describeNews(nv.news)}`;

    // 3. TECHNICIAN
    const tech = await technicalView({ snap, cand, brief });
    let plan = tech.plan;
    const dir = plan.bias === 'short' ? -1 : 1;
    addMessage(decisionId, 'technical', {
      model: tech.model,
      stance: plan.bias === 'none' ? -1 : 1,
      conviction: tech.quality,
      text: tech.text + (plan.bias !== 'none' ? `\nPLAN ${plan.bias.toUpperCase()} @ ${plan.entry} | stop ${plan.stop} | target ${plan.target}` : ''),
      data: { plan },
    });

    let bull = { conviction: 0, text: '' };
    let bear = { conviction: 10, text: '' };
    let risk;
    if (plan.bias !== 'none') {
      // 4. BULL vs BEAR (in parallel)
      const ctx = { snap, plan, news: nv.news, regime, cand, brief, techText: tech.text };
      [bull, bear] = await Promise.all([bullCase(ctx), bearCase(ctx)]);
      addMessage(decisionId, 'bull', { model: bull.model, stance: bull.conviction >= 5 ? 1 : 0, conviction: bull.conviction, text: bull.text });
      addMessage(decisionId, 'bear', { model: bear.model, stance: bear.conviction >= 5 ? -1 : 0, conviction: bear.conviction, text: bear.text });
      // 5. RISK
      risk = await riskReview({ symbol, plan, brief, bull, bear });
    } else {
      risk = { approved: false, vetoes: ['No trade proposed'], qty: 0, text: 'Nothing to size.', model: 'rules' };
    }
    addMessage(decisionId, 'risk', {
      model: risk.model,
      stance: risk.approved ? 1 : -1,
      text: risk.text,
      data: { qty: risk.qty, riskDollars: risk.riskDollars, vetoes: risk.vetoes },
    });

    // 6. CHAIR
    const { minConfidence } = riskLimits();
    const verdict = await chairDecision({ plan, tech, bull, bear, risk, newsView: nv, newsTone: nv.tone, brief, minConfidence });
    let execute = verdict.decision !== 'PASS' && verdict.confidence >= minConfidence && risk.approved;

    // Chair may have adjusted levels — re-validate and re-size
    let qty = risk.qty;
    if (execute && (verdict.stop !== plan.stop || verdict.target !== plan.target)) {
      plan = sanitizePlan({ ...plan, stop: verdict.stop, target: verdict.target }, snap, plan.bias);
      const re = hardRisk(symbol, plan);
      qty = Math.max(0, Math.min(Math.floor(re.qty * (risk.sizeMult ?? 1)), re.qty));
      if (qty < 1) execute = false;
    }

    const finalDecision = execute ? verdict.decision : 'PASS';
    const trade = execute && config.councilTrades; // otherwise this is an opinion and no order is placed
    addMessage(decisionId, 'chair', {
      model: verdict.model,
      stance: execute ? 1 : -1,
      conviction: verdict.confidence / 10,
      text: `${finalDecision}${trade ? ` ${qty} ${symbol}` : ''} — confidence ${verdict.confidence}%.\n${verdict.text}`,
      data: { decision: finalDecision, confidence: verdict.confidence },
    });

    db.prepare(
      `UPDATE decisions SET status = 'decided', decision = ?, confidence = ?, entry = ?, stop = ?, target = ?, qty = ?, summary = ?, context_json = ?
       WHERE id = ?`,
    ).run(
      finalDecision,
      verdict.confidence,
      plan.entry ?? snap.price,
      plan.bias === 'none' ? null : plan.stop,
      plan.bias === 'none' ? null : plan.target,
      trade ? qty : 0,
      verdict.text.slice(0, 400),
      JSON.stringify({ direction: plan.bias, score: cand.score, hits: cand.hits.map((h) => h.id), regime: regime.text, techQuality: tech.quality }),
      decisionId,
    );

    let fill = null;
    if (trade) {
      fill = await submitEntry({
        symbol, side: plan.bias, qty, entry: plan.entry, stop: plan.stop, target: plan.target, decisionId,
      });
    }
    logEvent(
      'decision',
      `Council on ${symbol}: ${finalDecision}${!trade && execute ? ' (opinion only, no trade)' : ''}${trade ? ` ${qty} @ ~${plan.entry} (stop ${plan.stop}, target ${plan.target})` : ''} — ${verdict.confidence}%`,
      { decisionId, symbol, decision: finalDecision },
    );
    emit('council_end', { decisionId, symbol, decision: finalDecision, confidence: verdict.confidence, fill });
    return { decisionId, decision: finalDecision, confidence: verdict.confidence, fill };
  } catch (e) {
    db.prepare("UPDATE decisions SET status = 'error', summary = ? WHERE id = ?").run(e.message, decisionId);
    logEvent('error', `Council on ${symbol} failed: ${e.message}`);
    emit('council_end', { decisionId, symbol, decision: 'ERROR' });
    return null;
  } finally {
    inSession = false;
  }
}

/** Quick exit review when material news hits an open position. */
export async function exitReview(pos, newsItem) {
  const p = positionView(pos);
  const dir = p.side === 'long' ? 1 : -1;
  const adverse = Math.sign(newsItem.sentiment) === -dir;
  const dRow = db
    .prepare("INSERT INTO decisions (symbol, created_at, kind, trigger, status) VALUES (?, ?, 'exit-review', ?, 'deliberating')")
    .run(p.symbol, Date.now(), `news: ${newsItem.title.slice(0, 80)}`);
  const decisionId = Number(dRow.lastInsertRowid);
  emit('council_start', { decisionId, symbol: p.symbol, trigger: 'exit-review', created_at: Date.now() });

  addMessage(decisionId, 'news', {
    stance: adverse ? -1 : 1,
    text: `Breaking on ${p.symbol} (${newsItem.impact}/5, sentiment ${newsItem.sentiment}): "${newsItem.title}". ` +
      `This is ${adverse ? 'AGAINST' : 'IN FAVOUR OF'} our ${p.side.toUpperCase()} (now ${p.unrealizedPct}% / ${p.rNow}R).`,
  });

  let exit = adverse && (newsItem.impact >= 4 || (p.rNow ?? 0) < 0);
  let text = exit ? 'Material adverse news — get out, re-assess later.' : adverse ? 'Adverse but minor and we are in profit — hold, stop stays.' : 'News supports the position — hold.';
  let model = 'rules';
  const m = modelFor('chair');
  if (m) {
    try {
      const snap = getSnapshot(p.symbol);
      const { data, model: used } = await chatJSON({
        model: m,
        temperature: 0.2,
        system: 'You are the CHAIR of a trading council. Breaking news hit an open position. Decide HOLD or EXIT now.',
        user: `Position: ${p.side} ${p.qty} ${p.symbol} @ ${p.entry_price}, stop ${p.stop}, target ${p.target}, now ${p.price} (${p.rNow}R)\n` +
          `${describeSnapshot(snap)}\nNews: [${newsItem.impact}/5, sentiment ${newsItem.sentiment}] ${newsItem.title}\n\n` +
          'Return {"action":"HOLD|EXIT","rationale":"1-2 sentences"}',
      });
      exit = String(data.action).toUpperCase() === 'EXIT';
      text = data.rationale || text;
      model = used;
    } catch {
      /* rules */
    }
  }
  addMessage(decisionId, 'chair', { model, stance: exit ? -1 : 1, text: `${exit ? 'EXIT' : 'HOLD'} — ${text}` });
  db.prepare("UPDATE decisions SET status = 'decided', decision = ?, summary = ? WHERE id = ?").run(exit ? 'EXIT' : 'HOLD', text, decisionId);
  if (exit) closePosition(p.id, p.price, `news exit: ${newsItem.title.slice(0, 60)}`);
  emit('council_end', { decisionId, symbol: p.symbol, decision: exit ? 'EXIT' : 'HOLD' });
}
