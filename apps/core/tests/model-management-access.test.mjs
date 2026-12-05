import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { canManageGlobalModels } from '../src/models/management-access.ts';
import { registerModelManagementRoutes } from '../src/models/routes.ts';

test('global model management requires an onboarded owner or exact verified operator', async () => {
  const accounts = { byActorId: async id => id === 'owner' ? { role: 'owner', onboarded: true } : { role: 'user', onboarded: true } };
  const operators = [{ actorId: 'operator', tenantId: 'team' }];
  const identity = (actorId, tenantId) => ({ actorId, appId: 'viper-pro', ...(tenantId ? { tenantId } : {}) });
  assert.equal(await canManageGlobalModels(identity('owner'), accounts, false, operators), true);
  assert.equal(await canManageGlobalModels(identity('user'), accounts, true, operators), false);
  assert.equal(await canManageGlobalModels(identity('owner', 'other'), accounts, true, operators), false);
  assert.equal(await canManageGlobalModels(identity('operator', 'team'), accounts, false, operators), false);
  assert.equal(await canManageGlobalModels(identity('operator', 'team'), accounts, true, operators), true);
  assert.equal(await canManageGlobalModels(identity('operator', 'other'), accounts, true, operators), false);
});

test('ordinary users cannot change or sync the shared model configuration', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'viper-model-test-'));
  const original = process.env.VIPER_PRO_WORKSPACE_ROOT;
  process.env.VIPER_PRO_WORKSPACE_ROOT = root;
  const app = Fastify(); let actor = { actorId: 'user', appId: 'viper-pro' };
  const manager = { refreshCatalog: async () => {} }, prefs = { catalog: async () => ({}) };
  registerModelManagementRoutes(app, manager, prefs, async () => actor, identity => identity.actorId === 'owner');
  const config = JSON.stringify({ providers: { openai: [{ id: 'test', name: 'Test' }] } });
  const target = path.join(root, '.viper', 'config', 'models.json');
  try {
    assert.equal((await app.inject({ method: 'PUT', url: '/api/v1/models/config', payload: { config } })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/models/sync', payload: {} })).statusCode, 403);
    assert.equal(fs.existsSync(target), false);
    actor = { actorId: 'owner', appId: 'viper-pro' };
    assert.equal((await app.inject({ method: 'PUT', url: '/api/v1/models/config', payload: { config } })).statusCode, 200);
    assert.equal(JSON.parse(fs.readFileSync(target, 'utf8')).providers.openai[0].id, 'test');
  } finally {
    await app.close();
    if (original === undefined) delete process.env.VIPER_PRO_WORKSPACE_ROOT; else process.env.VIPER_PRO_WORKSPACE_ROOT = original;
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('viper-model-test-')) fs.rmSync(root, { recursive: true, force: true });
  }
});
