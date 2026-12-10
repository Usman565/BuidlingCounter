// TECHNICIAN: reads the chart and proposes a concrete trade plan.
import { chatJSON } from '../llm.js';
import { modelFor } from './roster.js';
import { round } from '../indicators.js';

/** Rule-based plan: ATR stop, 2R target. */
export function rulePlan(snap, bias) {
  const px = snap.price;
  const atrD = snap.atr14 || px * 0.02;
  const dist = Math.min(Math.max(atrD * 1.2, px * 0.015), px * 0.08);
  const side = bias === 'short' ? 'short' : 'long';
  const stop = side === 'long' ? px - dist : px + dist;
  const target = side === 'long' ? px + dist * 2 : px - dist * 2;
  return { bias: side, entry: round(px), stop: round(stop), target: round(target), horizon: 'swing' };
}

function ruleQuality(snap, cand, side) {
  let q = Math.min(6, cand.score);
  const d = side === 'long' ? 1 : -1;
  if (snap.sma50 && Math.sign(snap.price - snap.sma50) === d) q += 1;
  if (snap.sma200 && Math.sign(snap.price - snap.sma200) === d) q += 0.5;
  if (snap.vwap && Math.sign(snap.price - snap.vwap) === d) q += 1;
  if (snap.rsi14 != null && ((d > 0 && snap.rsi14 > 78) || (d < 0 && snap.rsi14 < 22))) q -= 2;
  return Math.max(0, Math.min(10, Math.round(q * 10) / 10));
}

/** Make sure a plan is coherent; repair it with rules if not. */
export function sanitizePlan(plan, snap, fallbackBias) {
  const base = rulePlan(snap, plan?.bias === 'short' || plan?.bias === 'long' ? plan.bias : fallbackBias);
  if (!plan || !['long', 'short', 'none'].includes(plan.bias)) return { ...base, repaired: true };
  if (plan.bias === 'none') return { ...plan, entry: snap.price };
  const px = snap.price;
  let { stop, target } = plan;
  stop = Number(stop);
  target = Number(target);
  const d = plan.bias === 'long' ? 1 : -1;
  const stopOk = Number.isFinite(stop) && (px - stop) * d > px * 0.004 && Math.abs(px - stop) < px * 0.15;
  const tgtOk = Number.isFinite(target) && (target - px) * d > 0 && Math.abs(target - px) >= Math.abs(px - (stopOk ? stop : base.stop)) * 1.2;
  return {
    ...plan,
    entry: round(px),
    stop: stopOk ? round(stop) : base.stop,
    target: tgtOk ? round(target) : round(px + d * Math.abs(px - (stopOk ? stop : base.stop)) * 2),
    repaired: !stopOk || !tgtOk,
  };
}

export async function technicalView({ snap, cand, brief }) {
  const model = modelFor('technical');
  if (model) {
    try {
      const { data, model: used } = await chatJSON({
        model,
        system:
          'You are the TECHNICIAN on a US stock trading council. Read the data and propose ONE trade plan or none. ' +
          'Use structure (VWAP, prior day high/low, SMAs, 52w levels, ATR) for logical stops. Targets must give at least 1.5R. ' +
          'Be decisive but say "none" if the chart is messy.',
        user:
          `${brief}\n\nScanner flags: ${cand.hits.map((h) => `${h.label} (${h.why})`).join('; ')}\n\n` +
          'Return {"bias":"long|short|none","entry":0,"stop":0,"target":0,"horizon":"intraday|swing",' +
          '"quality":0-10,"analysis":"2-3 sentences citing levels"}',
      });
      const plan = sanitizePlan(data, snap, cand.bias);
      return {
        plan,
        quality: Math.max(0, Math.min(10, Number(data.quality) || 0)),
        text: data.analysis || '',
        model: used,
      };
    } catch {
      /* rules below */
    }
  }
  const side = cand.bias === 'short' ? 'short' : 'long';
  const plan = rulePlan(snap, side);
  const quality = ruleQuality(snap, cand, side);
  const notes = [];
  if (snap.vwap) notes.push(`${snap.price > snap.vwap ? 'above' : 'below'} VWAP ${snap.vwap}`);
  if (snap.sma50) notes.push(`${snap.price > snap.sma50 ? 'above' : 'below'} 50SMA ${snap.sma50}`);
  if (snap.rsi14 != null) notes.push(`RSI ${snap.rsi14}`);
  return {
    plan: quality < 2.5 ? { ...plan, bias: 'none' } : plan,
    quality,
    text: `${cand.hits.map((h) => h.label).join(' + ')}; ${notes.join(', ')}. ` +
      (quality < 2.5 ? 'Not enough confluence — no trade.' : `Plan ${side.toUpperCase()} ${plan.entry}, stop ${plan.stop} (1.2×ATR), target ${plan.target} (2R).`),
    model: 'rules',
  };
}
