import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { EngineClientFailure } from "viper-engine";
import { TelegramGateway } from "../src/channels/telegram/gateway.ts";
import { TelegramApiError } from "../src/channels/telegram/api.ts";
import { consumeUpdates, reportUpdateFailure } from "../src/channels/telegram/polling.ts";
import { projectTelegramOrigin, telegramInput } from "../src/channels/telegram/origin.ts";

const chatId = 145;
const runId = "fixture-run";
const conversationId = "fixture-conversation";
const text = (value, id = 1) => ({ update_id: id, message: { message_id: id, chat: { id: chatId, type: "private" }, from: { id: chatId }, text: value } });
const press = (card, button, id = 2, actor = chatId) => ({ update_id: id, callback_query: { id: `query-${id}`, from: { id: actor },
  message: { message_id: card.messageId, chat: { id: chatId, type: "private" } }, data: button.callback_data } });
const question = "Format mana?";
const assistant = (multiSelect, id = "ask", allowFreeText = true) => ({ id, role: "assistant", content: [
  { type: "text", text: question },
  { type: "json", data: { kind: "viper_ask_user_v1", question, multiSelect, allowFreeText, options: [{ id: "pdf", label: "PDF" }, { id: "csv", label: "CSV" }] } },
] });
const ask = { status: "waiting_for_input", inputQuestion: question, revision: 4 };
const completed = { status: "completed", revision: 5, lastEventSequence: 4,
  finalMessage: { role: "assistant", content: [{ type: "text", text: "Laporan selesai." }] } };

test("Telegram provenance is projected as a short label without changing the stored text or normal Web inputs", () => {
  const content = [{ type: "text", text: "Buat laporan" }];
  const web = { id: "web", role: "user", content };
  const telegram = { id: "tg", role: "user", content: telegramInput(content) };
  const [unchanged, labeled] = projectTelegramOrigin([web, telegram]);
  assert.equal(unchanged, web);
  assert.deepEqual(labeled.content, [{ type: "text", text: "Via Telegram" }, ...content]);
  assert.equal(telegram.content[0].text, "Buat laporan");
  assert.equal(telegram.content.at(-1).type, "json");
});

async function until(check) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (check()) return;
    await delay(5);
  }
  assert.fail("Expected Telegram update did not arrive");
}

test("retries an undelivered Telegram message after restart with the same conversation and idempotency key", async () => {
  const f = fixture(completed);
  const update = text("Buat laporan", 10);
  const offsets = [], attempts = [];
  let created = 0;
  f.api.updates = async offset => { offsets.push(offset); return offset > update.update_id ? [] : [update]; };
  f.client.createConversation = async () => ({ conversationId: `conv-${++created}` });
  f.client.startRun = async (id, _body, key) => {
    attempts.push([id, key]);
    if (attempts.length === 1) throw new Error("temporary Core error");
    return { runId };
  };
  let gateway = await f.create();
  await assert.rejects(gateway.poll(0), /temporary Core error/);
  await gateway.close();
  gateway = await f.create();
  await gateway.poll(0);
  await gateway.idle();
  await gateway.poll(0);
  assert.deepEqual(offsets, [0, 0, 11]);
  assert.deepEqual(attempts, [["conv-1", `tg-${chatId}-10`], ["conv-1", `tg-${chatId}-10`]]);
  assert.equal(f.sent.filter(message => message.text === "Laporan selesai.").length, 1);
  await gateway.close();
});

test("an undeliverable permanent Core error notice does not hold later Telegram updates", async () => {
  const state = { offset: 0, paused: false, chats: {} };
  const handled = [], offsets = [];
  const api = { send: async () => { throw new TelegramApiError("bot blocked", 403); } };
  await consumeUpdates(state, [text("removed conversation", 10), text("next message", 11)], new AbortController().signal,
    async update => {
      if (update.update_id === 10) throw new EngineClientFailure("NOT_FOUND");
      handled.push(update.update_id);
    }, async () => { offsets.push(state.offset); }, (update, error) => reportUpdateFailure(api, update, error));
  assert.deepEqual(handled, [11]);
  assert.deepEqual(offsets, [11, 12]);
});

test("a Telegram Ask reply that outlives its response is not replayed as a new task", async () => {
  const f = fixture(ask, [assistant(false)]);
  const reply = text("2", 2);
  f.api.updates = async offset => offset > reply.update_id ? [] : [reply];
  f.client.submitInput = async () => {
    f.update(completed);
    throw new Error("connection lost after accepting the answer");
  };
  let gateway = await f.create();
  await gateway.handle(text("Buat laporan"));
  await gateway.idle();
  await assert.rejects(gateway.poll(0), /connection lost/);
  await gateway.close();
  gateway = await f.create();
  await gateway.idle();
  await gateway.poll(0);
  assert.deepEqual(f.started, [runId]);
  assert.equal(f.sent.filter(item => item.text === "Laporan selesai.").length, 1);
  await gateway.close();
});

