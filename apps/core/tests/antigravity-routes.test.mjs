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
