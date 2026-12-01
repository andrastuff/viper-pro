import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { registerAntigravityRoutes } from "../src/models/antigravity/routes.ts";

test("local owner import verifies before saving and never exposes the token", async () => {
  const app = Fastify(), saved = new Map(); let verified = 0, read = 0;
  const owner = { role: 'owner', onboarded: true, actorId: 'owner' };
  const user = { role: 'user', onboarded: true, actorId: 'user' };
  const tokens = { load: async scope => saved.get(scope.actorId) ?? null,
    save: async (scope, token) => { saved.set(scope.actorId, token); }, remove: async scope => saved.delete(scope.actorId) };
  registerAntigravityRoutes(app, { accounts: { identify: async token => token === 'vps_owner' ? owner : token === 'vps_user' ? user : undefined },
    tokens, appId: 'app', readLocal: () => { read++; return '1//secret-fixture'; },
    verify: async () => { verified++; return ['gemini-test']; } });
  const url = '/api/pro/integrations/antigravity/connect-local';
  try {
    assert.equal((await app.inject({ method: 'POST', url, headers: { authorization: 'Bearer vps_user' } })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url, headers: { authorization: 'Bearer vps_owner', 'x-viper-remote': '1' } })).statusCode, 403);
    assert.equal(read, 0);
    const ok = await app.inject({ method: 'POST', url, headers: { authorization: 'Bearer vps_owner' } });
    assert.equal(ok.statusCode, 200); assert.equal(verified, 1);
    assert.equal(ok.body.includes('secret-fixture'), false);
    assert.equal(saved.get('owner'), '1//secret-fixture');
  } finally { await app.close(); }
});

test("failed verification does not save or replace a credential", async () => {
  const app = Fastify(); let saves = 0;
  registerAntigravityRoutes(app, { accounts: { identify: async () => ({ role: 'owner', onboarded: true, actorId: 'owner' }) },
    tokens: { load: async () => null, save: async () => { saves++; }, remove: async () => false }, appId: 'app',
    readLocal: () => '1//fixture', verify: async () => { throw new Error('private response'); } });
  try {
    const response = await app.inject({ method: 'POST', url: '/api/pro/integrations/antigravity/connect-local', headers: { authorization: 'Bearer vps_owner' } });
    assert.equal(response.statusCode, 400); assert.equal(saves, 0); assert.equal(response.body.includes('private response'), false);
  } finally { await app.close(); }
});

test("browser Google OAuth switch verifies, stores email + token, and returns status", async () => {
  const app = Fastify(), saved = new Map(); let closed = 0;
  const tokens = {
    load: async scope => saved.get(scope.actorId)?.token ?? null,
    status: async scope => saved.has(scope.actorId) ? { connected: true, email: saved.get(scope.actorId).email } : { connected: false },
    save: async (scope, token, email) => { saved.set(scope.actorId, { token, email }); },
    remove: async scope => saved.delete(scope.actorId),
  };
  let triggerConnect;
  registerAntigravityRoutes(app, {
    accounts: { identify: async () => ({ role: 'owner', onboarded: true, actorId: 'owner' }) },
    tokens, appId: 'app',
    resolveClient: async () => ({ clientId: 'cid.apps.googleusercontent.com', clientSecret: 'GOCSPX-secret' }),
    verify: async () => ['gemini-4-hydrogen-sonar'],
    startLogin: async ({ onConnected }) => {
      triggerConnect = onConnected;
      return { url: 'https://accounts.google.com/o/oauth2/v2/auth?state=abc', status: () => 'waiting', close: () => { closed++; } };
    },
  });
  try {
    const res = await app.inject({ method: 'POST', url: '/api/pro/integrations/antigravity/connect', headers: { authorization: 'Bearer vps_owner' } });
    assert.equal(res.statusCode, 200);
    assert.match(res.json().url, /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth/);
    await triggerConnect({ refreshToken: '1//new-account-token-123456789012', email: 'ardiandra45@gmail.com' });
    const status = await app.inject({ method: 'GET', url: '/api/pro/integrations/antigravity', headers: { authorization: 'Bearer vps_owner' } });
    assert.deepEqual(status.json(), { credentialSaved: true, email: 'ardiandra45@gmail.com', attempt: 'waiting' });
    await app.inject({ method: 'POST', url: '/api/pro/integrations/antigravity/disconnect', headers: { authorization: 'Bearer vps_owner' } });
    assert.equal(closed, 1);
  } finally { await app.close(); }
});

test('disconnect invalidates a browser login while verification is in flight', async () => {
  const app = Fastify(); let callback, release, saved = false;
  const gate = new Promise(resolve => { release = resolve; });
  registerAntigravityRoutes(app, {
    accounts: { identify: async () => ({ role: 'owner', onboarded: true, actorId: 'owner' }) }, appId: 'app',
    tokens: { load: async () => null, save: async () => { saved = true; }, remove: async () => { saved = false; } },
    verify: async () => { await gate; return ['model']; }, resolveClient: async () => ({ clientId: 'id', clientSecret: 'fixture' }),
    startLogin: async deps => { callback = deps.onConnected; return { url: 'https://example.test', status: () => 'waiting', close: () => {} }; },
  });
  const headers = { authorization: 'Bearer vps_owner' };
  try {
    assert.equal((await app.inject({ method: 'POST', url: '/api/pro/integrations/antigravity/connect', headers })).statusCode, 200);
    const pending = callback({ refreshToken: 'fixture' });
    assert.equal((await app.inject({ method: 'POST', url: '/api/pro/integrations/antigravity/disconnect', headers })).statusCode, 200);
    release(); await assert.rejects(pending, /superseded/);
    assert.equal(saved, false);
  } finally { release(); await app.close(); }
});

test('disconnect waits for an already started credential save and removes it afterward', async () => {
  const app = Fastify(); let callback, release, started, saved = false;
  const gate = new Promise(resolve => { release = resolve; });
  const saveStarted = new Promise(resolve => { started = resolve; });
  registerAntigravityRoutes(app, {
    accounts: { identify: async () => ({ role: 'owner', onboarded: true, actorId: 'owner' }) }, appId: 'app',
    tokens: { load: async () => null, save: async () => { started(); await gate; saved = true; }, remove: async () => { saved = false; } },
    verify: async () => ['model'], resolveClient: async () => ({ clientId: 'id', clientSecret: 'fixture' }),
    startLogin: async deps => { callback = deps.onConnected; return { url: 'https://example.test', status: () => 'waiting', close: () => {} }; },
  });
  const headers = { authorization: 'Bearer vps_owner' };
  try {
    await app.inject({ method: 'POST', url: '/api/pro/integrations/antigravity/connect', headers });
    const pending = callback({ refreshToken: 'fixture' }); await saveStarted;
    const disconnect = app.inject({ method: 'POST', url: '/api/pro/integrations/antigravity/disconnect', headers });
    release(); await pending; assert.equal((await disconnect).statusCode, 200);
    assert.equal(saved, false);
  } finally { release(); await app.close(); }
});