for (const kind of ["Ask", "approval"]) {
  test(`a retired Telegram ${kind} retries the keyboard edit after a restart`, async () => {
    const approval = { approvalId: "ap", revision: 2, status: "pending", expiresAt: Date.now() + 60_000,
      arguments: {}, proposal: { runId, toolCallId: "t1", tool: { name: "write" } } };
    const initial = kind === "Ask" ? ask : { status: "waiting_for_approval", pendingApprovals: [approval] };
    const f = fixture(initial, [assistant(false)], "ask");
    const edit = f.api.edit;
    let failed = false;
    f.api.edit = async (...args) => {
      if (!failed) { failed = true; throw new Error("temporary Telegram failure"); }
      await edit(...args);
    };
    let gateway = await f.create();
    await gateway.handle(text("Buat laporan"));
    await gateway.idle();
    const card = f.sent.find(message => message.buttons);
    assert.ok(card);
    f.update(completed);
    await gateway.poll(0);
    await gateway.idle();
    assert.ok(failed);
    assert.ok(!f.edits.some(item => item.messageId === card.messageId));
    await gateway.close();
    gateway = await f.create();
    try {
      await until(() => f.edits.some(item => item.messageId === card.messageId && !item.buttons));
      await gateway.handle(press(card, card.buttons[0][0]));
      assert.equal(f.submitted.length, 0);
    } finally { await gateway.close(); }
  });
}

function fixture(initial, initialMessages = [], mode = "always_allow") {
  let snapshot = initial, messages = initialMessages, id = 0;
  let saved = { offset: 0, paused: false, chats: {} };
  const sent = [], edits = [], answers = [], submitted = [], cancels = [], documents = [], drafts = [], downloaded = [], started = [];
  const api = {
    updates: async () => [],
    send: async (_id, value, buttons) => {
      sent.push({ text: value, buttons, messageId: ++id });
      return { message_id: id };
    },
    edit: async (_id, messageId, value, buttons) => { edits.push({ messageId, text: value, buttons }); },
    answer: async (_id, value) => { answers.push(value); },
    remove: async () => {},
    draft: async (_id, draftId, value) => { drafts.push({ draftId, text: value }); },
    sendDocument: async (_id, document) => { documents.push(document); },
  };
  const client = {
    createConversation: async () => ({ conversationId }),
    startRun: async () => { started.push(runId); return { runId }; },
    run: async () => ({ runId, conversationId, ...snapshot }),
    conversation: async () => ({ conversationId, messages, activeRun: { id: runId } }),
    submitInput: async (_id, body) => { submitted.push(body); snapshot = completed; return { runId }; },
    cancel: async id => { cancels.push(id); snapshot = { status: "cancelled" }; return snapshot; },
    async *events() {},
    downloadArtifact: async link => { downloaded.push(link); return { file: new Blob(["report"]), name: "report.pdf" }; },
  };
  const create = async () => new TelegramGateway({ api, client, store: { load: async () => structuredClone(saved), save: async s => { saved = structuredClone(s); } },
    allowedChats: new Set([chatId]), maxAutoContinue: 0, readApprovalMode: async () => mode, webUrl: "https://viper.example.test",
    log: () => {}, follow: { pollMs: 10, timeoutMs: 4000 }, activity: { statusDelayMs: 15, statusUpdateMs: 100 } }).init();
  return { create, api, client, sent, edits, answers, submitted, cancels, documents, drafts, downloaded, started,
    update: (next, history = messages) => { snapshot = next; messages = history; } };
}

test("a Web answer closes the Telegram Ask while long polling and the run is still active", async () => {
  const f = fixture(ask, [assistant(false)]);
  f.api.updates = async (_offset, _timeout, signal) => delay(25_000, [], { signal });
  const gateway = await f.create();
  await gateway.handle(text("Buat laporan"));
  await gateway.idle();
  const card = f.sent[0];
  const controller = new AbortController();
  const poll = gateway.poll(25, controller.signal).catch(() => undefined);
  try {
    f.update({ status: "running", revision: 5 });
    await until(() => f.edits.some(edit => edit.messageId === card.messageId && !edit.buttons));
    await gateway.handle(press(card, card.buttons[0][0]));
    assert.equal(f.submitted.length, 0);
  } finally {
    controller.abort();
    await poll;
    await gateway.close();
  }
});

