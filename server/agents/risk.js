// RISK MANAGER: hard limits (non-negotiable) + optional AI judgement that can only shrink or veto.
import { chatJSON } from '../llm.js';
import { modelFor } from './roster.js';
import { config } from '../config.js';
import { getSetting } from '../db.js';
import { nextEarnings, describeEarnings, earningsUnknown } from '../market/finnhub.js';
import { getAccount, pendingOrders } from '../broker.js';

export function riskLimits() {
  return {
    riskPerTradePct: getSetting('riskPerTradePct', config.riskPerTradePct),
    maxPositionPct: getSetting('maxPositionPct', config.maxPositionPct),
    maxOpenPositions: getSetting('maxOpenPositions', config.maxOpenPositions),
    maxDailyLossPct: getSetting('maxDailyLossPct', config.maxDailyLossPct),
    minConfidence: getSetting('minConfidence', config.minConfidence),
    allowShorts: getSetting('allowShorts', config.allowShorts),
  };
}

/** Is there room to open anything at all? (Checked before convening, to save AI calls.) */
export function capacity() {
  const L = riskLimits();
  const acct = getAccount();
  if (acct.positions.length + pendingOrders().length >= L.maxOpenPositions) return { ok: false, why: 'all position slots are full' };
  if (acct.dayPnlPct <= -L.maxDailyLossPct) return { ok: false, why: `daily loss limit hit (${acct.dayPnlPct}%)` };
  if (acct.buyingPower < acct.equity * 0.02) return { ok: false, why: 'no buying power left' };
  return { ok: true };
}

/** Shares to trade: risk-based, capped by position size and buying power. cut halves it around earnings. */
export function sizeTrade({ equity, buyingPower, entry, stop, limits, cut = false }) {
  const f = cut ? 0.5 : 1;
  const perShareRisk = Math.abs(entry - stop);
  const wanted = perShareRisk > 0 ? Math.floor((((equity * limits.riskPerTradePct) / 100) * f) / perShareRisk) : 0;
  const cap = Math.min(Math.floor(((equity * limits.maxPositionPct) / 100 / entry) * f), Math.floor(buyingPower / entry));
  return { qty: Math.max(0, Math.min(wanted, cap)), capped: wanted > cap };
}

/** Deterministic checks and sizing. */
export function hardRisk(symbol, plan) {
  const L = riskLimits();
  const acct = getAccount();
  const vetoes = [];
  if (plan.bias === 'none') vetoes.push('No trade proposed');
  if (plan.bias === 'short' && !L.allowShorts) vetoes.push('Shorting is disabled');
  if (acct.positions.some((p) => p.symbol === symbol) || pendingOrders().some((o) => o.symbol === symbol))
    vetoes.push(`Already have exposure to ${symbol}`);
  const slots = acct.positions.length + pendingOrders().length;
  if (slots >= L.maxOpenPositions) vetoes.push(`Max open positions (${L.maxOpenPositions}) reached`);
  if (acct.dayPnlPct <= -L.maxDailyLossPct) vetoes.push(`Daily loss limit hit (${acct.dayPnlPct}% today)`);

  // Earnings can jump straight past a stop. No new trades right before a report, and half size
  // when one falls inside the holding period (positions run up to 10 days).
  const earnings = nextEarnings(symbol);
  if (earnings && earnings.sessions <= 1) vetoes.push(`${symbol} ${describeEarnings(earnings)}`);
  const unknown = earningsUnknown();
  const earningsCut = unknown || Boolean(earnings && earnings.sessions > 1 && earnings.days <= 10);

  const perShareRisk = Math.abs(plan.entry - plan.stop);
  // Money already promised to queued orders isn't available
  const reserved = pendingOrders().reduce((s, o) => s + o.qty * (JSON.parse(o.note || '{}').entry ?? 0), 0);
  const { qty, capped } = sizeTrade({
    equity: acct.equity, buyingPower: Math.max(0, acct.buyingPower - reserved), entry: plan.entry, stop: plan.stop, limits: L, cut: earningsCut,
  });
  if (!vetoes.length && qty < 1) vetoes.push('Not enough buying power for even 1 share');
  else if (!vetoes.length && qty * plan.entry < acct.equity * 0.02)
    vetoes.push(`Position would be too small to matter ($${Math.round(qty * plan.entry)}) — not enough buying power left`);

  return {
    approved: vetoes.length === 0,
    vetoes,
    qty,
    riskDollars: Math.round(qty * perShareRisk),
    riskPct: Math.round(((qty * perShareRisk) / acct.equity) * 1000) / 10,
    notional: Math.round(qty * plan.entry),
    capped,
    earningsNote: !earningsCut ? '' : unknown ? 'Half size: the earnings calendar is unavailable. ' : `Half size: ${symbol} ${describeEarnings(earnings)}. `,
    limits: L,
    equity: acct.equity,
    openCount: acct.positions.length,
    held: acct.positions.map((p) => `${p.side} ${p.symbol}`),
  };
}

