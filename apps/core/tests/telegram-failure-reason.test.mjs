import assert from "node:assert/strict";
import test from "node:test";
import { deliverRun } from "../src/channels/telegram/delivery.ts";

const RUN = "run-empty-final";

/**
 * Regression from real data: in the ten days to 2026-12-15, 16 failed and 14 partial runs ended with an EMPTY final
 * message, so the chat could only send "⚠️ Pekerjaan gagal. Detail ada di UI." / "⏸ Pekerjaan belum selesai." while the
 * engine's terminal event already carried the cause (e.g. 10x unsupported, 3x permission, 3x unknown).
 */
async function runWith(status, payload, terminalType) {
  const sent = [];
  const chat = { activeRunId: RUN };
  const client = {
    run: async () => ({ runId: RUN, conversationId: "c", status, lastEventSequence: 3, finalMessage: undefined }),
    async *events() {
      yield { event: { sequence: 3, type: terminalType, payload } };
    },
  };
  await deliverRun({
    client, chat, chatId: 1, runId: RUN, signal: AbortSignal.timeout(3000), follow: { pollMs: 5 },
    api: { send: async (_c, text) => { sent.push(text); return { message_id: 1 }; } },
    approvals: { auto: async () => false, closeCards: async () => undefined },
    questions: { close: async () => undefined }, showActivity: false, maxAutoContinue: 0,
    persist: async () => undefined, markDelivered: () => undefined, forgetNotice: () => undefined,
  });
  return sent.join("\n");
}

test("a failed run says WHY when the final message is empty", { timeout: 4000 }, async () => {
  const text = await runWith("failed", { reason: "model_failure", modelFailureCode: "unsupported" }, "run.failed");
  assert.match(text, /Pekerjaan gagal/);
  assert.match(text, /tidak didukung model ini/, "the cause must be named, not just 'Detail ada di UI': " + text);
  assert.doesNotMatch(text, /^⚠️ Pekerjaan gagal\. Detail/, "the bare generic line must not come back");
});

test("a partial run says WHY when the final message is empty", { timeout: 4000 }, async () => {
  const text = await runWith("partial", { reason: "tool_failures" }, "run.partial");
  assert.match(text, /belum selesai/);
  assert.match(text, /beberapa tool gagal/, "tool_failures must be explained: " + text);
});

test("an unknown code is shown raw instead of being invented", { timeout: 4000 }, async () => {
  const text = await runWith("failed", { reason: "model_failure", modelFailureCode: "some_new_code" }, "run.failed");
  assert.match(text, /SOME_NEW_CODE/);
});

test("a run with a real answer keeps that answer untouched", { timeout: 4000 }, async () => {
  const sent = [];
  const chat = { activeRunId: RUN };
  const client = {
    run: async () => ({ runId: RUN, conversationId: "c", status: "failed", lastEventSequence: 3,
      finalMessage: { content: [{ type: "text", text: "Sudah saya cek, tidak ada masalah." }] } }),
    async *events() { yield { event: { sequence: 3, type: "run.failed", payload: { modelFailureCode: "transport" } } }; },
  };
  await deliverRun({
    client, chat, chatId: 1, runId: RUN, signal: AbortSignal.timeout(3000), follow: { pollMs: 5 },
    api: { send: async (_c, text) => { sent.push(text); return { message_id: 1 }; } },
    approvals: { auto: async () => false, closeCards: async () => undefined },
    questions: { close: async () => undefined }, showActivity: false, maxAutoContinue: 0,
    persist: async () => undefined, markDelivered: () => undefined, forgetNotice: () => undefined,
  });
  assert.deepEqual(sent, ["Sudah saya cek, tidak ada masalah."]);
});
