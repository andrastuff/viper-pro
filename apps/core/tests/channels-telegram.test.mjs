import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { TelegramGateway } from '../src/channels/telegram/gateway.ts';
import { GatewayStateStore } from '../src/channels/telegram/state.ts';
import { chunks, parseCallback, approvalText } from '../src/channels/telegram/format.ts';
import { continueDecision, parseAutoContinue } from '../src/channels/continue.ts';
import { parseTelegramConfig } from '../src/channels/telegram/main.ts';
import { TelegramApi } from '../src/channels/telegram/api.ts';

const LIMIT = 'Pekerjaan dihentikan karena mencapai batas jumlah langkah untuk mode ini. Ketik **lanjut** untuk melanjutkan.';
const BUDGET_STOP = { code: 'BUDGET_EXCEEDED', limit: 'token_limit' };
const OWNER = 111, STRANGER = 999;

function fakeApi() {
  const sent = [], answers = [], edits = [];
  let queue = [];
  return { sent, answers, edits, push: (...updates) => { queue.push(...updates); },
    updates: async () => { const out = queue; queue = []; return out; },
    send: async (chatId, text, buttons) => { sent.push({ chatId, text, buttons }); return { message_id: sent.length }; },
    edit: async (chatId, messageId, text) => { edits.push({ chatId, messageId, text }); },
    answer: async (id, text) => { answers.push({ id, text }); } };
}

/** Engine client stub: each startRun pops the next scripted sequence of snapshots. */
function fakeClient(scripts) {
  const runs = new Map(), started = [], cancelled = [], decisions = [], eventReads = [];
  let n = 0;
  return { started, cancelled, decisions, eventReads,
    createConversation: async () => ({ conversationId: 'conv-1' }),
    startRun: async (conversationId, body, key) => {
      const runId = `run-${++n}`; started.push({ conversationId, text: body.input.content[0].text, key });
      runs.set(runId, [...(scripts.shift() ?? [{ status: 'completed', text: 'ok' }])]); return { runId, status: 'queued' };
    },
    run: async (runId) => {
      const steps = runs.get(runId); const step = steps.length > 1 ? steps.shift() : steps[0];
      return { runId, status: step.status, pendingApprovals: step.approvals, eventCursor: step.cursor, lastEventSequence: 2,
        finalMessage: step.text === undefined ? undefined : { role: 'assistant', content: [{ type: 'text', text: step.text }] } };
    },
    async *events(runId, { cursor }) {
      eventReads.push({ runId, cursor });
      const step = runs.get(runId)[0];
      if (step.eventError) throw new Error('event stream unavailable');
      if (step.reason) yield { event: { type: `run.${step.status}`, sequence: 2, payload: {
        reason: step.reason, finalMessageId: step.noFinalMessage ? undefined : 'message-1',
      } } };
    },
    cancel: async (runId) => { cancelled.push(runId); runs.set(runId, [{ status: 'cancelled' }]); return {}; },
    decideApproval: async (id, body) => { decisions.push({ id, ...body }); return {}; } };
}

async function gateway(scripts, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-tg-'));
  const api = fakeApi(), client = fakeClient(scripts), logs = [];
  const gw = await new TelegramGateway({ api, client, store: new GatewayStateStore(path.join(dir, 'tg.json')), allowedChats: new Set([OWNER]),
    maxAutoContinue: options.max ?? 2, follow: { pollMs: 1, sleep: async () => {} }, log: e => logs.push(e) }).init();
  return { gw, api, client, logs, dir };
}
const text = (chatId, value, id = 1) => ({ update_id: id, message: { message_id: id, chat: { id: chatId }, text: value } });

test('strangers are refused and nothing reaches Viper', async () => {
  const { gw, api, client, logs } = await gateway([]);
  await gw.handle(text(STRANGER, 'hapus semua file'));
  assert.equal(client.started.length, 0);
  assert.match(api.sent[0].text, /Akses ditolak.*999/);
  assert.equal(logs[0].event, 'telegram_refused');
});

test('a prompt runs in one conversation and the answer comes back', async () => {
  const { gw, api, client } = await gateway([[{ status: 'running' }, { status: 'completed', text: 'Laporan selesai.' }]]);
  await gw.handle(text(OWNER, 'buat laporan', 7)); await gw.idle();
  assert.deepEqual(client.started[0], { conversationId: 'conv-1', text: 'buat laporan', key: `tg-${OWNER}-7` });
  assert.equal(api.sent.at(-1).text, 'Laporan selesai.');
});

