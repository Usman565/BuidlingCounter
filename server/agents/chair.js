// CHAIR / PORTFOLIO MANAGER: hears the council and makes the call.
import { chatJSON } from '../llm.js';
import { modelFor } from './roster.js';

export function ruleVerdict({ plan, tech, bull, bear, risk, newsTone }) {
  if (!risk.approved || plan.bias === 'none') return { decision: 'PASS', confidence: 0 };
  const d = plan.bias === 'short' ? -1 : 1;
  let c = 25 + tech.quality * 3.5 + (bull.conviction - bear.conviction) * 3.5 + newsTone * d * 10;
  c = Math.max(0, Math.min(90, Math.round(c)));
  return { decision: plan.bias === 'short' ? 'SHORT' : 'LONG', confidence: c };
}

export async function chairDecision(ctx) {
  const { plan, tech, bull, bear, risk, newsView, brief, minConfidence } = ctx;
  const rule = ruleVerdict(ctx);
  if (!risk.approved || plan.bias === 'none') {
    return {
      decision: 'PASS',
      confidence: 0,
      text: plan.bias === 'none' ? 'Technician sees no trade. Pass.' : `Risk vetoed: ${risk.vetoes.join('; ')}. Pass.`,
      model: 'rules',
    };
  }
  const model = modelFor('chair');
  if (model) {
    try {
      const dirWord = plan.bias.toUpperCase();
      const { data, model: used } = await chatJSON({
        model,
        temperature: 0.3,
        maxTokens: 600,
        system:
          'You are the CHAIR / portfolio manager of a paper-trading council for US stocks. You alone decide. ' +
          `Weigh each member, discount weak arguments, and only take trades with real edge. The trade executes if you choose ` +
          `${dirWord} with confidence >= ${minConfidence}. Passing is fine — capital preservation matters. ` +
          'You may tighten the stop or adjust the target (must keep >=1.5R).',
        user:
          `${brief}\n\nNEWS ANALYST: ${newsView.text}\nTECHNICIAN (quality ${tech.quality}/10): ${tech.text}\n` +
          `Plan: ${dirWord} ${plan.entry} stop ${plan.stop} target ${plan.target}\n` +
          `BULL (${bull.conviction}/10):\n${bull.text}\nBEAR (${bear.conviction}/10):\n${bear.text}\nRISK: ${risk.text}\n\n` +
          `Return {"decision":"${dirWord}|PASS","confidence":0-100,"stop":${plan.stop},"target":${plan.target},"rationale":"2-3 sentences"}`,
      });
      const decision = String(data.decision || '').toUpperCase() === dirWord ? dirWord : 'PASS';
      return {
        decision,
        confidence: Math.max(0, Math.min(100, Number(data.confidence) || 0)),
        stop: Number(data.stop) || plan.stop,
        target: Number(data.target) || plan.target,
        text: data.rationale || '',
        model: used,
      };
    } catch {
      /* rules */
    }
  }
  const go = rule.confidence >= minConfidence;
  return {
    ...rule,
    decision: go ? rule.decision : 'PASS',
    text:
      `Technician ${tech.quality}/10, Bull ${bull.conviction} vs Bear ${bear.conviction}, news tone ${newsView.tone > 0 ? 'supportive' : newsView.tone < 0 ? 'hostile' : 'neutral'}. ` +
      (go ? `Confidence ${rule.confidence}% clears the ${minConfidence}% bar — taking it.` : `Confidence ${rule.confidence}% is below the ${minConfidence}% bar — pass.`),
    model: 'rules',
  };
}
