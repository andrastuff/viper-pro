import assert from "node:assert/strict";
import { test } from "node:test";
import { reuseWarmContext } from "../src/models/prompt-cache-reuse.ts";

test("a new run reuses the previous context only on Anthropic while the prompt cache is warm", () => {
  const now = 1_000_000_000;
  assert.equal(reuseWarmContext({ provider: "anthropic", endedAt: now - 60_000 }, now), true);
  assert.equal(reuseWarmContext({ provider: "anthropic", endedAt: now - 5 * 60_000 }, now), false);
  assert.equal(reuseWarmContext({ provider: "qwen", endedAt: now - 1_000 }, now), false);
  assert.equal(reuseWarmContext({ endedAt: now }, now), false);
});