test('confirmed limits continue up to the bound even without text in the snapshot', async () => {
  const partial = { status: 'partial', reason: BUDGET_STOP };
  const { gw, api, client } = await gateway([[{ status: 'running', cursor: 'before-terminal' }, partial], [partial], [partial]], { max: 2 });
  await gw.handle(text(OWNER, 'tugas panjang')); await gw.idle();
  assert.deepEqual(client.started.map(s => s.text), ['tugas panjang', 'lanjut', 'lanjut']);
  assert.deepEqual(client.eventReads[0], { runId: 'run-1', cursor: 'before-terminal' });
  assert.match(api.sent.at(-1).text, /Ketik "lanjut"/);
  // A new real request resets the counter.
  await gw.handle(text(OWNER, 'tugas baru', 2)); await gw.idle();
  assert.equal(client.started.at(-1).text, 'tugas baru');
});

test('quoted limit notices, unknown outcomes, and an unavailable event stream do not start another run', async () => {
  const cases = [
    { status: 'completed', text: LIMIT },
    { status: 'partial', text: LIMIT, reason: { code: 'OUTCOME_UNKNOWN' } },
    { status: 'partial', text: LIMIT, reason: BUDGET_STOP, noFinalMessage: true },
    { status: 'failed', text: LIMIT, eventError: true },
  ];
  const { gw, api, client } = await gateway(cases.map(item => [item]));
  for (const [index, item] of cases.entries()) {
    await gw.handle(text(OWNER, `periksa kasus ${index + 1}`, index + 1));
    await gw.idle();
    assert.equal(client.started.length, index + 1);
    assert.equal(api.sent.at(-1).text, item.text);
  }
  assert.deepEqual(client.eventReads.map(read => read.runId), ['run-2', 'run-3', 'run-4']);
});

test('approvals arrive as buttons; accepting decides with the engine revision and resumes following', async () => {
  const approval = { approvalId: 'appr-1', revision: 3, status: 'pending', expiresAt: Date.now() + 60000, arguments: { command: 'git push', token: 'secret' },
    proposal: { runId: 'run-1', toolCallId: 'c1', tool: { name: 'os_shell_exec', connectionId: 'x', serverId: 'y', definitionVersion: '1' }, argumentsDigest: 'd' } };
  const { gw, api, client } = await gateway([[{ status: 'waiting_for_approval', approvals: [approval] }, { status: 'completed', text: 'Sudah di-push.' }]]);
  await gw.handle(text(OWNER, 'push')); await gw.idle();
  const card = api.sent.at(-1);
  assert.match(card.text, /os_shell_exec/); assert.ok(!card.text.includes('secret'), 'secret argument redacted');
  assert.equal(card.buttons[0][0].callback_data, 'ok:appr-1');
  await gw.handle({ update_id: 5, callback_query: { id: 'cb', from: { id: OWNER }, data: 'ok:appr-1', message: { message_id: 9, chat: { id: OWNER }, text: card.text } } });
  await gw.idle();
  assert.deepEqual(client.decisions[0], { id: 'appr-1', expectedRevision: 3, proposal: approval.proposal, decision: 'accept' });
  assert.match(api.edits[0].text, /Disetujui/);
  assert.equal(api.sent.at(-1).text, 'Sudah di-push.');
});

test('approval buttons from another chat or unknown ids are refused', async () => {
  const { gw, api, client } = await gateway([]);
  await gw.handle({ update_id: 1, callback_query: { id: 'a', from: { id: STRANGER }, data: 'ok:x', message: { message_id: 1, chat: { id: STRANGER } } } });
  await gw.handle({ update_id: 2, callback_query: { id: 'b', from: { id: OWNER }, data: 'ok:unknown', message: { message_id: 1, chat: { id: OWNER } } } });
  assert.equal(client.decisions.length, 0);
  assert.match(api.answers[0].text, /ditolak/); assert.match(api.answers[1].text, /tidak dikenal/);
});

