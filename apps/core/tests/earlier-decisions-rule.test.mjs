import assert from "node:assert/strict";
import { test } from "node:test";
import { EARLIER_DECISIONS_RULE, wrapSmartModel } from "../src/runtime/smart-gateway.ts";

const user = (id, text) => ({ id, role: "user", content: [{ type: "text", text }] });
const summary = user("context-1", JSON.stringify({ kind: "historical_excerpts_v1", omittedMessages: 3, excerpt: "[users]\nuser id=message-1: jangan kunci /v2" }));
const reader = { name: "os__conversation_read", description: "read", inputSchema: {} };

function sent(model, messages, tools = [reader]) {
  const { gateway } = wrapSmartModel({ gateway: { capabilities: {}, generate: async () => ({}) } });
  return JSON.stringify(gateway.projectObservations(messages, { model, messages, tools, conversationId: "conversation-1", runId: "run-1", modelCallId: "call-1" }));
}
const count = text => text.split(JSON.stringify(EARLIER_DECISIONS_RULE).slice(1, -1)).length - 1;

test("DeepSeek gets the earlier-decisions rule once, only next to a history summary it can look behind", () => {
  const chat = [summary, user("message-9", "kunci semua halaman login")];
  assert.equal(count(sent("deepseek-v4.1-flash", chat)), 1);
  assert.equal(count(sent("deepseek-v4.1-flash-1214", chat)), 1);
  assert.equal(count(sent("deepseek-v4.1-flash", chat.slice(1))), 0, "nothing is summarized");
  assert.equal(count(sent("deepseek-v4.1-flash", chat, [])), 0, "no archive reader");
  const other = sent("claude-opus-5-6", chat);
  assert.equal(count(other), 0, "not measured on other models");
  assert.match(other, /Fetch old evidence/);
});
