import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveModelContextBudget } from '../src/models/context-window.ts';

test('the default uses the 102k target for new runs', () => {
  const budget = resolveModelContextBudget('', '', {});
  assert.equal(budget.compactAtTokens, 102_000);
  assert.equal(budget.toolRecallBytes, undefined);
});

test('the opt-in pins 85k and bounded JSON recall only to the tested model binding', () => {
  const env = { VIPER_TOOL_RECALL_CANARY: 'true' };
  const production = resolveModelContextBudget('qwen', 'deepseek-v4.1-flash', {});
  const canary = resolveModelContextBudget('qwen', 'deepseek-v4.1-flash', env);
  assert.deepEqual(canary, { ...production, toolRecallCompactAtTokens: 85_000, toolRecallBytes: 2048 });
  for (const [provider, model] of [['qwen', 'qwen-plus'], ['openai', 'deepseek-v4.1-flash'], ['', '']]) {
    assert.deepEqual(resolveModelContextBudget(provider, model, env), resolveModelContextBudget(provider, model, {}));
  }
});
