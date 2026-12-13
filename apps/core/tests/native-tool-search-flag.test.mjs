import assert from "node:assert/strict";
import test from "node:test";
import { nativeToolSearchEnabled } from "../src/models/binding.ts";

test("Anthropic native tool search is off unless explicitly enabled", () => {
  assert.equal(nativeToolSearchEnabled({}), false);
  assert.equal(nativeToolSearchEnabled({ VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: "" }), false);
  assert.equal(nativeToolSearchEnabled({ VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: "0" }), false);
  assert.equal(nativeToolSearchEnabled({ VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: "1" }), true);
  assert.equal(nativeToolSearchEnabled({ VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: " on " }), true);
});
