// BULL and BEAR: argue for and against the proposed trade.
import { chatJSON } from '../llm.js';
import { modelFor } from './roster.js';

function ruleArgs(side, { snap, plan, news, regime, cand }) {
  const d = plan.bias === 'short' ? -1 : 1;
  const pro = [];
  const con = [];
  for (const h of cand.hits) (h.bias === d ? pro : h.bias === -d ? con : pro).push(h.why);
  const newsAligned = news.filter((n) => n.impact >= 3 && Math.sign(n.sentiment) === d);
  const newsAgainst = news.filter((n) => n.impact >= 3 && Math.sign(n.sentiment) === -d);
  if (newsAligned.length) pro.push(`${newsAligned.length} material headline(s) support it: "${newsAligned[0].title.slice(0, 70)}"`);
  if (newsAgainst.length) con.push(`${newsAgainst.length} material headline(s) cut against it: "${newsAgainst[0].title.slice(0, 70)}"`);
  if (regime.tone * d > 0) pro.push('Broad market is moving our way');
  if (regime.tone * d < 0) con.push('Fighting the broad market tape');
  if (snap.relVol != null && snap.relVol < 1) con.push(`Volume is light (${snap.relVol}x) — weak participation`);
  if (snap.relVol >= 2) pro.push(`Heavy participation (${snap.relVol}x normal volume)`);
  if (d > 0 && snap.rsi14 > 72) con.push(`Extended: RSI ${snap.rsi14}, chasing risk`);
  if (d < 0 && snap.rsi14 < 28) con.push(`Already oversold: RSI ${snap.rsi14}, squeeze risk`);
  if (Math.abs(snap.changePct) > 8) con.push(`Already moved ${snap.changePct}% today — much may be priced in`);
  if (snap.vwap && (snap.price - snap.vwap) * d > 0) pro.push(`Holding the right side of VWAP (${snap.vwap})`);
  if (snap.vwap && (snap.price - snap.vwap) * d < 0) con.push(`On the wrong side of VWAP (${snap.vwap})`);
  const rr = Math.abs(plan.target - plan.entry) / Math.abs(plan.entry - plan.stop);
  if (rr >= 1.95) pro.push(`Reward/risk ${rr.toFixed(1)}:1`);
  else con.push(`Only ${rr.toFixed(1)}:1 reward/risk`);

  const mine = side === 'bull' ? pro : con;
  const theirs = side === 'bull' ? con : pro;
  const conviction = Math.max(0, Math.min(10, Math.round((2 + mine.length * 1.6 - theirs.length * 0.6) * 10) / 10));
  return {
    conviction,
    text: mine.length ? mine.map((x) => `• ${x}`).join('\n') : side === 'bull' ? '• Little to like here.' : '• No serious objections.',
    model: 'rules',
  };
}

async function argue(side, ctx) {
  const model = modelFor(side);
  if (model) {
    const dirWord = ctx.plan.bias === 'short' ? 'SHORT' : 'LONG';
    try {
      const { data, model: used } = await chatJSON({
        model,
        temperature: 0.7,
        system:
          side === 'bull'
            ? `You are the BULL on a trading council. Make the strongest honest case FOR taking this ${dirWord} trade now. ` +
              'Use specifics (levels, catalysts, volume). Do not invent facts. Rate your genuine conviction 0-10 — low if the case is weak.'
            : `You are the BEAR / SKEPTIC on a trading council. Make the strongest honest case AGAINST taking this ${dirWord} trade now: ` +
              'priced-in news, extension, weak volume, bad R:R, macro risk, upcoming events. Do not invent facts. ' +
              'Rate your conviction 0-10 that the trade should be REJECTED.',
        user: `${ctx.brief}\n\nProposed: ${dirWord} ${ctx.plan.entry}, stop ${ctx.plan.stop}, target ${ctx.plan.target}.\n` +
          `Technician said: ${ctx.techText}\n\nReturn {"conviction":0-10,"points":["...","..."]}`,
      });
      const pts = Array.isArray(data.points) ? data.points : [String(data.argument || '')];
      return {
        conviction: Math.max(0, Math.min(10, Number(data.conviction) || 0)),
        text: pts.filter(Boolean).map((p) => `• ${p}`).join('\n'),
        model: used,
      };
    } catch {
      /* rules */
    }
  }
  return ruleArgs(side, ctx);
}

export const bullCase = (ctx) => argue('bull', ctx);
export const bearCase = (ctx) => argue('bear', ctx);
