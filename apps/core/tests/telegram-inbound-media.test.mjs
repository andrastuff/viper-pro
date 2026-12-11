import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { TelegramGateway } from "../src/channels/telegram/gateway.ts";
import { attachmentOf, receiveAttachment } from "../src/channels/telegram/inbound-media.ts";

const owner = 100;
const completed = { status: "completed", finalMessage: { role: "assistant", content: [{ type: "text", text: "ok" }] } };
const photo = [{ file_id: "small", width: 90, file_size: 1000 }, { file_id: "big", width: 1280, file_size: 90000 }];
const dm = (extra, id = 1) => ({ update_id: id, message: { message_id: id, chat: { id: owner, type: "private" }, from: { id: owner }, ...extra } });

async function setup({ download } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "tg-inbound-"));
  let state = { offset: 0, paused: false, chats: {} };
  const sent = [], inputs = [], downloads = [];
  const api = {
    updates: async () => [], send: async (id, text) => { sent.push(text); return { message_id: sent.length }; },
    edit: async () => {}, remove: async () => {}, typing: async () => {}, answer: async () => {},
    downloadFile: download ?? (async (fileId, max) => { downloads.push([fileId, max]); return { bytes: new Uint8Array([1, 2, 3]), filePath: "photos/x.jpg" }; }),
  };
  const client = {
    createConversation: async () => ({ conversationId: "conv" }),
    startRun: async (_c, body) => { inputs.push(body.input.content[0].text); return { runId: "run-1" }; },
    run: async id => ({ runId: id, conversationId: "conv", revision: 1, ...completed }),
    decideApproval: async () => {}, cancel: async () => completed, async *events() {},
  };
  const gateway = await new TelegramGateway({ api, client, allowedChats: new Set([owner]), allowedUsers: new Set([owner]), maxAutoContinue: 0, log: () => {},
    inboundDir: dir, store: { load: async () => structuredClone(state), save: async value => { state = structuredClone(value); } },
    follow: { pollMs: 4, timeoutMs: 1000 }, activity: { typingDelayMs: 1, typingIntervalMs: 8, statusDelayMs: 12, statusUpdateMs: 12 } }).init();
  return { gateway, api, dir, sent, inputs, downloads, done: async () => { await gateway.idle(); await rm(dir, { recursive: true, force: true }); } };
}

async function until(check, ms = 3000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { if (check()) return; await delay(5); }
  assert.fail("Expected state was not reached");
}

test("attachmentOf picks the largest photo, also from the replied-to message", () => {
  assert.equal(attachmentOf({ message_id: 1, chat: { id: 1 }, photo })?.fileId, "big");
  assert.equal(attachmentOf({ message_id: 2, chat: { id: 1 }, text: "lihat", reply_to_message: { photo } })?.fileId, "big");
  assert.equal(attachmentOf({ message_id: 3, chat: { id: 1 }, text: "halo" }), undefined);
  assert.equal(attachmentOf({ message_id: 4, chat: { id: 1 }, document: { file_id: "d", file_name: "evil.exe" } }), undefined);
  assert.equal(attachmentOf({ message_id: 5, chat: { id: 1 }, document: { file_id: "d", file_name: "Laporan.PDF" } })?.ext, "pdf");
});

test("a photo with caption is saved to input and starts a run", async () => {
  const f = await setup();
  await f.gateway.handle(dm({ photo, caption: "cek ini" }));
  await until(() => f.inputs.length === 1);
  assert.match(f.inputs[0], /input\/tg_100_1\.jpg/);
  assert.match(f.inputs[0], /cek ini/);
  assert.deepEqual(f.downloads[0][0], "big");
  assert.deepEqual([...await readFile(join(f.dir, "tg_100_1.jpg"))], [1, 2, 3]);
  await f.done();
});

test("a text message replying to a photo includes the photo", async () => {
  const f = await setup();
  await f.gateway.handle(dm({ text: "Lihat ini", reply_to_message: { message_id: 0, photo } }));
  await until(() => f.inputs.length === 1);
  assert.match(f.inputs[0], /input\/tg_100_1\.jpg/);
  await f.done();
});

test("a group message replying to a photo includes the photo", async () => {
  const f = await setup();
  const group = { update_id: 7, message: { message_id: 7, chat: { id: -500, type: "supergroup" }, from: { id: owner, username: "owner" },
    text: "@bot Bisa baca ini gak", reply_to_message: { message_id: 6, from: { id: owner }, photo } } };
  const me = { id: 999, username: "bot" };
  f.api.me = async () => me;
  await f.gateway.handle({ update_id: 6, message: { message_id: 6, chat: { id: -500, type: "supergroup" }, from: { id: owner }, text: "/aktifkan" } });
  await f.gateway.handle(group);
  await until(() => f.inputs.length === 1 || f.sent.length > 3);
  assert.match(f.inputs[0] ?? "", /input\/tg_-500_7\.jpg/);
  await f.done();
});

test("download failure and oversize files are reported, not silently dropped", async () => {
  const f = await setup({ download: async () => { throw new Error("boom"); } });
  await f.gateway.handle(dm({ photo }));
  await until(() => f.sent.length === 1);
  assert.match(f.sent[0], /gagal diunduh/);
  assert.equal(f.inputs.length, 0);
  const big = await receiveAttachment({ downloadFile: async () => assert.fail("must not download") }, f.dir,
    { message_id: 9, chat: { id: owner }, document: { file_id: "d", file_name: "a.pdf", file_size: 30_000_000 } });
  assert.match(big.error, /terlalu besar/);
  await f.done();
});
