import assert from "node:assert/strict";
import test from "node:test";
import { nativeToolSearchEnabled } from "../src/models/binding.ts";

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
