import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanRequest, createReplayPlanRequest } from '../src/models/chatgpt/request.ts';
import { interpretPlanResponse } from '../src/models/chatgpt/response.ts';
import { readCompletedResponse } from '../src/models/chatgpt/stream.ts';
import { ChatGptPlanGateway } from '../src/models/chatgpt/gateway.ts';
import { beginAuthorization, validateCallback, exchangeAuthorization } from '../src/models/chatgpt/oauth.ts';
import { ChatGptCredentialStore } from '../src/models/chatgpt/token-store.ts';
import { SecretBox } from '../src/auth/crypto.ts';
import { ChatGptTokens } from '../src/models/chatgpt/tokens.ts';
import { startChatGptLogin } from '../src/models/chatgpt/listener.ts';
import { ChatGptReplayStore } from '../src/models/chatgpt/replay.ts';
import Fastify from 'fastify';
import { registerChatGptRoutes } from '../src/models/chatgpt/routes.ts';
import { userModelSelection } from '../src/models/user-selection.ts';
import { getProviderCatalog } from '../src/models/catalog.ts';
import { SignJWT, generateKeyPair, exportJWK, createLocalJWKSet } from 'jose';

test('ChatGPT plan requests include Viper history, tool namespace and only supported fields', () => {
  const body = createPlanRequest({ model: 'model', maxOutputTokens: 500, messages: [
    { role: 'system', content: [{ type: 'text', text: 'Follow instructions.' }] },
    { role: 'user', content: [{ type: 'text', text: 'Check.' }] },
    { role: 'assistant', content: [], toolCalls: [{ id: 'call-1', name: 'lookup', arguments: { id: 1 } }] },
    { role: 'tool', toolCallId: 'call-1', outcome: 'success', content: [{ type: 'text', text: 'found' }] },
  ], tools: [{ name: 'lookup', inputSchema: { type: 'object' } }] });
  assert.equal(body.store, false); assert.equal(body.stream, true);
  assert.equal(body.instructions, 'Follow instructions.');
  assert.equal(body.tools[0].type, 'namespace'); assert.equal(body.tools[0].name, 'viper');
  assert.equal(body.input[1].call_id, 'call-1'); assert.equal(body.input[2].type, 'function_call_output');
  assert.equal('max_output_tokens' in body, false); assert.equal('previous_response_id' in body, false);
});

test('OAuth exchange verifies issuer, audience, signature, nonce and the plan scope', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
  const jwk = await exportJWK(publicKey); jwk.kid = 'test-key'; jwk.alg = 'RS256';
  const keys = createLocalJWKSet({ keys: [jwk] });
  const { pending } = beginAuthorization('urn:uuid:00000000-0000-4000-8000-000000000000', 1455);
  const query = new URLSearchParams({ code: 'code', state: pending.state, client_id: 'issued-client' });
  const sign = nonce => new SignJWT({ nonce, email: 'user@example.test' }).setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setIssuer('https://auth.openai.com').setAudience('issued-client').setSubject('user-1').setExpirationTime('5m').sign(privateKey);
  const response = async (nonce, scope = 'openid chatgpt.tokens.use.direct') => Response.json({ access_token: 'access', refresh_token: 'refresh',
    id_token: await sign(nonce), token_type: 'Bearer', expires_in: 3600, scope });
  const result = await exchangeAuthorization(pending, query, async () => response(pending.nonce), keys);
  assert.equal(result.subject, 'user-1'); assert.equal(result.email, 'user@example.test');
  await assert.rejects(exchangeAuthorization(pending, query, async () => response('wrong'), keys));
  await assert.rejects(exchangeAuthorization(pending, query, async () => response(pending.nonce, 'openid'), keys));
  const wrongAudience = await new SignJWT({ nonce: pending.nonce }).setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setIssuer('https://auth.openai.com').setAudience('another-client').setSubject('user-1').setExpirationTime('5m').sign(privateKey);
  await assert.rejects(exchangeAuthorization(pending, query, async () => Response.json({ access_token: 'access', refresh_token: 'refresh',
    id_token: wrongAudience, token_type: 'Bearer', expires_in: 3600, scope: 'openid chatgpt.tokens.use.direct' }), keys));
});

test('ChatGPT login requires a local browser session and is scoped per Viper account', async () => {
  const app = Fastify(), seen = [];
  const accounts = { identify: async token => token === 'vps_alice' ? { onboarded: true, actorId: 'alice' }
    : token === 'vps_bob' ? { onboarded: true, actorId: 'bob' } : token === 'vpt_alice' ? { onboarded: true, actorId: 'alice' } : null };
  const service = { status: async scope => ({ connected: scope.actorId === 'alice' }),
    start: async scope => { seen.push(scope.actorId); return 'https://auth.openai.com/api/accounts/authorize'; },
    disconnect: async () => true };
  registerChatGptRoutes(app, { accounts, service, appId: 'app' });
  try {
    const url = '/api/pro/integrations/chatgpt/connect';
    assert.equal((await app.inject({ method: 'POST', url, headers: { authorization: 'Bearer vpt_alice' } })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url, headers: { authorization: 'Bearer vps_alice', 'x-viper-remote': '1' } })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url, headers: { authorization: 'Bearer vps_bob' } })).statusCode, 200);
    assert.deepEqual(seen, ['bob']);
    assert.equal((await app.inject({ method: 'GET', url: '/api/pro/integrations/chatgpt', headers: { authorization: 'Bearer vps_bob' } })).json().connected, false);
  } finally { await app.close(); }
});

