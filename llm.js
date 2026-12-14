// Azure OpenAI / Microsoft Foundry chat completions on the v1 API, with deployment routing and fallback.
// Docs: https://learn.microsoft.com/en-us/azure/ai-foundry/openai/api-version-lifecycle
//
// Variable names start with FOUNDRY_ on purpose: CMO Studio keeps the AZURE_* names for itself.
//
// Routing:  tier "fast"   -> FOUNDRY_MODEL_FAST      (cheap, many calls)
//           tier "strong" -> FOUNDRY_MODEL_STRONG    (better judgement, fewer calls; falls back to fast when empty)
// Fallback: if the chosen deployment fails in a way another deployment could fix (network, timeout, 404, 408, 429,
//           5xx), the next one in FOUNDRY_FALLBACK_MODELS is tried. 400 and 401 are your bug: they are not retried.

const endpoint = () => {
  let e = String(process.env.FOUNDRY_ENDPOINT || '').trim().replace(/\/+$/, '');
  if (e.endsWith('/openai/v1')) e = e.slice(0, -'/openai/v1'.length); // accept both forms of the address
  return e;
};
const list = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);

export const info = () => ({ provider: 'azure-openai', fast: process.env.FOUNDRY_MODEL_FAST || null, strong: process.env.FOUNDRY_MODEL_STRONG || null, fallbacks: list(process.env.FOUNDRY_FALLBACK_MODELS) });

export function deploymentsFor(tier = 'fast') {
  const first = tier === 'strong' ? process.env.FOUNDRY_MODEL_STRONG || process.env.FOUNDRY_MODEL_FAST : process.env.FOUNDRY_MODEL_FAST;
  return [...new Set([first, ...list(process.env.FOUNDRY_FALLBACK_MODELS)].map((s) => String(s || '').trim()).filter(Boolean))];
}

const canFailOver = (status) => status === 0 || status === 404 || status === 408 || status === 429 || status >= 500;

async function callOnce(deployment, messages, opts) {
  const send = async (withTemperature) => {
    const body = { model: deployment, messages, max_completion_tokens: Number(opts.max_tokens || process.env.MAX_TOKENS || 1024) };
    // Some newer models accept only the default temperature, so it is sent only when you set LLM_TEMPERATURE.
    if (withTemperature && process.env.LLM_TEMPERATURE) body.temperature = Number(process.env.LLM_TEMPERATURE);
    try {
      return await fetch(`${endpoint()}/openai/v1/chat/completions`, {
        method: 'POST',
        headers: { 'api-key': process.env.FOUNDRY_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Number(process.env.FOUNDRY_TIMEOUT_MS || 60_000)),
      });
    } catch (e) {
      throw Object.assign(new Error(`network: ${e.name === 'TimeoutError' ? 'timeout' : e.message}`), { status: 0 });
    }
  };
  let res = await send(true);
  let text = res.ok ? '' : await res.text();
  if (res.status === 400 && process.env.LLM_TEMPERATURE && /temperature/i.test(text)) { res = await send(false); text = res.ok ? '' : await res.text(); }
  if (!res.ok) throw Object.assign(new Error(`${res.status}: ${text.slice(0, 300)}`), { status: res.status });
  const data = await res.json();
  const choice = data.choices && data.choices[0];
  if (!choice) throw Object.assign(new Error(`no choices in answer: ${JSON.stringify(data).slice(0, 200)}`), { status: 502 });
  return { text: (choice.message && choice.message.content) || '', finish_reason: choice.finish_reason, usage: data.usage };
}

export async function chat(messages, opts = {}) {
  if (!endpoint() || !process.env.FOUNDRY_API_KEY) throw new Error('FOUNDRY_ENDPOINT and FOUNDRY_API_KEY must be set');
  const order = deploymentsFor(opts.tier);
  if (!order.length) throw new Error('Set FOUNDRY_MODEL_FAST (a deployment name from your Foundry resource)');
  const msgs = process.env.SYSTEM_PROMPT ? [{ role: 'system', content: process.env.SYSTEM_PROMPT }, ...messages] : messages;
  const attempts = [];
  for (const deployment of order) {
    try {
      const r = await callOnce(deployment, msgs, opts);
      return { ...r, model: deployment, tier: opts.tier || 'fast', attempts };
    } catch (e) {
      attempts.push({ deployment, error: e.message });
      if (!canFailOver(e.status)) throw Object.assign(new Error(`Azure OpenAI (${deployment}) ${e.message}`), { upstream: true, attempts });
    }
  }
  throw Object.assign(new Error(`All deployments failed: ${attempts.map((a) => `${a.deployment} -> ${a.error}`).join(' | ')}`), { upstream: true, attempts });
}

export const stream = null; // this example answers in one piece
