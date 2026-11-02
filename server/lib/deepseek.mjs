// DeepSeek for the text-only AI calls (page text -> tenders, translate). Images and PDFs stay on Claude.
// It speaks the Anthropic request/response shape on the outside, so callers swap `anthropic.messages.create`
// for `deepseekCreate` and nothing else changes. Plain fetch, no new dependency.
//
// .env:  TEXT_PROVIDER=deepseek   DEEPSEEK_API_KEY=sk-...   DEEPSEEK_MODEL=deepseek-flash (default)
// Off unless both TEXT_PROVIDER and the key are set. Callers fall back to Claude when this throws.

const BASE = () => (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/$/, '');
export const deepseekModel = () => process.env.DEEPSEEK_MODEL || 'deepseek-flash';
export const deepseekEnabled = () => (process.env.TEXT_PROVIDER || '').toLowerCase() === 'deepseek' && !!process.env.DEEPSEEK_API_KEY;

const textOf = (c) => (typeof c === 'string' ? c : c.map((b) => { if (b.type !== 'text') throw new Error(`DeepSeek path is text-only (got a ${b.type} block)`); return b.text; }).join('\n'));

function toRequest(p) {
  const messages = [];
  if (p.system) messages.push({ role: 'system', content: textOf(p.system) });
  for (const m of p.messages) messages.push({ role: m.role, content: textOf(m.content) });
  const body = {
    model: deepseekModel(),
    messages,
    max_tokens: p.max_tokens,
    // forced tool_choice is rejected in thinking mode, and extraction needs no reasoning
    thinking: { type: 'disabled' },
    temperature: 0,
  };
  if (p.tools?.length) {
    body.tools = p.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));
    if (p.tool_choice?.type === 'tool') body.tool_choice = { type: 'function', function: { name: p.tool_choice.name } };
  }
  return body;
}

// Anthropic-shaped answer: content[] with text / tool_use, stop_reason, usage.
function toResponse(j) {
  const choice = j.choices?.[0];
  const msg = choice?.message || {};
  const content = [];
  if (msg.content) content.push({ type: 'text', text: msg.content });
  const length = choice?.finish_reason === 'length';
  for (const tc of msg.tool_calls || []) {
    let input;
    try { input = JSON.parse(tc.function?.arguments || ''); } catch { input = undefined; }
    if (input !== undefined) content.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input });
    else if (!length) throw new Error('DeepSeek returned unparseable tool arguments');
  }
  return {
    content,
    stop_reason: length ? 'max_tokens' : 'end_turn',
    // prompt_tokens includes cache hits; priced at the miss rate in usage.mjs (a slight overestimate)
    usage: { input_tokens: j.usage?.prompt_tokens || 0, output_tokens: j.usage?.completion_tokens || 0 },
  };
}

export async function deepseekCreate(params, opts = {}) {
  const body = JSON.stringify(toRequest(params));
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const timeout = AbortSignal.timeout(150_000);
      const res = await fetch(`${BASE()}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}` },
        body,
        signal: opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout,
      });
      if (!res.ok) throw Object.assign(new Error(`DeepSeek ${res.status}: ${(await res.text()).slice(0, 300)}`), { status: res.status });
      return toResponse(await res.json());
    } catch (err) {
      lastErr = err;
      if (opts.signal?.aborted) throw err;
      const retryable = err.status === 429 || err.status >= 500 || err.status === undefined; // network / timeout
      if (attempt < 3 && retryable) { await new Promise((r) => setTimeout(r, 1000 * attempt)); continue; }
      throw err;
    }
  }
  throw lastErr;
}

/** Try DeepSeek, else Claude. `claude` is anthropic.messages.create-shaped. Returns { resp, model }. */
export async function createText(params, opts, claude, claudeModel, log = console.warn, gate = (fn) => fn()) {
  if (deepseekEnabled()) {
    // `gate` is the caller's concurrency limiter; it wraps only the DeepSeek call, since `claude` is usually gated already
    try { return { resp: await gate(() => deepseekCreate(params, opts)), model: deepseekModel() }; }
    catch (err) {
      if (opts?.signal?.aborted) throw err;
      log(`[deepseek] ${String(err.message).split('\n')[0]}, using Claude for this call`);
    }
  }
  return { resp: await claude({ ...params, model: claudeModel }, opts), model: claudeModel };
}