test('model catalog and selections keep ChatGPT accounts isolated', async () => {
  const values = new Map();
  const store = { setting: async k => values.get(k) ?? null, saveSetting: async (k, v) => values.set(k, v),
    deleteSetting: async k => values.delete(k), settingsWithPrefix: async p => [...values].filter(([k]) => k.startsWith(p)).map(([, v]) => v) };
  const manager = { getCatalog: () => getProviderCatalog('anthropic', 'claude-sonnet-5-5', 'medium'),
    selectModel: (provider, model, effort) => ({ ok: true, current: { provider, model, effort } }), isConfigured: () => true };
  const service = { models: async scope => scope.actorId === 'alice' ? [{ id: 'gpt-test', name: 'GPT Test' }] : [],
    status: async scope => ({ connected: scope.actorId === 'alice' }) };
  const selection = userModelSelection(store, manager, undefined, service);
  const alice = { actorId: 'alice', appId: 'app' }, bob = { actorId: 'bob', appId: 'app' };
  assert.equal((await selection.catalog(alice)).providers.find(p => p.id === 'chatgpt').enabled, true);
  assert.equal((await selection.catalog(bob)).providers.find(p => p.id === 'chatgpt').enabled, false);
  assert.equal((await selection.select(bob, { provider: 'chatgpt', model: 'gpt-test' })).ok, false);
  assert.equal((await selection.select(alice, { provider: 'chatgpt', model: 'gpt-test' })).ok, true);
  assert.equal((await selection.current(bob)).provider, 'anthropic');
});

test('local OAuth callback refuses wrong state and handles user denial without exposing credentials', async () => {
  const login = await startChatGptLogin('urn:uuid:00000000-0000-4000-8000-000000000000', async () => assert.fail('must not connect'));
  try {
    const authorize = new URL(login.url), callback = new URL(authorize.searchParams.get('redirect_uri'));
    callback.search = new URLSearchParams({ state: 'incorrect', code: 'code', client_id: 'client' }).toString();
    assert.equal((await fetch(callback)).status, 400); assert.equal(login.status(), 'waiting');
    callback.search = new URLSearchParams({ state: authorize.searchParams.get('state'), error: 'access_denied' }).toString();
    assert.equal((await fetch(callback)).status, 400); assert.equal(login.status(), 'failed');
  } finally { login.close(); }
});

test('concurrent requests for the same user serialize refresh token rotation', async () => {
  let credential = { clientId: 'client', subject: 'subject', hostId: 'host', accessToken: 'expired', refreshToken: 'old',
    idToken: 'identity', expiresAt: 0, scope: 'openid chatgpt.tokens.use.direct' };
  let calls = 0;
  const tokens = new ChatGptTokens({ load: async () => credential, save: async (_scope, value) => { credential = value; }, remove: async () => true },
    async () => { calls++; await new Promise(resolve => setTimeout(resolve, 10));
      return Response.json({ access_token: 'new', refresh_token: 'rotated', expires_in: 3600, scope: credential.scope }); });
  const scope = { actorId: 'alice', appId: 'app' };
  assert.deepEqual(await Promise.all([tokens.access(scope), tokens.access(scope)]), ['new', 'new']);
  assert.equal(calls, 1); assert.equal(credential.refreshToken, 'rotated');
});

test('ChatGPT credentials are encrypted, scoped and reject ciphertext swapping', async () => {
  const values = new Map();
  const settings = { setting: async key => values.get(key) ?? null, saveSetting: async (key, value) => values.set(key, value),
    deleteSetting: async key => values.delete(key) };
  const store = new ChatGptCredentialStore(settings, new SecretBox('a-test-secret-that-is-long-enough'));
  const alice = { actorId: 'alice', appId: 'app' }, bob = { actorId: 'bob', appId: 'app' };
  const credential = { clientId: 'client', subject: 'subject', hostId: 'host', accessToken: 'access', refreshToken: 'refresh',
    idToken: 'identity', expiresAt: 100, scope: 'openid chatgpt.tokens.use.direct' };
  await store.save(alice, credential); await store.save(bob, { ...credential, subject: 'other' });
  assert.equal((await store.load(alice)).subject, 'subject'); assert.equal((await store.load(bob)).subject, 'other');
  const entries = [...values].filter(([key]) => !key.startsWith('cgpt.r.'));
  assert.equal(entries[0][1].includes('refresh'), false);
  values.set(entries[1][0], entries[0][1]); await assert.rejects(store.load(bob));
});

