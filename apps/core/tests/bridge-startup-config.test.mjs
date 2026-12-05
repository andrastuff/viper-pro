import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAppConfig } from '../src/config/env.ts';
import { createProModelBinding } from '../src/models/binding.ts';
import { DynamicModelManager } from '../src/models/dynamic.ts';
import { startPro } from '../src/runtime/start.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('bridge providers in environment parse and bind through their own scoped gateway', () => {
  const previous = process.env.VIPER_MODEL_PROVIDER;
  const gateway = { capabilities: {}, generate: async () => ({ ok: false }) };
  try {
    for (const provider of ['antigravity', 'chatgpt']) {
      const config = parseAppConfig({ VIPER_MODEL_PROVIDER: provider, VIPER_CURSOR_SECRET: 'ab'.repeat(32) });
      assert.equal(config.model.provider, provider);
      process.env.VIPER_MODEL_PROVIDER = provider;
      const manager = new DynamicModelManager({ now: () => Date.now() }, undefined, gateway, gateway);
      assert.equal(manager.getBinding().provider, provider);
      assert.throws(() => createProModelBinding(config.model, { now: () => Date.now() }), /scoped gateway/);
    }
    assert.throws(() => parseAppConfig({ VIPER_MODEL_PROVIDER: 'antigravity', VIPER_ANTIGRAVITY_MODEL: 'bad model', VIPER_CURSOR_SECRET: 'ab'.repeat(32) }), /Invalid bridge model/);
  } finally { if (previous === undefined) delete process.env.VIPER_MODEL_PROVIDER; else process.env.VIPER_MODEL_PROVIDER = previous; }
});

test('fresh SQLite hosts start with bridge provider defaults without an API key', { timeout: 60000 }, async () => {
  const previous = process.env.VIPER_MODEL_PROVIDER;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'viper-bridge-start-'));
  try {
    for (const provider of ['antigravity', 'chatgpt']) {
      process.env.VIPER_MODEL_PROVIDER = provider;
      const config = parseAppConfig({ VIPER_MODEL_PROVIDER: provider, VIPER_CURSOR_SECRET: 'ab'.repeat(32),
        VIPER_DB_DRIVER: 'sqlite', VIPER_DB_DIR: path.join(root, provider), VIPER_PRO_WORKSPACE_ROOT: root,
        VIPER_PRO_LISTEN_HOST: '127.0.0.1', VIPER_PRO_MCP_PORT: '0', VIPER_PRO_SINGLETON_WAIT_MS: '0' });
      const host = await startPro({ ...config, listen: { host: '127.0.0.1', port: 0 } });
      try { assert.equal((await fetch(`${host.address}/health/ready`)).status, 200); }
      finally { await host.close(); }
    }
  } finally {
    if (previous === undefined) delete process.env.VIPER_MODEL_PROVIDER; else process.env.VIPER_MODEL_PROVIDER = previous;
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('viper-bridge-start-')) fs.rmSync(root, { recursive: true, force: true });
  }
});
