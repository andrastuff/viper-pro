import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveModelContextBudget } from '../src/models/context-window.ts';

test('the default uses the 102k target for new runs', () => {
  const budget = resolveModelContextBudget('', '', {});
  assert.equal(budget.compactAtTokens, 102_000);
  assert.equal(budget.toolRecallBytes, undefined);
});

test('the eval override forces a lower target and ignores invalid values', () => {
  const production = resolveModelContextBudget('', '', {});
  assert.equal(resolveModelContextBudget('', '', { VIPER_EVAL_COMPACT_AT_TOKENS: '20000' }).compactAtTokens, 20_000);
  assert.deepEqual(resolveModelContextBudget('', '', { VIPER_EVAL_COMPACT_AT_TOKENS: '20000' }),
    { ...production, compactAtTokens: 20_000 });
  for (const value of ['', 'abc', '100', '8191', '1000001', '20000.5']) {
    assert.deepEqual(resolveModelContextBudget('', '', { VIPER_EVAL_COMPACT_AT_TOKENS: value }), production, value);
  }
});

test('compaction candidates are opt-in and the removed 1A profile is ignored', () => {
  const production = resolveModelContextBudget('', '', {});
  const all = resolveModelContextBudget('', '', { VIPER_CONTEXT_ASSISTANT_NOTES: 'true', VIPER_CONTEXT_SUMMARY_ANCHORS: '1' });
  assert.deepEqual(all, { ...production, intraTurnAssistantNotes: true, historySummaryAnchors: true });
  for (const env of [{ VIPER_CONTEXT_TOOL_FACTS: 'facts_v1_6_256' }, { VIPER_CONTEXT_ASSISTANT_NOTES: 'false' }, { VIPER_CONTEXT_SUMMARY_ANCHORS: '' }]) {
    assert.deepEqual(resolveModelContextBudget('', '', env), production, JSON.stringify(env));
  }
});

test('summary v4 facts is an independent opt-in that does not imply the v3 switch', () => {
  const production = resolveModelContextBudget('', '', {});
  assert.equal(production.historySummaryFacts, undefined);
  assert.deepEqual(resolveModelContextBudget('', '', { VIPER_CONTEXT_SUMMARY_FACTS: 'on' }),
    { ...production, historySummaryFacts: true });
  assert.deepEqual(resolveModelContextBudget('', '', { VIPER_CONTEXT_SUMMARY_ANCHORS: 'true', VIPER_CONTEXT_SUMMARY_FACTS: '1' }),
    { ...production, historySummaryAnchors: true, historySummaryFacts: true });
  for (const value of ['', 'false', 'no', 'off', '0']) {
    assert.deepEqual(resolveModelContextBudget('', '', { VIPER_CONTEXT_SUMMARY_FACTS: value }), production, value);
  }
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
