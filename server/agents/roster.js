import { config } from '../config.js';
import { llmAvailable } from '../llm.js';

export const ROSTER = [
  { id: 'scout', name: 'SCOUT', role: 'Scans the market for setups and brings candidates to the table', model: null, color: '#5ec8ff' },
  { id: 'news', name: 'NEWS ANALYST', role: 'Reads headlines, scores sentiment & impact, spots catalysts', model: 'news', color: '#ffd24a' },
  { id: 'technical', name: 'TECHNICIAN', role: 'Reads the chart, proposes direction, entry, stop & target', model: 'technical', color: '#b48cff' },
  { id: 'bull', name: 'BULL', role: 'Argues for the trade', model: 'bull', color: '#3ddc84' },
  { id: 'bear', name: 'BEAR', role: 'Argues against the trade — finds what can go wrong', model: 'bear', color: '#ff5a5a' },
  { id: 'risk', name: 'RISK MGR', role: 'Sizes the position, enforces limits, holds a veto', model: 'risk', color: '#ff9f1c' },
  { id: 'chair', name: 'CHAIR (PM)', role: 'Weighs the debate, makes the final call and executes', model: 'chair', color: '#ffffff' },
  { id: 'monitor', name: 'MONITOR', role: 'Manages open positions: stops, targets, trailing, news exits', model: null, color: '#8aa0b4' },
];

export function modelFor(agentId) {
  const a = ROSTER.find((r) => r.id === agentId);
  if (!a?.model || !llmAvailable()) return null;
  return config.models[a.model];
}

export function rosterView() {
  return ROSTER.map((a) => ({ ...a, model: a.model ? (llmAvailable() ? config.models[a.model] : 'rules') : 'rules' }));
}
