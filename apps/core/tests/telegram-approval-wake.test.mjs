import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { TelegramApiError } from "../src/channels/telegram/api.ts";
import { createTelegramClient } from "../src/channels/telegram/core-client.ts";
import { deliverRun } from "../src/channels/telegram/delivery.ts";
import { TelegramDraft } from "../src/channels/telegram/drafts.ts";
import { createRunWake } from "../src/channels/telegram/run-wake.ts";

test("run wake coalesces approval events, skips replay and respects cancellation", async () => {
  const stop = new AbortController();
  const wake = createRunWake(stop.signal);
  wake.observe(4);
  wake.notify(4);
  const waiting = wake.sleep(10_000);
  try {
    assert.equal(await Promise.race([waiting.then(() => "woke"), delay(12, "still waiting")]), "still waiting");
    wake.notify(5);
    wake.notify(6);
    await waiting;
    wake.notify(6);
    const cancellation = assert.rejects(wake.sleep(10_000), { name: "AbortError" });
    stop.abort();
    await cancellation;
  } finally { stop.abort(); }
});

test("Telegram parses durable wake events alongside ephemeral drafts in one SSE request", async () => {
  const frame = (type, sequence, payloadRun = "run-a") => `id: cursor-${sequence}\nevent: ${type}\ndata: ${JSON.stringify({ runId: payloadRun, sequence, type, payload: {} })}\n\n`;
  const text = `event: message.delta\ndata: ${JSON.stringify({ runId: "run-a", modelCallId: "model-a", type: "message.delta", delta: "draft" })}\n\n`;
  const payload = frame("tool.completed", 1) + frame("approval.required", 2, "other-run") + text +
    frame("approval.required", 3) + frame("run.completed", 4);
  let requests = 0;
  const client = createTelegramClient("http://localhost:4400", "fixture-token", async () => {
    requests++;
    return new Response(payload, { headers: { "content-type": "text/event-stream" } });
  });
  const wakes = [], drafts = [];
  for await (const chunk of client.liveText("run-a", AbortSignal.timeout(1000), value => wakes.push(value))) drafts.push(chunk);
  assert.equal(requests, 1);
  assert.deepEqual(wakes, [3, 4]);
  assert.deepEqual(drafts, [{ modelCallId: "model-a", delta: "draft" }]);
});

test("a rejected Telegram draft leaves the shared stream available for approval wakeups", { timeout: 3500 }, async () => {
  const attempted = Promise.withResolvers();
  const woke = Promise.withResolvers();
  let sends = 0;
  const draft = new TelegramDraft({ draft: async () => {
    sends++;
    attempted.resolve();
    throw new TelegramApiError("Draft unsupported", 400);
  } }, 1, "run-a", AbortSignal.timeout(3000), async function* (_runId, signal, wake) {
    yield { modelCallId: "model-a", delta: "draft" };
    await attempted.promise;
    await delay(0);
    assert.equal(signal.aborted, false);
    wake(7);
    yield { modelCallId: "model-a", delta: " later text" };
    await delay(10_000, undefined, { signal });
  }, woke.resolve);
  try {
    assert.equal(await Promise.race([woke.promise, delay(1800)]), 7);
    await delay(700);
    assert.equal(sends, 1);
  } finally { await draft.stop(); }
});

for (const disconnect of [false, true]) {
  test(`delivery checks approval and terminal snapshots ${disconnect ? "through polling after SSE failure" : "through SSE without sending drafts"}`,
    { timeout: 4000 }, async () => {
      const runId = "run-a";
      const chat = { activeRunId: runId };
      const firstSnapshot = Promise.withResolvers();
      const accepted = Promise.withResolvers();
      const checks = [];
      const sent = [];
      const stop = AbortSignal.timeout(2500);
      const approval = { approvalId: "approval-a", status: "pending" };
      let state = { status: "running", lastEventSequence: 1 };
      const client = {
        run: async () => {
          const snapshot = { runId, conversationId: "conv", ...state };
          checks.push(snapshot.status);
          firstSnapshot.resolve();
          return snapshot;
        },
        async *liveText(_id, signal, wake) {
          await firstSnapshot.promise;
          state = { status: "waiting_for_approval", pendingApprovals: [approval], lastEventSequence: 2 };
          if (disconnect) throw new Error("SSE disconnected");
          wake(2);
          await accepted.promise;
          wake(3);
          await delay(10_000, undefined, { signal });
        },
      };
      await deliverRun({
        client, chat, chatId: 1, runId, signal: stop, follow: { pollMs: disconnect ? 25 : 10_000 },
        api: { send: async (_chatId, text) => sent.push(text) },
        approvals: {
          auto: async (_chat, _state, observedRun, pending) => {
            assert.equal(observedRun, runId);
            assert.deepEqual(pending, [approval]);
            state = { status: "completed", lastEventSequence: 3, finalMessage: { content: [{ type: "text", text: "Selesai." }] } };
            accepted.resolve();
            return true;
          },
          closeCards: async () => undefined,
        },
        questions: { close: async () => undefined }, showActivity: false, maxAutoContinue: 0,
        persist: async () => undefined, markDelivered: () => undefined, forgetNotice: () => undefined,
      });
      assert.deepEqual(checks, ["running", "waiting_for_approval", "completed"]);
      assert.deepEqual(sent, ["Selesai."]);
      assert.equal(chat.activeRunId, undefined);
    });
}
