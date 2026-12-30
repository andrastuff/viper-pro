import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { ActivityFeed } from "../src/channels/telegram/activity-feed.ts";
import { TelegramActivity } from "../src/channels/telegram/activity.ts";
import { createTelegramClient } from "../src/channels/telegram/core-client.ts";
import { deliverRun } from "../src/channels/telegram/delivery.ts";
import { InterimNotes } from "../src/channels/telegram/interim-notes.ts";
import { TelegramDraft } from "../src/channels/telegram/drafts.ts";
import { clean, parseLiveEvent, planFrom } from "../src/channels/telegram/live-events.ts";

const RUN = "run-a";
const frame = (type, sequence, extra = {}, runId = RUN) =>
  ({ id: `c-${sequence}`, event: type, data: JSON.stringify({ runId, sequence, type, payload: {}, ...extra }) });
const started = (sequence, id, name) => frame("tool.started", sequence, { toolCallId: id, payload: { tool: { name } } });
const assistant = (sequence, text, toolCalls) => frame("message.completed", sequence,
  { payload: { message: { id: `m${sequence}`, role: "assistant", content: [{ type: "text", text }], ...(toolCalls ? { toolCalls } : {}) } } });
const plan = (progress) => [{ id: "t", name: "os__progress_update", arguments: { project: "p", progress } }];
const step = (sequence, index) => frame("step.started", sequence, { payload: { index } });
const sse = frames => frames.map(f => `id: ${f.id}\nevent: ${f.event}\ndata: ${f.data}\n\n`).join("");

test("live events parse tool steps, assistant text and plans; foreign, malformed and ephemeral frames are ignored", () => {
  assert.deepEqual(parseLiveEvent(started(3, "tc1", "os__os_grep"), RUN), { type: "tool.started", sequence: 3, toolCallId: "tc1", name: "os__os_grep" });
  assert.deepEqual(parseLiveEvent(frame("tool.failed", 4, { toolCallId: "tc1" }), RUN), { type: "tool.finished", sequence: 4, toolCallId: "tc1", ok: false });
  assert.deepEqual(parseLiveEvent(frame("tool.completed", 5, { toolCallId: "tc1" }), RUN), { type: "tool.finished", sequence: 5, toolCallId: "tc1", ok: true });
  assert.deepEqual(parseLiveEvent(step(2, 1), RUN), { type: "step.started", sequence: 2, index: 1 });
  assert.equal(parseLiveEvent(step(2, 0), RUN), undefined, "step index is 1-based");
  assert.equal(parseLiveEvent(step(2, "x"), RUN), undefined);
  assert.equal(parseLiveEvent(started(3, "tc1", "x"), "run-b"), undefined);
  assert.equal(parseLiveEvent({ ...started(3, "tc1", "x"), id: undefined }, RUN), undefined);
  assert.equal(parseLiveEvent({ id: "c", event: "tool.started", data: "{not json" }, RUN), undefined);
  assert.equal(parseLiveEvent(frame("tool.completed", 0, { toolCallId: "a" }), RUN), undefined);
  assert.equal(parseLiveEvent(frame("tool.completed", 6), RUN), undefined, "no toolCallId");
  assert.equal(parseLiveEvent(frame("run.completed", 7), RUN), undefined);
  const user = frame("message.completed", 8, { payload: { message: { role: "user", content: [] } } });
  assert.equal(parseLiveEvent(user, RUN), undefined);
  const note = parseLiveEvent(assistant(9, "Cek dulu", plan({ goal: "G", next: ["a"] })), RUN);
  assert.equal(note.type, "assistant");
  assert.equal(note.text, "Cek dulu");
  assert.equal(note.toolCalls[0].name, "os__progress_update");
});

