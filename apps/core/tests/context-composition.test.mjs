import assert from "node:assert/strict";
import test from "node:test";
import { CompositionTracker } from "../src/runtime/context-composition.ts";

test("composition separates media, summarizes timing across scoped runs, and never logs content", () => {
  const tracker = new CompositionTracker();
  const request = { scope: { actorId: "actor", appId: "app" }, conversationId: "chat", runId: "first",
    model: "fixture", modelCallId: "call", tools: [{ name: "tool" }], messages: [
      { id: "s", role: "system", content: [{ type: "text", text: "secret fixture" }] },
      { id: "context-1", role: "user", content: [{ type: "text", text: "summary" }] },
      { id: "u", role: "user", content: [{ type: "image", source: { kind: "inline", mediaType: "image/png", encoding: "base64", data: "secret base64" } }] },
      { id: "t", role: "tool", content: [{ type: "text", text: "tool output" }] },
    ] };
  const first = tracker.record(request, "provider", 100);
  assert.equal(first.mediaBlocks, 1);
  assert.ok(first.estimatedTokens.summary > 0 && first.estimatedTokens.toolOutput > 0);
  assert.doesNotMatch(JSON.stringify(first), /secret/);
  const next = tracker.record({ ...request, runId: "second" }, "provider", 250);
  assert.equal(next.newRun, true);
  assert.equal(next.previousCallAgeMs, 150);
  assert.equal(tracker.record({ ...request, scope: { actorId: "other", appId: "app" } }, "provider", 300).newRun, null);
});