export async function riskReview({ symbol, plan, brief, bull, bear }) {
  const hard = hardRisk(symbol, plan);
  const base = `${hard.earningsNote}Size ${hard.qty} sh (~$${hard.notional.toLocaleString()}), risking $${hard.riskDollars} = ${hard.riskPct}% of equity` +
    `${hard.capped ? ' (capped by position/buying-power limit)' : ''}. Open positions: ${hard.openCount}/${hard.limits.maxOpenPositions}.`;
  if (!hard.approved) return { ...hard, sizeMult: 0, text: `VETO: ${hard.vetoes.join('; ')}.`, model: 'rules' };

  let sizeMult = 1;
  let note = '';
  const model = modelFor('risk');
  if (model) {
    try {
      const { data, model: used } = await chatJSON({
        model,
        temperature: 0.2,
        system:
          'You are the RISK MANAGER on a trading council. Hard limits are already enforced. Your job: decide whether to keep ' +
          'full size, reduce, or veto, considering correlation with existing positions, event risk, liquidity, and how much the ' +
          'bear case worries you. size_multiplier is between 0 (veto) and 1 (full size).',
        user: `${brief}\n\nPlan: ${plan.bias.toUpperCase()} ${plan.entry} stop ${plan.stop} target ${plan.target}\n${base}\n` +
          `Existing positions: ${hard.held.join(', ') || 'none'}\nBull (${bull.conviction}/10): ${bull.text}\nBear (${bear.conviction}/10): ${bear.text}\n\n` +
          'Return {"size_multiplier":0-1,"comment":"1-2 sentences"}',
      });
      sizeMult = Math.max(0, Math.min(1, Number(data.size_multiplier)));
      if (!Number.isFinite(sizeMult)) sizeMult = 1;
      note = data.comment || '';
      const qty = Math.floor(hard.qty * sizeMult);
      if (qty < 1) return { ...hard, approved: false, qty: 0, sizeMult, vetoes: ['Risk manager veto'], text: `VETO: ${note}`, model: used };
      const perShare = Math.abs(plan.entry - plan.stop);
      return {
        ...hard,
        qty,
        sizeMult,
        riskDollars: Math.round(qty * perShare),
        riskPct: Math.round(((qty * perShare) / hard.equity) * 1000) / 10,
        notional: Math.round(qty * plan.entry),
        text: `${hard.earningsNote}${sizeMult < 1 ? `Reduced to ${Math.round(sizeMult * 100)}% size. ` : ''}${note} → ${qty} sh, risking $${Math.round(qty * perShare)}.`,
        model: used,
      };
    } catch {
      /* rules */
    }
  }
  // Rule-based: trim when the bear is louder than the bull
  if (bear.conviction > bull.conviction + 2) sizeMult = 0.5;
  const qty = Math.max(1, Math.floor(hard.qty * sizeMult));
  const perShare = Math.abs(plan.entry - plan.stop);
  return {
    ...hard,
    qty,
    sizeMult,
    riskDollars: Math.round(qty * perShare),
    notional: Math.round(qty * plan.entry),
    riskPct: Math.round(((qty * perShare) / hard.equity) * 1000) / 10,
    text:
      hard.earningsNote +
      (sizeMult < 1 ? 'Bear case is stronger — half size. ' : '') +
      `Size ${qty} sh (~$${Math.round(qty * plan.entry).toLocaleString()}), risking $${Math.round(qty * perShare)} = ` +
      `${Math.round(((qty * perShare) / hard.equity) * 1000) / 10}% of equity${hard.capped ? ' (capped by position/buying-power limit)' : ''}. ` +
      `Open positions: ${hard.openCount}/${hard.limits.maxOpenPositions}.`,
    model: 'rules',
  };
}