test("plans are read from the last progress_update call and sanitized", () => {
  assert.equal(planFrom([{ name: "os__os_grep", arguments: {} }]), undefined);
  assert.equal(planFrom([{ name: "os__progress_update", arguments: { progress: { status: "working" } } }]), undefined);
  const parsed = planFrom([...plan({ goal: "old", next: ["x"] }), ...plan({ goal: "Bangun\nfitur", status: "weird", completed: ["a", 7, " "], next: ["b"], blockers: [] })]);
  assert.deepEqual(parsed, { goal: "Bangun fitur", status: "working", completed: ["a"], next: ["b"], blockers: [] });
  assert.equal(clean("x".repeat(200), 10), `${"x".repeat(9)}…`);
});

test("activity feed renders the checklist and recent tools, ignoring replays", () => {
  const feed = new ActivityFeed();
  assert.equal(feed.empty, true);
  const events = [started(1, "a", "os__os_grep"), frame("tool.completed", 2, { toolCallId: "a" }),
    assistant(3, "", plan({ goal: "Rilis", status: "working", completed: ["Pull"], next: ["Tes", "Build"] })),
    started(4, "b", "os__browser_fetch"), frame("tool.failed", 5, { toolCallId: "b" }), started(6, "c", "os__os_shell_exec"),
    step(7, 1), step(8, 2)]
    .map(f => parseLiveEvent(f, RUN));
  assert.deepEqual(events.map(event => feed.apply(event)), [true, true, true, true, true, true, true, true]);
  assert.equal(events.some(event => feed.apply(event)), false, "replayed sequences change nothing");
  assert.equal(feed.apply({ type: "step.started", sequence: 99, index: 1 }), false, "an older step never lowers the count");
  assert.equal(feed.render(), [
    "🎯 Rilis", "✅ Pull", "🔄 Tes", "⬜ Build", "📋 Langkah 2/3", "",
    "🧠 2 langkah model",
    "🔧 3 tool · 1 gagal", "✅ os__os_grep", "❌ os__browser_fetch", "⏳ os__os_shell_exec",
  ].join("\n"));
  const done = new ActivityFeed();
  done.apply(parseLiveEvent(assistant(1, "", plan({ goal: "G", status: "done", completed: ["a", "b", "c", "d", "e"], next: [] })), RUN));
  assert.equal(done.render(), ["🎯 G", "✅ … 2 langkah selesai sebelumnya", "✅ c", "✅ d", "✅ e", "📋 Rencana selesai · 5/5"].join("\n"));
});

test("activity feed stays bounded for long runs", () => {
  const feed = new ActivityFeed();
  for (let index = 1; index <= 400; index += 1) feed.apply({ type: "tool.started", sequence: index, toolCallId: `t${index}`, name: "n".repeat(80) });
  feed.apply({ type: "assistant", sequence: 401, text: "", toolCalls: plan({ goal: "g".repeat(500), next: Array.from({ length: 40 }, () => "s".repeat(300)) }) });
  const text = feed.render();
  assert.ok(text.length <= 3_200, `length ${text.length}`);
  assert.match(text, /🔧 400 tool/);
  assert.match(text, /\+34 lagi/);
});

test("core client forwards durable live events and survives a throwing hook", async () => {
  const frames = [started(1, "a", "os__os_grep"), frame("tool.completed", 2, { toolCallId: "a" }), frame("approval.required", 3)];
  const client = createTelegramClient("http://localhost:4400", "fixture-token",
    async () => new Response(sse(frames), { headers: { "content-type": "text/event-stream" } }));
  const events = [], wakes = [];
  for await (const _chunk of client.liveText(RUN, AbortSignal.timeout(1000), sequence => wakes.push(sequence), event => {
    events.push(event.type);
    throw new Error("hook bug");
  })) { /* drafts */ }
  assert.deepEqual(events, ["tool.started", "tool.finished"]);
  assert.deepEqual(wakes, [3], "only approval-relevant events wake the snapshot loop");
});

