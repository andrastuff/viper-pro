// viper_status reports which model new runs of this account use, and never guesses when it cannot know.
import assert from "node:assert/strict";
import test from "node:test";
import { modelReport } from "../src/server/status-tool.ts";

test("reports the selected model, effort and Claude auth source", async () => {
  const { model } = await modelReport(async () => ({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium", authSource: "claude_pro" }));
  assert.equal(model.known, true);
  assert.equal(model.provider, "anthropic");
  assert.equal(model.model, "claude-sonnet-5-5");
  assert.equal(model.authSource, "claude_pro");
  assert.match(model.note, /new runs/);
});

test("without a resolver it says so instead of guessing", async () => {
  const { model } = await modelReport(undefined);
  assert.equal(model.known, false);
  assert.ok(model.reason);
  assert.equal(model.model, undefined);
});

test("a failing resolver is reported, not thrown", async () => {
  const { model } = await modelReport(async () => { throw new Error("database down"); });
  assert.equal(model.known, false);
  assert.match(model.reason, /database down/);
});

test("an empty selection is unknown", async () => {
  const { model } = await modelReport(async () => undefined);
  assert.equal(model.known, false);
});
