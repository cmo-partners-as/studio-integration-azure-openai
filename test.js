// node --test : fake Azure endpoint. Shows routing by tier and fallback on 429 / 404 / network errors.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const calls = [];
let plan = {}; // deployment -> status
const fake = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const body = JSON.parse(b);
    calls.push({ url: req.url, key: req.headers['api-key'], model: body.model, body });
    const status = plan[body.model] || 200;
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(status === 200 ? { choices: [{ message: { content: `from ${body.model}` }, finish_reason: 'stop' }], usage: { total_tokens: 3 } } : { error: { message: 'nope' } }));
  });
});
await new Promise((r) => fake.listen(0, r));
process.env.FOUNDRY_ENDPOINT = `http://127.0.0.1:${fake.address().port}/openai/v1/`; // the long form must work too
process.env.FOUNDRY_API_KEY = 'test-key';
process.env.FOUNDRY_MODEL_FAST = 'fast-deploy';
process.env.FOUNDRY_MODEL_STRONG = 'strong-deploy';
process.env.FOUNDRY_FALLBACK_MODELS = 'backup-deploy';
const { chat, deploymentsFor } = await import('./llm.js');

test.beforeEach(() => { calls.length = 0; plan = {}; });

test('routes by tier and calls the v1 chat completions path with api-key', async () => {
  const r = await chat([{ role: 'user', content: 'hi' }], { tier: 'strong' });
  assert.equal(r.model, 'strong-deploy');
  assert.equal(calls[0].url, '/openai/v1/chat/completions');
  assert.equal(calls[0].key, 'test-key');
  assert.deepEqual(deploymentsFor('fast'), ['fast-deploy', 'backup-deploy']);
});

test('falls back when the first deployment is rate limited', async () => {
  plan = { 'fast-deploy': 429 };
  const r = await chat([{ role: 'user', content: 'hi' }]);
  assert.equal(r.model, 'backup-deploy');
  assert.equal(r.attempts.length, 1);
});

test('does not fall back on 401: that is a wrong key, not an outage', async () => {
  plan = { 'fast-deploy': 401 };
  await assert.rejects(chat([{ role: 'user', content: 'hi' }]), /401/);
  assert.equal(calls.length, 1);
});

test('fails with every attempt listed when all deployments fail', async () => {
  plan = { 'fast-deploy': 500, 'backup-deploy': 404 };
  await assert.rejects(chat([{ role: 'user', content: 'hi' }]), /fast-deploy.*backup-deploy/s);
});

test.after(() => fake.close());
