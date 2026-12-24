import assert from "node:assert/strict";
import test from "node:test";
import { CORE_PINNED_TOOLS, ENGINE_EAGER_TOOLS } from "../src/config/core-tools.ts";
import { ANTHROPIC_EAGER_TOOLS } from "../src/models/anthropic-search-replay.ts";
import { nativeToolSearchEnabled, reachesAnthropic } from "../src/models/binding.ts";

test("Anthropic native tool search is on by default and the env var only turns it off", () => {
  assert.equal(nativeToolSearchEnabled({}), true);
  assert.equal(nativeToolSearchEnabled({ VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: " " }), true);
  assert.equal(nativeToolSearchEnabled({ VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: "1" }), true);
  assert.equal(nativeToolSearchEnabled({ VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: "on" }), true);
  assert.equal(nativeToolSearchEnabled({ VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: "0" }), false);
  assert.equal(nativeToolSearchEnabled({ VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: " off " }), false);
  assert.equal(nativeToolSearchEnabled({ VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: "FALSE" }), false);
  assert.equal(nativeToolSearchEnabled({ VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: "no" }), false);
});

test("native tool search reaches Anthropic directly or through the Claude Pro bridge, never another base URL", () => {
  assert.equal(reachesAnthropic({}), true);
  assert.equal(reachesAnthropic({ ANTHROPIC_BASE_URL: "https://api.anthropic.com/" }), true);
  assert.equal(reachesAnthropic({ ANTHROPIC_BASE_URL: "http://127.0.0.1:47291", ANTHROPIC_API_KEY: "claude-pro-active" }), true);
  assert.equal(reachesAnthropic({ ANTHROPIC_BASE_URL: "http://127.0.0.1:47291", ANTHROPIC_API_KEY: "sk-other" }), false);
  assert.equal(reachesAnthropic({ ANTHROPIC_BASE_URL: "https://proxy.example", ANTHROPIC_API_KEY: "claude-pro-active" }), false);
});

test("every eager tool for native search is pinned or built in, so none is silently missing", () => {
  const pinned = new Set(CORE_PINNED_TOOLS.map(name => `os__${name}`));
  assert.deepEqual(ANTHROPIC_EAGER_TOOLS.filter(name => !pinned.has(name) && !ENGINE_EAGER_TOOLS.includes(name)), []);
});
