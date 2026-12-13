import assert from "node:assert/strict";
import test from "node:test";
import { nativeToolSearchEnabled } from "../src/models/binding.ts";

test("Anthropic native tool search defaults to Haiku and honors explicit overrides", () => {
  const haiku = "claude-haiku-5-5", sonnet = "claude-sonnet-5-5";
  assert.equal(nativeToolSearchEnabled(haiku, {}), true);
  assert.equal(nativeToolSearchEnabled(haiku, { VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: " " }), true);
  assert.equal(nativeToolSearchEnabled(haiku, { VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: "0" }), false);
  assert.equal(nativeToolSearchEnabled(haiku, { VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: " off " }), false);
  assert.equal(nativeToolSearchEnabled(sonnet, {}), false);
  assert.equal(nativeToolSearchEnabled(sonnet, { VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: "1" }), true);
  assert.equal(nativeToolSearchEnabled(sonnet, { VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: " on " }), true);
});
