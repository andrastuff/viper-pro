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
  assert.match(text, /provider menolak permintaan/, "the cause must be named, not just 'Detail ada di UI': " + text);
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

/**
 * The payload as the engine ACTUALLY publishes it (viper-engine dist/application/events/payload.js:
 * `'run.failed': () => ({ ...run('failed'), reason: terminalReason(item) })`, where terminalReason returns
 * `{ code, message, limit? }` — an OBJECT). The earlier regression test used `reason: "model_failure"`,
 * a shape the engine never emits, so it passed while the real chat kept sending "Detail ada di UI."
 * Observed live 2026-12-15 22:15 WIB: run-0854bf34 failed with code UNSUPPORTED and Telegram still
 * said only "⚠️ Pekerjaan gagal. Detail ada di UI."
 */
test("the engine's real object-shaped reason names the cause", { timeout: 4000 }, async () => {
  const text = await runWith("failed",
    { status: "failed", revision: 17, reason: { code: "UNSUPPORTED", message: "Model provider request failed" } }, "run.failed");
  assert.match(text, /provider menolak permintaan/, "object reason.code must be read: " + text);
  assert.doesNotMatch(text, /^⚠️ Pekerjaan gagal\. Detail/, "the bare generic line must not come back: " + text);
});

test("the engine's real object-shaped reason explains a partial run", { timeout: 4000 }, async () => {
  const text = await runWith("partial",
    { status: "partial", revision: 9, reason: { code: "INVALID_STATE", message: "Execution did not complete; inspect the run snapshot and messages" } }, "run.partial");
  assert.match(text, /belum selesai/);
  assert.doesNotMatch(text, /^⏸ Pekerjaan belum selesai\. Detail/, "a partial run must also name its cause: " + text);
});

// A BUDGET_EXCEEDED terminal reason carries its limit inside the object, not at the payload root.
test("a limit carried inside the engine's reason object is named", { timeout: 4000 }, async () => {
  const text = await runWith("partial",
    { status: "partial", revision: 3, reason: { code: "BUDGET_EXCEEDED", message: "Execution reached its configured limit", limit: "step_limit" } }, "run.partial");
  assert.match(text, /step_limit/, "the limit inside reason must surface: " + text);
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