test("status message shows the feed early and throttles edits", { timeout: 4000 }, async () => {
  const calls = [];
  const api = {
    send: async (_chat, text) => { calls.push(["send", text]); return { message_id: 10 }; },
    edit: async (_chat, _id, text) => { calls.push(["edit", text]); },
    remove: async () => { calls.push(["remove"]); },
  };
  const chat = { activeRunId: RUN };
  const activity = new TelegramActivity(api, 1, chat, async () => undefined,
    { statusDelayMs: 10_000, statusUpdateMs: 10_000, feedDelayMs: 20, feedEditMs: 250 });
  activity.start();
  activity.observe(parseLiveEvent(started(1, "a", "os__os_grep"), RUN));
  await delay(50);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "send");
  assert.match(calls[0][1], /⏳ Viper sedang bekerja[\s\S]*⏳ os__os_grep/);
  for (let index = 2; index < 12; index += 1) activity.observe(parseLiveEvent(started(index, `t${index}`, `tool${index}`), RUN));
  await delay(20);
  assert.equal(calls.length, 1, "edit waits for the throttle window");
  await delay(300);
  assert.equal(calls.length, 2, "a burst becomes one edit");
  assert.match(calls[1][1], /🔧 11 tool/);
  await activity.stop("done");
  assert.deepEqual(calls.at(-1), ["remove"]);
  activity.observe(parseLiveEvent(started(50, "z", "late"), RUN));
  await delay(100);
  assert.equal(calls.length, 3, "no edits after stop");
});

test("a run with a plan keeps its final checklist instead of deleting the status", { timeout: 4000 }, async () => {
  const calls = [];
  const api = {
    send: async (_chat, text) => { calls.push(["send", text]); return { message_id: 10 }; },
    edit: async (_chat, id, text, buttons) => { calls.push(["edit", id, text, buttons]); },
    remove: async () => { calls.push(["remove"]); },
  };
  const chat = { activeRunId: RUN };
  const activity = new TelegramActivity(api, 1, chat, async () => undefined,
    { statusDelayMs: 10_000, statusUpdateMs: 10_000, feedDelayMs: 5, feedEditMs: 20 });
  activity.start();
  activity.observe(parseLiveEvent(assistant(1, "", plan({ goal: "Rilis", status: "done", completed: ["Pull", "Tes"], next: [] })), RUN));
  await delay(40);
  assert.equal(calls[0][0], "send");
  await activity.stop("✅ Selesai");
  const last = calls.at(-1);
  assert.equal(last[0], "edit", "status is edited, not removed");
  assert.equal(last[1], 10);
  assert.match(last[2], /^✅ Selesai · \d+ detik\n\n🎯 Rilis\n✅ Pull\n✅ Tes\n📋 Rencana selesai · 2\/2$/);
  assert.equal(last[3], undefined, "the stop button is gone");
  assert.equal(chat.workingMessageId, undefined);
  assert.ok(!calls.some(call => call[0] === "remove"));
});

test("freezing falls back to removal when Telegram refuses the edit", { timeout: 4000 }, async () => {
  const calls = [];
  const { TelegramApiError } = await import("../src/channels/telegram/api.ts");
  let failEdits = false;
  const api = {
    send: async () => ({ message_id: 10 }),
    edit: async () => { if (failEdits) throw new TelegramApiError("Bad Request: message to edit not found", 400); },
    remove: async () => { calls.push("remove"); },
  };
  const chat = { activeRunId: RUN };
  const activity = new TelegramActivity(api, 1, chat, async () => undefined, { statusDelayMs: 10_000, feedDelayMs: 5, feedEditMs: 20 });
  activity.start();
  activity.observe(parseLiveEvent(assistant(1, "", plan({ goal: "G", next: ["a"] })), RUN));
  await delay(40);
  failEdits = true;
  await activity.stop("✅ Selesai");
  assert.deepEqual(calls, ["remove"]);
  assert.equal(chat.workingMessageId, undefined);
});

