import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import path from 'node:path'; import os from 'node:os';
import { DynamicModelManager } from '../src/models/dynamic.ts';

// A retired model offered by an outdated UI fallback catalog was persisted to .env and every run failed with a 404.
test('only catalog models can be selected for anthropic/gemini; a valid choice is persisted to the app-root .env', async () => {
  const saved = { ...process.env }; const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-model-'));
  try {
    Object.assign(process.env, { VIPER_PRO_WORKSPACE_ROOT: root, VIPER_MODEL_PROVIDER: 'anthropic', VIPER_MODEL: 'claude-opus-5-5',
      ANTHROPIC_API_KEY: 'test-key', GEMINI_API_KEY: 'test-key' });
    await fs.writeFile(path.join(root, '.env'), 'VIPER_MODEL_PROVIDER=anthropic\nVIPER_MODEL=claude-opus-5-5\nVIPER_GEMINI_MODEL=gemini-3.8-flash\n');
    const manager = new DynamicModelManager({ now: () => Date.now() });

    const stale = manager.selectModel('anthropic', 'claude-3-5-sonnet');
    assert.equal(stale.ok, false); assert.equal(stale.code, 'INVALID_MODEL'); assert.match(stale.message, /claude-opus-5-5/);
    assert.equal(manager.getCatalog().current.model, 'claude-opus-5-5', 'a rejected choice changes nothing');

    const valid = manager.selectModel('gemini', 'gemini-3.8-flash');
    assert.equal(valid.ok, true);
    await new Promise(resolve => setTimeout(resolve, 100)); // persistence is fire-and-forget
    assert.match(await fs.readFile(path.join(root, '.env'), 'utf8'), /VIPER_MODEL_PROVIDER=gemini/);
    assert.equal(manager.selectModel('openai', 'my-compatible-model').ok !== undefined, true, 'openai stays open (compatible endpoints)');
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('a model choice is persisted even when the lean .env has no line for it yet', async () => {
  const { setEnvLine } = await import('../src/models/dynamic.ts');
  assert.equal(setEnvLine('A=1\nVIPER_MODEL=x\n', 'VIPER_MODEL', 'y'), 'A=1\nVIPER_MODEL=y\n', 'replaces in place');
  assert.equal(setEnvLine('A=1\n', 'VIPER_GEMINI_MODEL', 'g'), 'A=1\nVIPER_GEMINI_MODEL=g\n', 'appends a missing line');
  assert.equal(setEnvLine('A=1', 'K', 'v'), 'A=1\nK=v\n', 'adds a newline first when the file does not end with one');
  assert.equal(setEnvLine('A=1\r\n', 'K', 'v'), 'A=1\r\nK=v\r\n', 'keeps CRLF files CRLF');
  assert.equal(setEnvLine('K=old\r\nB=2\r\n', 'K', 'new'), 'K=new\r\nB=2\r\n', 'replacing a CRLF line keeps its \\r');
});

test('sonnet 5.5 is included in default anthropic catalog and custom models can be removed', async () => {
  const { userModelSelection } = await import('../src/models/user-selection.ts');
  const { getProviderCatalog } = await import('../src/models/catalog.ts');
  const catalog = getProviderCatalog('anthropic', 'claude-opus-5-5', 'medium');
  const anthropic = catalog.providers.find(p => p.id === 'anthropic');
  assert.ok(anthropic, 'anthropic provider exists');
  const sonnet = anthropic.models.find(m => m.id === 'claude-sonnet-5-5');
  assert.ok(sonnet, 'claude-sonnet-5-5 is present by default');
  assert.equal(sonnet.name, 'Claude Sonnet 5.5');
  assert.equal(sonnet.isCustom, undefined);

  const settings = new Map();
  const mockStore = {
    async setting(key) { return settings.get(key) || null; },
    async settingsWithPrefix(prefix) {
      return [...settings.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => v);
    },
    async saveSetting(key, value) { settings.set(key, value); },
    async deleteSetting(key) { return settings.delete(key); },
  };
  const mockManager = {
    getCatalog() { return getProviderCatalog('anthropic', 'claude-opus-5-5', 'medium'); },
    selectModel(prov, mod, eff) { return { ok: true, current: { provider: prov, model: mod || 'claude-opus-5-5', effort: eff || 'medium' } }; },
    async refreshCatalog() {},
  };

  const scope = { appId: 'app', actorId: 'user-1' };
  const selection = userModelSelection(mockStore, mockManager);

  const addRes = await selection.select(scope, {
    provider: 'anthropic',
    model: 'claude-sonet-5.5',
    addModels: ['claude-sonet-5.5'],
  });
  assert.equal(addRes.ok, true);
  assert.equal(addRes.current.model, 'claude-sonet-5.5');

  const catWithCustom = await selection.catalog(scope);
  const customAnthropic = catWithCustom.providers.find(p => p.id === 'anthropic');
  const typoModel = customAnthropic.models.find(m => m.id === 'claude-sonet-5.5');
  assert.ok(typoModel, 'custom typo model appears in catalog');
  assert.equal(typoModel.isCustom, true);
  assert.equal(typoModel.badge, 'Kustom');

  const removeRes = await selection.select(scope, {
    provider: 'anthropic',
    removeModels: ['claude-sonet-5.5'],
  });
  assert.equal(removeRes.ok, true);
  assert.equal(removeRes.current.model, 'claude-sonnet-5-5', 'active model resets to the default (Sonnet) when deleted');

  const catAfterRemove = await selection.catalog(scope);
  const anthropicAfter = catAfterRemove.providers.find(p => p.id === 'anthropic');
  const deletedModel = anthropicAfter.models.find(m => m.id === 'claude-sonet-5.5');
  assert.equal(deletedModel, undefined, 'deleted custom model is no longer in catalog');
});

test('rate-limit tracker parses reset delays, auto-expires, clears on success, and enriches catalog', async () => {
  const { ModelRateLimitTracker, parseResetDelayMs, sharedRateLimitTracker } = await import('../src/models/rate-limit-tracker.ts');
  const { userModelSelection } = await import('../src/models/user-selection.ts');
  const { getProviderCatalog } = await import('../src/models/catalog.ts');

  assert.deepEqual(parseResetDelayMs('RESOURCE_EXHAUSTED - Resets in 1h22m30s.'), { ms: (3600 + 22 * 60 + 30) * 1000, exact: true });
  assert.deepEqual(parseResetDelayMs('Antigravity failed (HTTP 429) (Retry-After: 45)'), { ms: 45_000, exact: true });
  assert.deepEqual(parseResetDelayMs('429 without timer', 15_000), { ms: 15_000, exact: false });

  let now = 1_000_000;
  const tracker = new ModelRateLimitTracker(() => now);
  tracker.record({ provider: 'antigravity', model: 'gemini-4-hydrogen-sonar', message: 'Individual quota reached. Resets in 10m.' });
  assert.equal(tracker.getProviderLimit('antigravity')?.exactReset, true);
  assert.equal(tracker.getProviderLimit('antigravity')?.retryAfterSec, 600);
  assert.equal(tracker.getModelLimit('antigravity', 'gemini-4-hydrogen-sonar')?.retryAfterSec, 600);
  assert.equal(tracker.getModelLimit('antigravity', 'gemini-3.8-flash-tiered'), undefined);

  now += 600_001;
  assert.equal(tracker.getProviderLimit('antigravity'), undefined, 'expired cooldown disappears');

  sharedRateLimitTracker.record({ provider: 'gemini', model: 'gemini-3.8-flash', message: 'Resets in 2m.' });
  try {
    const emptyStore = { async setting() { return null; }, async settingsWithPrefix() { return []; }, async saveSetting() {}, async deleteSetting() {} };
    const mgr = { getCatalog: () => getProviderCatalog('gemini', 'gemini-3.8-flash', 'medium') };
    const cat = await userModelSelection(emptyStore, mgr).catalog({ appId: 'app', actorId: 'user-1' });
    const gemini = cat.providers.find(p => p.id === 'gemini');
    assert.equal(gemini?.rateLimit?.limited, true);
    assert.equal(gemini?.rateLimit?.exactReset, true);
  } finally {
    sharedRateLimitTracker.clear('gemini', 'gemini-3.8-flash');
  }
});

test('rate-limit tracker persists cooldowns to disk and surfaces Antigravity server quotaInfo', async () => {
  const { ModelRateLimitTracker } = await import('../src/models/rate-limit-tracker.ts');
  const { userModelSelection } = await import('../src/models/user-selection.ts');
  const { getProviderCatalog } = await import('../src/models/catalog.ts');

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-rl-'));
  const stateFile = path.join(tmp, 'rate-limits.json');
  try {
    let clock = 10_000;
    const t1 = new ModelRateLimitTracker(() => clock, stateFile);
    t1.record({ provider: 'gemini', model: 'gemini-3.8-flash', message: 'Resets in 5m.' });
    const t2 = new ModelRateLimitTracker(() => clock, stateFile);
    assert.equal(t2.getModelLimit('gemini', 'gemini-3.8-flash')?.retryAfterSec, 300);

    const resetAt = Date.now() + 30 * 60_000;
    const emptyStore = { async setting() { return null; }, async settingsWithPrefix() { return []; }, async saveSetting() {}, async deleteSetting() {} };
    const mgr = { getCatalog: () => getProviderCatalog('antigravity', 'gemini-4-hydrogen-sonar', 'medium') };
    const agySvc = {
      tokens: { load: async () => 'tok' },
      client: {
        models: async () => ['gemini-4-hydrogen-sonar'],
        modelsWithQuota: async () => ({
          ids: ['gemini-4-hydrogen-sonar'],
          quotas: new Map([['gemini-4-hydrogen-sonar', { remainingFraction: 0.005, resetAt }]]),
        }),
      },
    };
    const cat = await userModelSelection(emptyStore, mgr, agySvc, undefined, { tracker: t2 }).catalog({ appId: 'app', actorId: 'u1' });
    const agy = cat.providers.find(p => p.id === 'antigravity');
    assert.equal(agy?.quota?.remainingPercent, 1);
    assert.equal(agy?.rateLimit?.exactReset, true);
    assert.equal(agy?.models[0]?.rateLimit?.exactReset, true);
    assert.equal(agy?.models[0]?.contextWindow, 1_000_000);
    assert.equal(cat.current.contextWindow, 1_000_000);
    assert.ok((cat.current.targetWindow ?? 0) >= 32_768);

    t2.record({ provider: 'antigravity', model: 'gemini-4-hydrogen-sonar', message: 'resets in 1h' });
    assert.ok(t2.getModelLimit('antigravity', 'gemini-4-hydrogen-sonar')?.limited);
    t2.clear('antigravity');
    assert.equal(t2.getModelLimit('antigravity', 'gemini-4-hydrogen-sonar'), undefined);
    assert.equal(t2.getProviderLimit('antigravity'), undefined);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('scoped provider cache avoids duplicate external catalog calls on reload and invalidates on select()', async () => {
  const { userModelSelection } = await import('../src/models/user-selection.ts');
  const { getProviderCatalog } = await import('../src/models/catalog.ts');
  const settings = new Map();
  const mockStore = {
    async setting(k) { return settings.get(k) || null; },
    async settingsWithPrefix() { return []; },
    async saveSetting(k, v) { settings.set(k, v); },
    async deleteSetting(k) { return settings.delete(k); },
  };
  const mockManager = {
    getCatalog() { return getProviderCatalog('anthropic', 'claude-opus-5-5', 'medium'); },
    isConfigured() { return true; },
    selectModel(prov, mod, eff) { return { ok: true, current: { provider: prov, model: mod || 'claude-opus-5-5', effort: eff || 'medium' } }; },
    async refreshCatalog() {},
  };
  let quotaCalls = 0;
  const agySvc = {
    tokens: { async load() { return { refreshToken: 'r' }; } },
    client: {
      async models() { return []; },
      async modelsWithQuota() {
        quotaCalls += 1;
        return {
          ids: ['gemini-4-hydrogen-sonar'],
          quotas: new Map(),
        };
      },
    },
  };
  const scope = { appId: 'app', actorId: 'u-cache' };
  const selection = userModelSelection(mockStore, mockManager, agySvc, undefined, { cacheTtlMs: 60_000 });

  await selection.catalog(scope);
  await selection.catalog(scope);
  assert.equal(quotaCalls, 1, 'second catalog reload hits SWR provider cache');

  await selection.catalog(scope, true);
  assert.equal(quotaCalls, 2, 'explicit forceRefresh bypasses cache');

  await selection.select(scope, { provider: 'anthropic', model: 'claude-sonnet-5-5' });
  await selection.catalog(scope);
  assert.equal(quotaCalls, 3, 'select() invalidates cache for the scope');
});
