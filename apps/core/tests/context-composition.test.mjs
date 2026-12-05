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

test("composition shape counts compacted vs full tool outputs and assistant texts without logging content", () => {
  const tracker = new CompositionTracker();
  const text = value => [{ type: "text", text: value }];
  const request = { scope: { actorId: "a", appId: "b" }, conversationId: "c", runId: "r", model: "m", modelCallId: "k", tools: [], messages: [
    { id: "1", role: "assistant", content: text("[Assistant text compacted]") },
    { id: "2", role: "tool", content: text("[Tool output compacted (5000 bytes omitted)]") },
    { id: "3", role: "tool", content: text("x".repeat(900) + " SECRET") },
    { id: "4", role: "tool", content: text("y".repeat(100)) },
    { id: "5", role: "assistant", content: text("normal answer") },
  ] };
  const { shape } = tracker.record(request, "p", 1);
  assert.equal(shape.messages, 5);
  assert.equal(shape.toolMessages, 3);
  assert.equal(shape.compactedTools, 1);
  assert.equal(shape.compactedAssistants, 1);
  assert.equal(shape.largestToolBytes.length, 2);
  assert.ok(shape.largestToolBytes[0] > shape.largestToolBytes[1]);
  assert.equal(shape.uncompactedToolBytes, shape.largestToolBytes[0] + shape.largestToolBytes[1]);
  assert.doesNotMatch(JSON.stringify(shape), /SECRET|normal answer/);
});