test("interim notes post text written between tool calls once, silently", async () => {
  const sent = [];
  const chat = {};
  const notes = new InterimNotes({ api: { send: async (_c, text, _b, options) => { sent.push([text, options?.silent]); return { message_id: 1 }; } },
    chat, chatId: 1, current: () => true, persist: async () => undefined });
  const note = parseLiveEvent(assistant(4, "Saya cek repo dulu.", [{ id: "x", name: "os__os_grep", arguments: {} }]), RUN);
  notes.observe(note);
  notes.observe(note);
  notes.observe(parseLiveEvent(assistant(5, "Jawaban akhir"), RUN));
  notes.observe(parseLiveEvent(assistant(6, "   ", [{ id: "y", name: "os__os_grep", arguments: {} }]), RUN));
  await notes.settle();
  assert.deepEqual(sent, [["Saya cek repo dulu.", true]]);
  assert.equal(chat.deliveredNoteSequence, 6);
  assert.equal(notes.repeats("Saya cek repo dulu. "), true);
  assert.equal(notes.repeats("Lain"), false);
  const resumed = new InterimNotes({ api: { send: async (_c, text) => { sent.push([text]); return { message_id: 2 }; } },
    chat, chatId: 1, current: () => true, persist: async () => undefined });
  resumed.observe(note);
  await resumed.settle();
  assert.equal(sent.length, 1, "a replay after restart does not repost");
});

test("delivery posts interim notes before the final answer and skips a repeated final", { timeout: 4000 }, async () => {
  for (const finalText of ["Selesai, semua beres.", "Mulai cek."]) {
    const sent = [];
    const chat = { activeRunId: RUN };
    const ready = Promise.withResolvers();
    let state = { status: "running", lastEventSequence: 1 };
    const client = {
      run: async () => ({ runId: RUN, conversationId: "c", ...state }),
      async *liveText(_id, signal, wake, onEvent) {
        onEvent(parseLiveEvent(assistant(2, "Mulai cek.", [{ id: "x", name: "os__os_grep", arguments: {} }]), RUN));
        await delay(20);
        state = { status: "completed", lastEventSequence: 3, finalMessage: { content: [{ type: "text", text: finalText }] } };
        ready.resolve();
        wake(3);
        await delay(10_000, undefined, { signal });
      },
    };
    await deliverRun({
      client, chat, chatId: 1, runId: RUN, signal: AbortSignal.timeout(3000), follow: { pollMs: 10_000 },
      api: { send: async (_c, text) => { sent.push(text); return { message_id: 1 }; } },
      approvals: { auto: async () => false, closeCards: async () => undefined },
      questions: { close: async () => undefined }, showActivity: false, maxAutoContinue: 0,
      persist: async () => undefined, markDelivered: () => undefined, forgetNotice: () => undefined,
    });
    await ready.promise;
    assert.deepEqual(sent, finalText === "Mulai cek." ? ["Mulai cek."] : ["Mulai cek.", finalText]);
    assert.equal(chat.deliveredNoteSequence, undefined, "cleared once the run is delivered");
  }
});

test("the live stream still drives status/notes/wake but posts no raw draft", { timeout: 3000 }, async () => {
  const sent = [];
  const events = [];
  const api = { draft: async (_chat, _id, text) => { sent.push(text); } };
  const source = async function* (_runId, signal, _wake, onEvent) {
    onEvent(parseLiveEvent(started(1, "a", "os__os_grep"), RUN));
    yield { modelCallId: "c1", delta: "teks mentah **bold**" };
    await delay(10_000, undefined, { signal });
  };
  const draft = new TelegramDraft(api, 1, RUN, AbortSignal.timeout(3000), source, () => {}, event => events.push(event.type));
  await delay(800); // > draft flush interval, so an enabled draft would already have sent
  assert.deepEqual(events, ["tool.started"], "live events still flow");
  assert.deepEqual(sent, [], "no raw sendMessageDraft is sent");
  await draft.stop();
});