test('OAuth binds PKCE, state, issued client and the exact loopback URI', () => {
  const { url, pending } = beginAuthorization('urn:uuid:00000000-0000-4000-8000-000000000000', 1455);
  const auth = new URL(url);
  assert.equal(auth.searchParams.get('client_id'), 'dynamic_agent_client');
  assert.equal(auth.searchParams.get('redirect_uri'), 'http://127.0.0.1:1455/auth/callback');
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.throws(() => validateCallback(pending, new URLSearchParams({ code: 'code', state: 'wrong', client_id: 'client' })));
  assert.throws(() => validateCallback(pending, new URLSearchParams({ code: 'code', state: pending.state })));
  assert.deepEqual(validateCallback(pending, new URLSearchParams({ code: 'code', state: pending.state, client_id: 'client' })),
    { code: 'code', clientId: 'client' });
});

test('gateway uses only the current scope token and returns only a completed response', async () => {
  const scopes = [];
  const replay = { load: async () => null, capture: async (_scope, _conversation, value) => value };
  const gateway = new ChatGptPlanGateway(async scope => { scopes.push(scope.actorId); return 'secret'; }, replay, async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(options.headers.authorization, 'Bearer secret');
    const body = JSON.parse(options.body); assert.equal(body.store, false); assert.equal(body.stream, true);
    return new Response('data: {"type":"response.completed","response":{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"ok"}]}]}}\n\n');
  });
  const result = await gateway.generate({ scope: { actorId: 'user-1', appId: 'app' }, model: 'model', messages: [], tools: [] });
  assert.equal(result.ok, true); assert.equal(result.decision.kind, 'final'); assert.deepEqual(scopes, ['user-1']);
});

test('reasoning and provider call identities survive a tool round trip in the correct scope', async () => {
  const values = new Map();
  const store = new ChatGptReplayStore({ setting: async key => values.get(key) ?? null,
    saveSetting: async (key, value) => values.set(key, value) }, new SecretBox('a-test-secret-that-is-long-enough'));
  const scope = { actorId: 'alice', appId: 'app' }, conversationId = 'conversation-1';
  const original = { status: 'completed', output: [{ type: 'reasoning', id: 'r1', encrypted_content: 'opaque' },
    { type: 'function_call', namespace: 'viper', name: 'lookup', call_id: 'provider-call', arguments: '{}' }] };
  const captured = await store.capture(scope, conversationId, original);
  const decision = interpretPlanResponse(captured, true).decision;
  assert.equal(decision.kind, 'tool_calls');
  const local = decision.calls[0].id;
  const request = { scope, conversationId, model: 'model', tools: [], messages: [
    { role: 'assistant', content: [], toolCalls: decision.calls },
    { role: 'tool', toolCallId: local, outcome: 'success', content: [{ type: 'text', text: 'ok' }] },
  ] };
  const body = await createReplayPlanRequest(request, store);
  assert.deepEqual(body.input.slice(0, 2), original.output);
  assert.equal(body.input[2].call_id, 'provider-call');
  await assert.rejects(createReplayPlanRequest({ ...request, scope: { ...scope, actorId: 'bob' } }, store));
});

test('stream accepts only completed responses and rejects interrupted or failed streams', async () => {
  const response = new Response('data: {"type":"response.output_text.delta","delta":"part"}\n\ndata: {"type":"response.completed","response":{"status":"completed","output":[]}}\n\n');
  assert.equal((await readCompletedResponse(response)).status, 'completed');
  await assert.rejects(readCompletedResponse(new Response('data: {"type":"response.output_text.delta"}\n\n')));
  await assert.rejects(readCompletedResponse(new Response('data: {"type":"response.failed"}\n\n')));
});

test('only completed valid calls can reach Viper execution', () => {
  const valid = interpretPlanResponse({ status: 'completed', output: [
    { type: 'function_call', namespace: 'viper', name: 'lookup', call_id: 'call-1', arguments: '{"id":1}' },
  ], usage: { input_tokens: 20, output_tokens: 4, total_tokens: 24 } });
  assert.equal(valid.decision.kind, 'tool_calls'); assert.equal(valid.decision.calls[0].name, 'lookup');
  assert.equal(valid.usage.totalTokens, 24);
  assert.throws(() => interpretPlanResponse({ status: 'incomplete', output: [] }));
  assert.throws(() => interpretPlanResponse({ status: 'completed', output: [
    { type: 'function_call', namespace: 'other', name: 'lookup', call_id: 'call-1', arguments: '{}' },
  ] }));
  assert.throws(() => interpretPlanResponse({ status: 'completed', output: [
    { type: 'function_call', namespace: 'viper', name: 'lookup', call_id: 'call-1', arguments: '{' },
  ] }));
  assert.throws(() => interpretPlanResponse({ status: 'completed', output: [
    { type: 'reasoning', id: 'reasoning-1', encrypted_content: 'opaque' },
    { type: 'function_call', namespace: 'viper', name: 'lookup', call_id: 'call-1', arguments: '{}' },
  ] }), /Reasoning replay/);
});
