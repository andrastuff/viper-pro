import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { ChatGptTokens } from '../src/models/chatgpt/tokens.ts';
import { ChatGptPlanGateway } from '../src/models/chatgpt/gateway.ts';
import { AntigravityClient } from '../src/models/antigravity/client.ts';
import { AntigravityGateway } from '../src/models/antigravity/gateway.ts';

const scope = { actorId: 'fixture', appId: 'test' };
const request = { scope, conversationId: 'c', modelCallId: 'm', model: 'model', maxOutputTokens: 100,
  tools: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }] };

test('expired refresh credentials are non-retryable and can be reconnected after an actual HTTP failure', async () => {
  let state = 'expired', requests = 0;
  const server = createServer((_req, res) => {
    requests++;
    res.writeHead(state === 'expired' ? 400 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(state === 'expired' ? { error: 'invalid_grant', error_description: 'private fixture' }
      : { access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600, scope: 'chatgpt.tokens.use.direct' }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const fetcher = (_url, options) => fetch(`http://127.0.0.1:${server.address().port}/token`, options);
  try {
    let credential = { accessToken: 'old', refreshToken: 'old-refresh', clientId: 'id', expiresAt: 0, scope: 'chatgpt.tokens.use.direct' };
    const tokens = new ChatGptTokens({ load: async () => credential, save: async (_s, value) => { credential = value; }, remove: async () => true }, fetcher);
    const replay = { load: async () => null, capture: async (_s, _c, value) => value };
    const chat = new ChatGptPlanGateway(s => tokens.access(s), replay, async () => new Response('', { status: 401 }));
    const failed = await chat.generate(request);
    assert.equal(failed.error.code, 'authentication_required'); assert.equal(failed.error.retryable, false);
    assert.doesNotMatch(JSON.stringify(failed), /private fixture|old-refresh/);
    const client = new AntigravityClient({ clientId: 'id', clientSecret: 'fixture-secret', tokens: { load: async () => 'old-refresh' }, fetcher });
    const anti = new AntigravityGateway(client, { load: async () => null, save: async () => {} });
    const rejected = await anti.generate(request);
    assert.equal(rejected.error.code, 'authentication_required'); assert.equal(rejected.error.retryable, false);
    assert.doesNotMatch(JSON.stringify(rejected), /private fixture|old-refresh/);
    assert.equal(requests, 2);
    state = 'connected';
    assert.equal(await tokens.access(scope), 'new-access');
    assert.equal(credential.refreshToken, 'new-refresh');
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('other refresh errors do not masquerade as expired credentials', async () => {
  const credential = { accessToken: 'old', refreshToken: 'fixture', clientId: 'id', expiresAt: 0, scope: 'chatgpt.tokens.use.direct' };
  for (const [status, body, expected] of [[400, { error: 'invalid_client' }, 'transport'], [401, {}, 'authentication_required'],
    [403, {}, 'permission'], [429, {}, 'rate_limited'], [503, {}, 'transport']]) {
    const tokens = new ChatGptTokens({ load: async () => credential, save: async () => {}, remove: async () => true },
      async () => Response.json(body, { status }));
    const gateway = new ChatGptPlanGateway(s => tokens.access(s), { load: async () => null, capture: async () => null });
    const result = await gateway.generate(request);
    assert.equal(result.error.code, expected, `HTTP ${status}`);
  }
});

test('ChatGPT timeouts are distinct from user cancellation', async () => {
  const replay = { load: async () => null, capture: async () => null };
  const timeout = new ChatGptPlanGateway(async () => { throw new DOMException('Timed out', 'TimeoutError'); }, replay);
  assert.equal((await timeout.generate(request)).error.code, 'timeout');
  const controller = new AbortController(); controller.abort();
  assert.equal((await timeout.generate(request, { signal: controller.signal })).error.code, 'cancelled');
});
