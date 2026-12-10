import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveModelContextBudget } from '../src/models/context-window.ts';

// Moderate COMPACTION_TARGET reduction (120k -> 100k): proven live-billed ~25% input saving with
// steady-state cache hit preserved (~99%) and no middle-history fact loss (quality probe 2026-12-11).
// softTarget = COMPACTION_TARGET * TARGET_ESTIMATOR_MARGIN(0.85) = 85_000 dominates for large-window models.
test('default context budget compacts at the moderate 85k target', () => {
  const budget = resolveModelContextBudget('', '');
  assert.equal(budget.compactAtTokens, 85_000);
});

test('moderate target leaves window, recent turns and framing reserve unchanged', () => {
  const budget = resolveModelContextBudget('', '');
  assert.equal(budget.windowTokens, 1_000_000);
  assert.equal(budget.recentTurns, 6);
  assert.equal(budget.framingReserveTokens, 4096);
  assert.ok(budget.compactAtTokens < budget.windowTokens);
});