test('/stop cancels running work and pauses; prompts are refused until /resume', async () => {
  const { gw, api, client, dir } = await gateway([[{ status: 'running' }]]);
  const store = new GatewayStateStore(path.join(dir, 'tg.json'));
  const running = gw.handle(text(OWNER, 'kerja lama'));
  await running;
  await gw.handle(text(OWNER, '/stop', 2));
  assert.deepEqual(client.cancelled, ['run-1']);
  assert.equal((await store.load()).paused, true, 'kill switch persisted');
  await gw.idle();
  await gw.handle(text(OWNER, 'tugas lain', 3));
  assert.equal(client.started.length, 1);
  assert.match(api.sent.at(-1).text, /dijeda/);
  await gw.handle(text(OWNER, '/resume', 4));
  await gw.handle(text(OWNER, 'tugas lain', 5)); await gw.idle();
  assert.equal(client.started.length, 2);
});

test('overlapping pause and resume writes persist in order', async () => {
  let releaseFirst, notifyStarted;
  const holdFirst = new Promise(resolve => { releaseFirst = resolve; });
  const started = new Promise(resolve => { notifyStarted = resolve; });
  const writes = [];
  const store = {
    load: async () => ({ offset: 0, paused: false, chats: {} }),
    async save(state) {
      const paused = state.paused;
      if (paused) { notifyStarted(); await holdFirst; }
      writes.push(paused);
    },
  };
  const gw = await new TelegramGateway({ api: fakeApi(), client: fakeClient([]), store, allowedChats: new Set([OWNER]), maxAutoContinue: 2 }).init();
  const pausing = gw.setPaused(true);
  await started;
  const resuming = gw.setPaused(false);
  await new Promise(resolve => setImmediate(resolve));
  releaseFirst();
  await Promise.all([pausing, resuming]);
  assert.deepEqual(writes, [true, false]);
});

test('poll acknowledges updates before handling and persists the offset', async () => {
  const { gw, api, dir } = await gateway([]);
  api.push(text(STRANGER, 'hi', 41), text(STRANGER, 'hi', 42));
  await gw.poll(0);
  assert.equal((await new GatewayStateStore(path.join(dir, 'tg.json')).load()).offset, 43);
});

test('helpers: decisions, chunks, callbacks, config validation, token format', () => {
  assert.equal(continueDecision(true, 0, 3), 'continue'); assert.equal(continueDecision(true, 3, 3), 'exhausted');
  assert.equal(continueDecision(false, 0, 3), 'none'); assert.equal(parseAutoContinue(undefined), 3);
  assert.throws(() => parseAutoContinue('99'));
  const parts = chunks('a'.repeat(9000)); assert.equal(parts.length, 3); assert.ok(parts.every(p => p.length <= 4000));
  assert.deepEqual(parseCallback('no:abc'), { decision: 'reject', approvalId: 'abc' }); assert.equal(parseCallback('rm -rf'), undefined);
  assert.throws(() => parseTelegramConfig({ VIPER_TELEGRAM_BOT_TOKEN: 'x', VIPER_TELEGRAM_VIPER_TOKEN: 'vpt_x' }), /ALLOWED_CHAT_IDS/);
  assert.throws(() => parseTelegramConfig({ VIPER_TELEGRAM_BOT_TOKEN: 'x', VIPER_TELEGRAM_VIPER_TOKEN: 'abc', VIPER_TELEGRAM_ALLOWED_CHAT_IDS: '1' }), /vpt_/);
  const ok = parseTelegramConfig({ VIPER_TELEGRAM_BOT_TOKEN: '1:x', VIPER_TELEGRAM_VIPER_TOKEN: 'vpt_x', VIPER_TELEGRAM_ALLOWED_CHAT_IDS: '111, -100200' });
  assert.deepEqual([...ok.allowedChats], [111, -100200]);
  assert.throws(() => new TelegramApi('not-a-token'), /Invalid Telegram bot token/);
  assert.match(approvalText({ approvalId: 'a', revision: 1, status: 'pending', expiresAt: 0, arguments: { password: 'p' }, proposal: { tool: { name: 't' } } }), /\*\*\*/);
});

/** Like gateway(), with the optional /model, /usage and /schedules providers. */
async function gatewayWith(extra, scripts = []) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-tg-'));
  const api = fakeApi(), client = fakeClient(scripts);
  const gw = await new TelegramGateway({ api, client, store: new GatewayStateStore(path.join(dir, 'tg.json')), allowedChats: new Set([OWNER]),
    maxAutoContinue: 2, follow: { pollMs: 1, sleep: async () => {} }, log: () => {}, ...extra }).init();
  return { gw, api, client };
}
const last = (api) => api.sent.at(-1).text;

