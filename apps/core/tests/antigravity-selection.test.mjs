import test from 'node:test';
import assert from 'node:assert/strict';
import { userModelSelection } from '../src/models/user-selection.ts';
import { curateAntigravityModels } from '../src/models/antigravity/catalog.ts';
import { getProviderCatalog } from '../src/models/catalog.ts';

test('curateAntigravityModels filters out legacy/internal/broken models and keeps friendly IDE labels', () => {
  const raw = [
    'claude-opus-4-6-thinking',
    'claude-sonnet-4-6',
    'gemini-2.5-flash',
    'gemini-3-flash',
    'gemini-3.8-flash-tiered',
    'gemini-4-hydrogen-sonar',
    'gpt-oss-120b-medium',
    'tab_flash_lite_preview',
  ];
  const curated = curateAntigravityModels(raw);
  assert.deepEqual(curated.map(m => m.id), ['gemini-4-hydrogen-sonar', 'gemini-3.8-flash-tiered']);
  assert.deepEqual(curated.map(m => m.name), ['Gemini 4 Hydrogen', 'Gemini 3.8 Flash']);
  assert.deepEqual(curated.map(m => m.badge), ['New', 'Leaving Soon']);
});

test('Antigravity model catalog and selection are isolated per user', async () => {
  const values = new Map();
  const store = { setting: async k => values.get(k) ?? null, saveSetting: async (k, v) => values.set(k, v),
    deleteSetting: async k => values.delete(k), settingsWithPrefix: async p => [...values].filter(([k]) => k.startsWith(p)).map(([,v]) => v) };
  const manager = { getCatalog: () => getProviderCatalog('anthropic', 'claude-opus-5-5', 'medium'),
    selectModel: (provider, model, effort) => ({ ok: true, current: { provider, model, effort } }), isConfigured: () => true };
  const service = { tokens: { load: async scope => scope.actorId === 'alice' ? 'private-token' : null },
    client: { models: async scope => { assert.equal(scope.actorId, 'alice'); return ['gemini-test']; } } };
  const choices = userModelSelection(store, manager, service);
  const alice = { actorId: 'alice', appId: 'app' }, bob = { actorId: 'bob', appId: 'app' };
  assert.equal((await choices.catalog(alice)).providers.find(p => p.id === 'antigravity').enabled, true);
  assert.equal((await choices.catalog(bob)).providers.find(p => p.id === 'antigravity').enabled, false);
  assert.equal((await choices.select(bob, { provider: 'antigravity', model: 'gemini-test' })).ok, false);
  assert.equal((await choices.select(alice, { provider: 'antigravity', model: 'unknown' })).ok, false);
  assert.equal((await choices.select(alice, { provider: 'antigravity', model: 'gemini-test' })).ok, true);
  assert.equal((await choices.current(alice)).provider, 'antigravity');
  assert.equal((await choices.current(bob)).provider, 'anthropic');
  assert.equal(await choices.isConfigured(bob, 'antigravity', 'gemini-test'), false);
});
