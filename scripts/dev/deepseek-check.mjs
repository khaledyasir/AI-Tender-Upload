// Offline check of server/lib/deepseek.mjs (mocked fetch, no key or network needed): node scripts/dev/deepseek-check.mjs
import assert from 'node:assert/strict';
process.env.TEXT_PROVIDER = 'deepseek';
process.env.DEEPSEEK_API_KEY = 'test';
const { deepseekCreate, createText, deepseekEnabled } = await import('../../server/lib/deepseek.mjs');

let sent;
const reply = (choice, usage = { prompt_tokens: 100, completion_tokens: 20 }) => async (url, init) => {
  sent = JSON.parse(init.body);
  return { ok: true, json: async () => ({ choices: [choice], usage }) };
};
const params = {
  model: 'claude-sonnet-5', max_tokens: 16000,
  system: [{ type: 'text', text: 'SYS', cache_control: { type: 'ephemeral' } }],
  tools: [{ name: 'record_tenders', description: 'd', input_schema: { type: 'object', properties: {} } }],
  tool_choice: { type: 'tool', name: 'record_tenders' },
  messages: [{ role: 'user', content: [{ type: 'text', text: 'page' }] }],
};

assert.ok(deepseekEnabled());

// request is translated: system string, function tool, forced choice, thinking off
globalThis.fetch = reply({ finish_reason: 'tool_calls', message: { tool_calls: [{ id: 'c1', function: { name: 'record_tenders', arguments: '{"tenders":[{"tenderNumber":"7"}]}' } }] } });
let r = await deepseekCreate(params);
assert.equal(sent.messages[0].content, 'SYS');
assert.equal(sent.tools[0].function.name, 'record_tenders');
assert.deepEqual(sent.tool_choice, { type: 'function', function: { name: 'record_tenders' } });
assert.equal(sent.thinking.type, 'disabled');
assert.equal(r.content.find((c) => c.type === 'tool_use').input.tenders[0].tenderNumber, '7');
assert.equal(r.usage.input_tokens, 100);

// cut off mid-answer -> max_tokens (the caller splits the page), not an error
globalThis.fetch = reply({ finish_reason: 'length', message: { tool_calls: [{ function: { name: 'record_tenders', arguments: '{"tenders":[{"ten' } }] } });
r = await deepseekCreate(params);
assert.equal(r.stop_reason, 'max_tokens');
assert.ok(!r.content.some((c) => c.type === 'tool_use'));

// garbage arguments on a finished answer -> throws, so createText falls back to Claude
globalThis.fetch = reply({ finish_reason: 'tool_calls', message: { tool_calls: [{ function: { name: 'record_tenders', arguments: 'nope' } }] } });
await assert.rejects(deepseekCreate(params));
let claudeCalled = null;
const out = await createText(params, undefined, async (p) => { claudeCalled = p.model; return { content: [], usage: {} }; }, 'claude-sonnet-5', () => {});
assert.equal(claudeCalled, 'claude-sonnet-5');
assert.equal(out.model, 'claude-sonnet-5');

// an image block never goes to DeepSeek
await assert.rejects(deepseekCreate({ ...params, messages: [{ role: 'user', content: [{ type: 'image', source: {} }] }] }), /text-only/);

// HTTP error (e.g. 402 no balance) -> falls back to Claude
globalThis.fetch = async () => ({ ok: false, status: 402, text: async () => 'Insufficient Balance' });
claudeCalled = null;
await createText(params, undefined, async (p) => { claudeCalled = p.model; return { content: [], usage: {} }; }, 'claude-sonnet-5', () => {});
assert.equal(claudeCalled, 'claude-sonnet-5');

console.log('deepseek adapter: all checks passed');