test("a Web approval clears only the decided Telegram card while another proposal still waits", async () => {
  const item = id => ({ approvalId: id, revision: 2, status: "pending", expiresAt: Date.now() + 60_000,
    arguments: {}, proposal: { runId, toolCallId: id, tool: { name: "write" } } });
  const first = item("a1"), second = item("a2");
  const waiting = { status: "waiting_for_approval", pendingApprovals: [first, second] };
  const f = fixture(waiting, [], "ask");
  f.api.updates = async (_offset, _timeout, signal) => delay(25_000, [], { signal });
  const gateway = await f.create();
  await gateway.handle(text("Buat laporan"));
  await gateway.idle();
  const [card1, card2] = f.sent;
  const controller = new AbortController();
  const poll = gateway.poll(25, controller.signal).catch(() => undefined);
  try {
    f.update({ ...waiting, pendingApprovals: [second] });
    await until(() => f.edits.some(edit => edit.messageId === card1.messageId && !edit.buttons));
    assert.ok(!f.edits.some(edit => edit.messageId === card2.messageId && !edit.buttons), "the waiting card stays open");
    // It is redrawn without "Setujui semua" once it is the only approval left.
    await until(() => f.edits.some(edit => edit.messageId === card2.messageId && edit.buttons));
    const redrawn = f.edits.filter(edit => edit.messageId === card2.messageId).at(-1);
    assert.ok(!redrawn.buttons.flat().some(button => button.callback_data.startsWith("al:")));
    f.update({ status: "running" });
    await until(() => f.edits.some(edit => edit.messageId === card2.messageId && !edit.buttons));
  } finally {
    controller.abort();
    await poll;
    await gateway.close();
  }
});

test("Viper Ask single-choice can be answered using the persisted Telegram card", async () => {
  const f = fixture(ask, [assistant(false)]);
  let gateway = await f.create();
  await gateway.handle(text("Buat laporan"));
  await gateway.idle();
  const card = f.sent.find(message => message.buttons);
  assert.ok(card);
  gateway = await f.create();
  await gateway.idle();
  await gateway.handle(press(card, card.buttons[0][0], 2, chatId + 1));
  assert.equal(f.submitted.length, 0);
  await gateway.handle(press(card, card.buttons[0][0]));
  await gateway.idle();
  assert.equal(f.submitted[0].expectedRevision, 4);
  assert.deepEqual(f.submitted[0].input.content[1].data, { kind: "ask_user_answer", selected: ["pdf"] });
  const kept = f.edits.find(edit => edit.messageId === card.messageId && !edit.buttons);
  assert.equal(kept?.text, "✅ Dijawab: PDF\n❓ Format mana?", "answered card keeps the question and the answer");
  assert.match(f.sent.at(-1).text, /Laporan selesai/);
});

test("multi-choice toggles are saved and an older question's buttons cannot answer a new revision", async () => {
  const f = fixture(ask, [assistant(true)]);
  let gateway = await f.create();
  await gateway.handle(text("Buat laporan"));
  await gateway.idle();
  const first = f.sent.find(message => message.buttons);
  assert.ok(first);
  await gateway.handle(press(first, first.buttons[0][0]));
  assert.equal(f.submitted.length, 0);
  f.update({ ...ask, revision: 5 }, [assistant(true, "ask-new")]);
  await gateway.handle(press(first, first.buttons.at(-1)[0], 3));
  await gateway.idle();
  assert.equal(f.submitted.length, 0);
  const latest = f.sent.filter(message => message.buttons).at(-1);
  assert.notEqual(latest.messageId, first.messageId);
  await gateway.handle(press(latest, latest.buttons[0][0], 4));
  gateway = await f.create();
  await gateway.idle();
  await gateway.handle(press(latest, latest.buttons[1][0], 5));
  assert.equal(f.submitted.length, 0);
  await gateway.handle(press(latest, latest.buttons.at(-1)[0], 6));
  await gateway.idle();
  assert.deepEqual(f.submitted[0].input.content[1].data.selected, ["pdf", "csv"]);
  assert.equal(f.edits.filter(edit => edit.messageId === latest.messageId && !edit.buttons).at(-1)?.text,
    "✅ Dijawab: PDF, CSV\n❓ Format mana?");
  assert.match(f.edits.find(edit => edit.messageId === first.messageId && !edit.buttons)?.text ?? "", /^Pertanyaan ini sudah berubah[^\n]*\n❓ Format mana\?$/,
    "a superseded card keeps its question too");
});

