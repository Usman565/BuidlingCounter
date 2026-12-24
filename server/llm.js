// OpenRouter client: one API key, many model families (Claude, GPT, Gemini, Grok, DeepSeek...).
import { config } from './config.js';

const URL = 'https://openrouter.ai/api/v1/chat/completions';
const stats = { calls: 0, failures: 0, promptTokens: 0, completionTokens: 0, lastError: null };

export function llmAvailable() {
  return config.councilAI && Boolean(config.openrouterKey) && process.env.LLM_DISABLED !== 'true';
}
export function llmStats() {
  return { enabled: llmAvailable(), ...stats };
}

function extractJSON(text) {
  if (!text) throw new Error('empty response');
  const cleaned = text.replace(/```(?:json)?/gi, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON object in response');
  return JSON.parse(cleaned.slice(start, end + 1));
}

/** Ask a model for a JSON object. Throws on failure (callers fall back to rules). */
export async function chatJSON({ model, system, user, maxTokens = 700, temperature = 0.4 }) {
  if (!llmAvailable()) throw new Error('LLM disabled (needs OPENROUTER_API_KEY and COUNCIL_AI=true)');
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    stats.calls++;
    try {
      const res = await fetch(URL, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.openrouterKey}`,
          'content-type': 'application/json',
          'x-title': 'Council Terminal',
        },
        body: JSON.stringify({
          model,
          temperature,
          max_tokens: maxTokens,
          messages: [
            { role: 'system', content: `${system}\n\nRespond with a single JSON object only. No prose outside the JSON.` },
            { role: 'user', content: user },
          ],
        }),
        signal: AbortSignal.timeout(90e3),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
      stats.promptTokens += j.usage?.prompt_tokens || 0;
      stats.completionTokens += j.usage?.completion_tokens || 0;
      return { data: extractJSON(j.choices?.[0]?.message?.content), model: j.model || model };
    } catch (e) {
      lastErr = e;
      stats.failures++;
      stats.lastError = `${model}: ${e.message}`;
    }
  }
  throw lastErr;
}
