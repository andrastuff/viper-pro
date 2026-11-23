import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import path from 'node:path'; import os from 'node:os';
import { DynamicModelManager } from '../src/models/dynamic.ts';

// A retired model offered by an outdated UI fallback catalog was persisted to .env and every run failed with a 404.
test('only catalog models can be selected for anthropic/gemini; a valid choice is persisted to the app-root .env', async () => {
  const saved = { ...process.env }; const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-model-'));
  try {
    Object.assign(process.env, { VIPER_PRO_WORKSPACE_ROOT: root, VIPER_MODEL_PROVIDER: 'anthropic', VIPER_MODEL: 'claude-opus-5-5',
      ANTHROPIC_API_KEY: 'test-key', GEMINI_API_KEY: 'test-key' });
    await fs.writeFile(path.join(root, '.env'), 'VIPER_MODEL_PROVIDER=anthropic\nVIPER_MODEL=claude-opus-5-5\nVIPER_GEMINI_MODEL=gemini-3.5-flash-lite\n');
    const manager = new DynamicModelManager({ now: () => Date.now() });

    const stale = manager.selectModel('anthropic', 'claude-3-5-sonnet');
    assert.equal(stale.ok, false); assert.equal(stale.code, 'INVALID_MODEL'); assert.match(stale.message, /claude-opus-5-5/);
    assert.equal(manager.getCatalog().current.model, 'claude-opus-5-5', 'a rejected choice changes nothing');

    const valid = manager.selectModel('gemini', 'gemini-3.5-flash-lite');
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
