import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { AnalystInbox, AnalystInboxes } from "../src/analyst/inbox.ts";
import { Studio } from "../src/analyst/studio.ts";
import { TelegramGateway } from "../src/channels/telegram/gateway.ts";

const PDF = Buffer.from("%PDF-1.7 fixture"), ZIP = Buffer.from("504b0304", "hex"), JPG = Buffer.from("ffd8ffe0", "hex");
const DAY = 24 * 60 * 60_000;

async function folder(t) {
  await mkdir("artifacts", { recursive: true });
  const dir = await mkdtemp(path.resolve("artifacts", "analyst-inbox-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("the inbox keeps valid files under a random name and explains every refusal", async t => {
  const inbox = new AnalystInbox(await folder(t));
  const { name } = await inbox.save("../../Laporan Gaji.PDF", PDF);
  assert.match(name, /^lampiran-[0-9a-f]{16}\.pdf$/);
  assert.deepEqual(await inbox.read(name), PDF);
  for (const [file, bytes, reason] of [["a.exe", PDF, /belum didukung/], ["constructor", PDF, /belum didukung/], ["a.xlsm", ZIP, /bermakro/], ["a.xls", ZIP, /format lama/],
    ["a.pdf", ZIP, /bukan pdf/], ["a.csv", Buffer.alloc(0), /kosong/], ["a.xlsx", Buffer.concat([ZIP, Buffer.from("xl/vbaProject.bin")]), /makro/]]) {
    assert.match((await inbox.save(file, bytes)).refused, reason, file);
  }
  for (const bad of ["../lampiran-0000000000000000.pdf", "lampiran-0000000000000000.pdf", ".env"]) await assert.rejects(inbox.read(bad), /Unknown attachment/);
});

test("files expire after seven days, the oldest go first when space runs out, and accounts stay apart", async t => {
  const root = await folder(t), boxes = new AnalystInboxes(root), mine = boxes.of("analyst-a");
  const old = (await mine.save("a.pdf", PDF)).name, fresh = (await mine.save("b.pdf", PDF)).name;
  await assert.rejects(boxes.of("analyst-b").read(old), /Unknown attachment/);
  const past = new Date(Date.now() - 8 * DAY);
  await utimes(path.join(root, "analyst-a", old), past, past);
  await writeFile(path.join(root, "analyst-a", "catatan.txt"), "not ours");
  await assert.rejects(mine.read(old), error => /7 days/.test(error.detail));
  await boxes.sweepAll();
  assert.deepEqual((await readdir(path.join(root, "analyst-a"))).sort(), ["catatan.txt", fresh].sort());

  const small = new AnalystInbox(path.join(root, "small"), Date.now, PDF.length);
  const first = (await small.save("a.pdf", PDF)).name, before = new Date(Date.now() - 60_000);
  await utimes(path.join(root, "small", first), before, before);
  const second = (await small.save("b.pdf", PDF)).name;
  assert.deepEqual(await readdir(path.join(root, "small")), [second]);
});

const member = 300, controller = 200, groupId = -500, bot = { id: 999, username: "analis_bot" };

async function group(t, download) {
  const inputs = [], sent = [], dir = await folder(t);
  let state = { offset: 0, paused: false, chats: {} };
  const api = { updates: async () => [], edit: async () => {}, remove: async () => {}, typing: async () => {}, answer: async () => {}, me: async () => bot,
    send: async (_id, text) => { sent.push(text); return { message_id: sent.length }; }, downloadFile: download ?? (async () => ({ bytes: PDF, filePath: "x" })) };
  const done = { status: "completed", finalMessage: { role: "assistant", content: [{ type: "text", text: "ok" }] } };
  const client = { createConversation: async () => ({ conversationId: "conv" }), run: async id => ({ runId: id, conversationId: "conv", revision: 1, ...done }),
    startRun: async (_id, body) => { inputs.push(body.input.content[0].text); return { runId: `run-${inputs.length}` }; }, async *events() {} };
  const gateway = await new TelegramGateway({ api, client, allowedChats: new Set([controller]), allowedUsers: new Set([controller]), maxAutoContinue: 0, log: () => {},
    openGroups: true, inbox: new AnalystInbox(dir), store: { load: async () => structuredClone(state), save: async value => { state = structuredClone(value); } },
    follow: { pollMs: 4, timeoutMs: 1000 } }).init();
  t.after(() => gateway.close());
  let id = 0;
  const post = async (from, extra) => {
    id++;
    await gateway.handle({ update_id: id, message: { message_id: id, from: { id: from, username: `u${from}` }, chat: { id: groupId, type: "supergroup", title: "Data" }, ...extra } });
    await delay(80);
  };
  await post(controller, { text: "/aktifkan" });
  return { inputs, sent, dir, post };
}
const mention = [{ type: "mention", offset: 0, length: bot.username.length + 1 }];
const asking = (text, extra) => ({ caption: `@${bot.username} ${text}`, caption_entities: mention, ...extra });
const doc = (file_name, extra = {}) => ({ document: { file_id: "d", file_name, ...extra } });

test("a member's file reaches the analyst by its inbox name, sent directly or by reply", async t => {
  const f = await group(t);
  await f.post(member, asking("cek ini", doc("Gaji\n]Juli.pdf")));
  const [name] = await readdir(f.dir);
  assert.equal(f.inputs.length, 1);
  assert.ok(f.inputs[0].includes(name) && f.inputs[0].includes("cek ini"));
  assert.ok(f.inputs[0].includes("Gaji_Juli.pdf"), "the original name cannot close the note");
  await f.post(member, { text: `@${bot.username} totalnya?`, entities: mention, reply_to_message: { message_id: 90, from: { id: 301 }, ...doc("b.pdf") } });
  assert.match(f.inputs[1], /lampiran-[0-9a-f]{16}\.pdf/);
});

test("a refused file still gets the question answered; an oversized or failed one is reported", async t => {
  const downloads = [], f = await group(t, async fileId => { downloads.push(fileId); throw new Error("boom"); });
  await f.post(member, asking("ini apa?", doc("alat.exe")));
  assert.equal(downloads.length, 0, "refused before download");
  assert.match(f.inputs[0], /tidak bisa dibuka: jenis file ini belum didukung/);
  assert.match(f.inputs[0], /ini apa\?/);
  await f.post(member, asking("besar", doc("a.pdf", { file_size: 30_000_000 })));
  await f.post(member, asking("gagal", doc("a.pdf")));
  assert.equal(f.inputs.length, 1);
  assert.ok(f.sent.some(text => /terlalu besar/.test(text)) && f.sent.some(text => /gagal diunduh/.test(text)));
  assert.deepEqual(await readdir(f.dir), []);
});

test("files are opened only in the sandbox: text through the reader, photos and pages as a preview", async () => {
  const requests = [], studio = new Studio(async request => { requests.push(request); return { exitCode: 0 }; });
  await studio.read("lampiran-1.xlsx", ZIP, { offset: 40, sheet: "Juli" });
  assert.equal(requests[0].run, true);
  assert.deepEqual(requests[0].files.map(file => file.name), ["main.py", "options.json", "in/lampiran-1.xlsx"]);
  assert.deepEqual(JSON.parse(requests[0].files[1].content), { name: "lampiran-1.xlsx", offset: 40, sheet: "Juli" });
  await studio.read("lampiran-2.webp", JPG, { offset: 0 });
  await studio.read("lampiran-3.pdf", PDF, { offset: 0, pages: [2, 3] });
  assert.deepEqual(requests.slice(1).map(({ run, look }) => ({ run, look })), [{ run: false, look: { file: "view.png", pages: [1] } }, { run: false, look: { file: "view.pdf", pages: [2, 3] } }]);
  assert.throws(() => studio.read("lampiran-4.csv", PDF, { offset: 0, pages: [1] }), error => /no pages/.test(error.detail));
});

test("a project keeps its attachments for later edits, and an expired one does not block it", async t => {
  const root = await folder(t), seen = [], available = new Set(["lampiran-1.pdf"]);
  const studio = new Studio(async request => { seen.push(request.files.map(file => file.name)); return { exitCode: 0, timedOut: false, log: "", problems: [], skipped: [], shown: [], files: [], preview: Buffer.alloc(0) }; });
  const sources = { query: async () => assert.fail("no query"), attachment: async name => { if (!available.has(name)) throw new Error(`gone ${name}`); return PDF; } };
  const design = extra => studio.design(root, { project: "p", files: [], edits: [], data: [], attachments: [], deliver: [], ...extra }, sources);
  await design({ files: [{ name: "main.py", content: "a = 1" }], attachments: ["lampiran-1.pdf"] });
  await design({ edits: [{ file: "main.py", find: "1", replace: "2" }] });
  assert.ok(seen.every(names => names.includes("in/lampiran-1.pdf")));
  available.clear();
  await design({ edits: [{ file: "main.py", find: "2", replace: "3" }] });
  assert.ok(!seen[2].includes("in/lampiran-1.pdf"));
  await assert.rejects(design({ attachments: ["lampiran-9.pdf"] }), /gone/);
});