test("an options-only question rejects free text and accepts a numbered reply", async () => {
  const f = fixture(ask, [assistant(false, "ask", false)]);
  const gateway = await f.create();
  await gateway.handle(text("Buat laporan"));
  await gateway.idle();
  await gateway.handle(text("Bebas saja", 2));
  assert.equal(f.submitted.length, 0);
  assert.match(f.sent.at(-1).text, /nomor pilihan/);
  await gateway.handle(text("2", 3));
  await gateway.idle();
  assert.deepEqual(f.submitted[0].input.content[1].data, { kind: "ask_user_answer", selected: ["csv"] });
});

test("/status shows the account mode and the stop button cancels only its run", async () => {
  const f = fixture({ status: "running" });
  const gateway = await f.create();
  await gateway.handle(text("Buat laporan"));
  await gateway.handle(text("/status", 2));
  const status = f.sent.find(message => /Selalu izinkan/i.test(message.text));
  assert.ok(status);
  assert.ok(status.buttons.flat().some(button => button.url === "https://viper.example.test/chat?settings=general"));
  const stop = status.buttons.flat().find(button => /hentikan/i.test(button.text));
  await gateway.handle(press(status, stop, 3));
  await gateway.idle();
  assert.deepEqual(f.cancels, [runId]);
  assert.equal(gateway.paused, false);
  await gateway.handle(press(status, stop, 4));
  assert.equal(f.cancels.length, 1);
});

test("tapping Stop as the Engine finishes preserves the completed answer", async () => {
  const f = fixture({ status: "running" });
  f.client.cancel = async () => {
    f.update(completed);
    return completed;
  };
  const gateway = await f.create();
  await gateway.handle(text("Buat laporan"));
  await gateway.handle(text("/status", 2));
  const status = f.sent.find(message => /Selalu izinkan/.test(message.text));
  const stop = status.buttons.flat().find(button => button.callback_data?.startsWith("stop:"));
  await gateway.handle(press(status, stop, 3));
  await until(() => f.sent.some(message => message.text === "Laporan selesai."));
  await gateway.idle();
});

test("only artifacts published by successful tools of this run are delivered as documents", async () => {
  const good = "/files/workspace/" + "x".repeat(27) + "/report.pdf";
  const result = (id, outcome, downloads) => ({ id, role: "tool", outcome, content: [{ type: "json", data: { downloads } }] });
  const f = fixture(completed, [
    result("older", "success", [{ name: "old.pdf", downloadUrl: good.replace("report", "old") }]),
    result("current", "success", [{ name: "report.pdf", downloadUrl: good }, { name: "unsafe", downloadUrl: "https://example.invalid/private" }]),
  ]);
  f.client.events = async function* () {
    yield { event: { runId, conversationId, type: "tool.completed", sequence: 3, payload: { resultMessageId: "current" } } };
    yield { event: { runId, conversationId, type: "run.completed", sequence: 4, payload: {} } };
  };
  const gateway = await f.create();
  await gateway.handle(text("Buat laporan"));
  await gateway.idle();
  assert.deepEqual(f.downloaded, [good]);
  assert.equal(f.documents[0].name, "report.pdf");
  assert.match(f.sent.at(-1).text, /Laporan selesai/);
});

test("drafts reuse an id, reset on a new model call and stop before the durable answer", async () => {
  const f = fixture({ status: "running" });
  f.client.liveText = async function* (_id, signal) {
    yield { modelCallId: "call-a", delta: "Sedang " };
    yield { modelCallId: "call-a", delta: "menyusun" };
    await delay(800, undefined, { signal });
    yield { modelCallId: "call-b", delta: "Jawaban akhir" };
    await delay(2000, undefined, { signal });
  };
  const gateway = await f.create();
  await gateway.handle(text("Buat laporan"));
  await until(() => f.drafts.some(draft => draft.text.includes("menyusun")));
  await until(() => f.drafts.some(draft => draft.text === "Jawaban akhir"));
  assert.equal(new Set(f.drafts.map(draft => draft.draftId)).size, 1);
  f.update(completed);
  await gateway.idle();
  assert.equal(f.sent.at(-1).text, "Laporan selesai.");
});

test("an unresponsive live stream cannot delay the durable answer", async () => {
  const f = fixture({ status: "running" });
  const blocked = Promise.withResolvers();
  f.client.liveText = async function* () {
    yield { modelCallId: "call-a", delta: "Sedang menyusun" };
    await blocked.promise;
  };
  const gateway = await f.create();
  try {
    await gateway.handle(text("Buat laporan"));
    await until(() => f.drafts.length > 0);
    f.update(completed);
    await until(() => f.sent.some(message => message.text === "Laporan selesai."));
  } finally {
    blocked.resolve();
    await gateway.close();
  }
});