test('chat commands: /id, /status, unknown command help, and @bot / upper-case forms', async () => {
  const { gw, api } = await gatewayWith({});
  await gw.handle(text(OWNER, '/id', 1)); assert.equal(last(api), `Chat ID: ${OWNER}`);
  await gw.handle(text(OWNER, '/ID@viper_bot', 2)); assert.equal(last(api), `Chat ID: ${OWNER}`);
  await gw.handle(text(OWNER, '/status', 3)); assert.ok(last(api).length > 0);
  await gw.handle(text(OWNER, '/tidak-ada', 4)); assert.match(last(api), /\/stop/, 'help lists the commands');
});

test('chat commands: /model and /usage answer from their providers, or say they are unavailable, or report failures', async () => {
  const none = await gatewayWith({});
  await none.gw.handle(text(OWNER, '/model', 1)); assert.match(last(none.api), /belum tersedia/);
  await none.gw.handle(text(OWNER, '/usage', 2)); assert.match(last(none.api), /belum tersedia/);

  const seen = [];
  const ok = await gatewayWith({ model: async (arg) => { seen.push(arg); return `model: ${arg ?? 'saat ini'}`; }, usage: async () => 'pemakaian: 3 run' });
  await ok.gw.handle(text(OWNER, '/model', 1)); assert.equal(last(ok.api), 'model: saat ini');
  await ok.gw.handle(text(OWNER, '/model sonnet', 2)); assert.equal(last(ok.api), 'model: sonnet');
  assert.deepEqual(seen, [undefined, 'sonnet']);
  await ok.gw.handle(text(OWNER, '/usage', 3)); assert.equal(last(ok.api), 'pemakaian: 3 run');

  const broken = await gatewayWith({ model: async () => { throw new Error('x'); }, usage: async () => { throw new Error('x'); } });
  await broken.gw.handle(text(OWNER, '/model', 1)); assert.match(last(broken.api), /Gagal mengakses model/);
  await broken.gw.handle(text(OWNER, '/usage', 2)); assert.match(last(broken.api), /Gagal mengambil usage/);
});

test('chat commands: /schedules without a conversation, empty, and with items; /new starts a fresh conversation', async () => {
  const items = [{ dueAt: '2026-12-01T01:00:00Z', phase: 'pending', prompt: 'cek build' }];
  let list = [];
  const { gw, api, client } = await gatewayWith({ followups: async () => list });
  await gw.handle(text(OWNER, '/schedules', 1)); assert.match(last(api), /Belum ada jadwal\.$/, 'no conversation yet');
  await gw.handle(text(OWNER, 'halo', 2)); await gw.idle();
  await gw.handle(text(OWNER, '/schedules', 3)); assert.match(last(api), /Minta saja/);
  list = items;
  await gw.handle(text(OWNER, '/schedules', 4)); assert.match(last(api), /Jadwal aktif:\n• 2026-12-01T01:00:00Z \(pending\) — cek build/);
  await gw.handle(text(OWNER, '/new', 5)); assert.match(last(api), /Percakapan baru/);
  await gw.handle(text(OWNER, '/schedules', 6)); assert.match(last(api), /Belum ada jadwal\.$/, 'conversation was reset');
  assert.equal(client.started.length, 1);
});

test('chat commands: /retry repeats the last prompt, and refuses when there is none or work is running or paused', async () => {
  const { gw, api, client } = await gatewayWith({}, [[{ status: 'completed', text: 'satu' }], [{ status: 'completed', text: 'dua' }]]);
  await gw.handle(text(OWNER, '/retry', 1)); assert.match(last(api), /Belum ada pesan untuk diulang/);
  await gw.handle(text(OWNER, 'tugas A', 2)); await gw.idle();
  await gw.handle(text(OWNER, '/retry', 3)); await gw.idle();
  assert.deepEqual(client.started.map((s) => s.text), ['tugas A', 'tugas A']);
  await gw.handle(text(OWNER, '/stop', 4)); await gw.idle();
  await gw.handle(text(OWNER, '/retry', 5)); assert.match(last(api), /dijeda/);
});
