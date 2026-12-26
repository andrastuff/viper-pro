import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { TelegramGateway } from '../src/channels/telegram/gateway.ts';
import { GatewayStateStore } from '../src/channels/telegram/state.ts';
import { chunks, parseCallback, approvalText } from '../src/channels/telegram/format.ts';
import { richChunks } from '../src/channels/telegram/markdown.ts';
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
      const steps = runs.get(runId); const step = steps[0]?.status !== 'waiting_for_approval' && steps.length > 1 ? steps.shift() : steps[0];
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
    decideApproval: async (id, body) => { decisions.push({ id, ...body }); runs.get(body.proposal.runId).shift(); return {}; } };
}

async function gateway(scripts, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-tg-'));
  const api = fakeApi(), client = Object.assign(fakeClient(scripts), options.client ?? {}), logs = [];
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
    assert.equal(api.sent.at(-1).text, item.text.replaceAll('**', '')); // **lanjut** is sent as a bold entity, not literal asterisks
  }
  assert.deepEqual(client.eventReads.map(read => read.runId), ['run-2', 'run-3', 'run-4']);
});

test('approvals arrive as buttons; accepting decides with the engine revision and resumes following', async () => {
  const approval = { approvalId: 'appr-1', revision: 3, status: 'pending', expiresAt: Date.now() + 60000, arguments: { command: 'git push', token: 'secret' },
    proposal: { runId: 'run-1', toolCallId: 'c1', tool: { name: 'os_shell_exec', connectionId: 'conn-os-u', serverId: 'server-os', definitionVersion: '1' }, argumentsDigest: 'd' } };
  const { gw, api, client } = await gateway([[{ status: 'waiting_for_approval', approvals: [approval] }, { status: 'completed', text: 'Sudah di-push.' }]]);
  await gw.handle(text(OWNER, 'push')); await gw.idle();
  const card = api.sent.at(-1);
  assert.match(card.text, /os_shell_exec/); assert.ok(!card.text.includes('secret'), 'secret argument redacted');
  assert.equal(card.buttons[0][0].callback_data, 'ok:appr-1');
  await gw.handle({ update_id: 5, callback_query: { id: 'cb', from: { id: OWNER }, data: 'ok:appr-1', message: { message_id: api.sent.length, chat: { id: OWNER }, text: card.text } } });
  await gw.idle();
  assert.deepEqual(client.decisions[0], { id: 'appr-1', expectedRevision: 3, proposal: approval.proposal, decision: 'accept' });
  assert.match(card.text, /^🔐 Izin diperlukan: git push \/ ubah riwayat\n💻 Jalankan perintah\n   git push\n/, 'readable card, not raw JSON');
  assert.ok(!card.text.includes('{'), 'no JSON braces on the card');
  assert.match(api.edits[0].text, /^✅ Disetujui\n💻 Jalankan perintah\n   git push\n[\s\S]*\(os_shell_exec\)$/, 'decided card keeps what was approved');
  assert.ok(!api.edits[0].text.includes('secret'), 'kept record stays redacted');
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

const pendingApproval = (id, command) => ({ approvalId: id, revision: 1, status: 'pending', expiresAt: Date.now() + 60000, arguments: { command },
  proposal: { runId: 'run-1', toolCallId: id, tool: { name: 'os_shell_exec', connectionId: 'x', serverId: 'y', definitionVersion: '1' }, argumentsDigest: id } });

test('several approvals carry "Setujui semua", which accepts each at its revision and keeps every record', async () => {
  const both = [pendingApproval('a-1', 'echo satu'), pendingApproval('a-2', 'echo dua')];
  const { gw, api, client } = await gateway([[{ status: 'waiting_for_approval', approvals: both }, { status: 'waiting_for_approval', approvals: both },
    { status: 'completed', text: 'Dua perintah selesai.' }]]);
  await gw.handle(text(OWNER, 'jalankan dua')); await gw.idle();
  const cards = api.sent.filter(m => m.text.startsWith('🔐'));
  assert.equal(cards.length, 2);
  for (const card of cards) assert.equal(card.buttons.flat().find(b => b.callback_data.startsWith('al:'))?.text, '✅ Setujui semua (2)');
  const first = api.sent.indexOf(cards[0]) + 1;
  await gw.handle({ update_id: 9, callback_query: { id: 'cb', from: { id: OWNER }, data: 'al:a-1', message: { message_id: first, chat: { id: OWNER }, text: cards[0].text } } });
  await gw.idle();
  assert.deepEqual(client.decisions.map(d => [d.id, d.decision, d.expectedRevision]), [['a-1', 'accept', 1], ['a-2', 'accept', 1]]);
  const closed = api.edits.filter(e => e.text.startsWith('✅ Disetujui (semua: 2)'));
  assert.equal(closed.length, 2, 'both cards keep a record');
  assert.ok(closed.some(e => e.text.includes('echo dua')));
  assert.equal(api.sent.at(-1).text, 'Dua perintah selesai.');
});

test('/jadwal lists pending follow-ups and a button cancels one, editing the list in place', async () => {
  let items = [{ id: '0ec6d6c8-c2fc-486e-b148-7bc87e9779ed', dueAt: '2026-12-13T07:10:43.687Z', prompt: 'Demo live UI Telegram\nsetelah restart' }];
  const cancelled = [];
  const followups = { pending: async () => items, cancel: async id => { cancelled.push(id); items = []; return { ok: true }; } };
  const { gw, api } = await gateway([], { client: { followups } });
  await gw.handle(text(OWNER, '/jadwal'));
  const list = api.sent.at(-1);
  assert.match(list.text, /^⏰ Lanjutan terjadwal \(1\):\n1\. 🕒 .+ · Demo live UI Telegram setelah restart$/);
  assert.equal(list.buttons[0][0].callback_data, 'jdc:0ec6d6c8-c2fc-486e-b148-7bc87e9779ed');
  await gw.handle({ update_id: 3, callback_query: { id: 'cb', from: { id: OWNER }, data: list.buttons[0][0].callback_data, message: { message_id: api.sent.length, chat: { id: OWNER }, text: list.text } } });
  assert.deepEqual(cancelled, ['0ec6d6c8-c2fc-486e-b148-7bc87e9779ed']);
  assert.equal(api.answers.at(-1).text, 'Jadwal dibatalkan.');
  assert.match(api.edits.at(-1).text, /^✅ Jadwal dibatalkan\.\n\n⏰ Tidak ada lanjutan terjadwal\.$/);
});

test('/model shows where each API key comes from and switches between .env and the saved key', async () => {
  const catalog = { current: { provider: 'qwen', model: 'qwen-max' }, providers: [
    { id: 'qwen', name: 'Qwen', enabled: true, models: [{ id: 'qwen-max', name: 'Qwen Max' }] },
    { id: 'anthropic', name: 'Anthropic', enabled: true, models: [{ id: 'claude', name: 'Claude' }] }] };
  let keys = { qwen: { active: 'environment', hasEnv: true, hasSaved: true, envHint: '…ab12', savedHint: '…cd34' },
    anthropic: { active: 'saved', hasEnv: false, hasSaved: true, savedHint: '…zz99' } };
  const switched = [];
  const models = { catalog: async () => catalog, select: async () => ({ ok: true }), keySources: async () => keys,
    selectKeySource: async (provider, source) => { switched.push([provider, source]); keys = { ...keys, qwen: { ...keys.qwen, active: source } }; return { ok: true }; } };
  const { gw, api } = await gateway([], { client: { models } });
  await gw.handle(text(OWNER, '/model'));
  const menu = api.sent.at(-1);
  assert.equal(menu.buttons[0][0].text, '✅ Qwen (1) · 🔑 .env ⇄');
  assert.equal(menu.buttons[1][0].text, 'Anthropic (1) · 🔑 tersimpan');
  const tap = (data, id) => gw.handle({ update_id: id, callback_query: { id: `cb${id}`, from: { id: OWNER }, data, message: { message_id: api.sent.length, chat: { id: OWNER } } } });
  await tap('mdp:0', 2);
  const page = api.sent.at(-1);
  assert.match(page.text, /🔑 Kunci: \.env server …ab12/);
  assert.deepEqual(page.buttons.at(-1).map(b => [b.text, b.callback_data]), [['✅ .env …ab12', 'mdk:0:e'], ['Tersimpan …cd34', 'mdk:0:s']]);
  await tap('mdk:0:e', 3);
  assert.equal(api.answers.at(-1).text, 'Sumber ini sudah aktif.');
  await tap('mdk:0:s', 4);
  assert.deepEqual(switched, [['qwen', 'saved']]);
  assert.ok(api.sent.some(m => m.text.startsWith('🔑 Kunci Qwen diganti ke API key tersimpan (Web).')));
  assert.match(api.sent.at(-1).text, /🔑 Kunci: API key tersimpan \(Web\) …cd34/);
  await tap('mdp:1', 5);
  assert.ok(!api.sent.at(-1).buttons.flat().some(b => b.callback_data.startsWith('mdk:')), 'one source only: no switch buttons');
});

test('/model offers Claude Pro as a third key source next to .env and the saved key', async () => {
  const catalog = { current: { provider: 'anthropic', model: 'claude-sonnet-5-5' }, providers: [
    { id: 'anthropic', name: 'Anthropic Claude', enabled: true, models: [{ id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' }] }] };
  // Claude Pro active: three sources exist, the subscription one is ticked.
  let keys = { anthropic: { active: 'oauth', hasEnv: true, hasSaved: true, hasOauth: true, envHint: '…ab12', savedHint: '…cd34' } };
  const switched = [];
  const models = { catalog: async () => catalog, select: async () => ({ ok: true }), keySources: async () => keys,
    selectKeySource: async (provider, source) => { switched.push([provider, source]); keys = { ...keys, anthropic: { ...keys.anthropic, active: source } }; return { ok: true }; } };
  const { gw, api } = await gateway([], { client: { models } });
  await gw.handle(text(OWNER, '/model'));
  assert.equal(api.sent.at(-1).buttons[0][0].text, '✅ Anthropic Claude (1) · 🔑 Claude Pro ⇄');
  const tap = (data, id) => gw.handle({ update_id: id, callback_query: { id: `cb${id}`, from: { id: OWNER }, data, message: { message_id: api.sent.length, chat: { id: OWNER } } } });
  await tap('mdp:0', 2);
  const page = api.sent.at(-1);
  assert.deepEqual(page.buttons.at(-1).map(b => [b.text, b.callback_data]),
    [['.env …ab12', 'mdk:0:e'], ['Tersimpan …cd34', 'mdk:0:s'], ['✅ Claude Pro', 'mdk:0:o']]);
  // Switching back to the subscription is its own source, not an API key.
  await tap('mdk:0:o', 3);
  assert.equal(api.answers.at(-1).text, 'Sumber ini sudah aktif.');
  await tap('mdk:0:s', 4);
  assert.deepEqual(switched, [['anthropic', 'saved']]);
  await tap('mdk:0:o', 5);
  assert.deepEqual(switched, [['anthropic', 'saved'], ['anthropic', 'oauth']]);
});

test('/model shows no Claude Pro button when the subscription is not connected', async () => {
  const catalog = { current: { provider: 'anthropic', model: 'claude-sonnet-5-5' }, providers: [
    { id: 'anthropic', name: 'Anthropic Claude', enabled: true, models: [{ id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' }] }] };
  const keys = { anthropic: { active: 'environment', hasEnv: true, hasSaved: true, hasOauth: false, envHint: '…ab12', savedHint: '…cd34' } };
  const models = { catalog: async () => catalog, select: async () => ({ ok: true }), keySources: async () => keys,
    selectKeySource: async () => ({ ok: true }) };
  const { gw, api } = await gateway([], { client: { models } });
  await gw.handle(text(OWNER, '/model'));
  const tap = (data, id) => gw.handle({ update_id: id, callback_query: { id: `cb${id}`, from: { id: OWNER }, data, message: { message_id: api.sent.length, chat: { id: OWNER } } } });
  await tap('mdp:0', 2);
  const datas = api.sent.at(-1).buttons.at(-1).map(b => b.callback_data);
  assert.deepEqual(datas, ['mdk:0:e', 'mdk:0:s'], 'no oauth button without a connected subscription');
});

test('a question leaked as JSON text becomes a question with buttons, never raw JSON', async () => {
  const leaked = 'Restart\n\nKetiga fitur sudah dikerjakan.{"allowFreeText":true,"context":"Restart via {tool} resmi.","header":"Restart","kind":"viper_ask_user_v1","multiSelect":false,'
    + '"options":[{"description":"Core restart ~10 detik","id":"restart","label":"Ya, restart sekarang","recommended":true},{"id":"later","label":"Nanti saja"}],'
    + '"question":"Restart core sekarang?"}';
  const { gw, api, client } = await gateway([[{ status: 'completed', text: leaked }], [{ status: 'completed', text: 'Restart dijadwalkan.' }]]);
  await gw.handle(text(OWNER, 'kerjakan')); await gw.idle();
  assert.ok(!api.sent.some(m => m.text.includes('viper_ask_user_v1') || m.text.includes('"options"')), 'no raw JSON reaches the chat');
  assert.ok(api.sent.some(m => m.text.includes('Ketiga fitur sudah dikerjakan.')));
  const card = api.sent.at(-1);
  assert.equal(card.text, '❓ Restart core sekarang?\n1. Ya, restart sekarang — Core restart ~10 detik\n2. Nanti saja\nPilih dengan tombol, atau ketik jawaban Anda.');
  assert.deepEqual(card.buttons.map(row => row[0].callback_data), ['lq:0', 'lq:1']);
  await gw.handle({ update_id: 5, callback_query: { id: 'cbq', from: { id: OWNER }, data: 'lq:0', message: { message_id: api.sent.length, chat: { id: OWNER }, text: card.text } } });
  await gw.idle();
  assert.equal(client.started.at(-1).text, 'Ya, restart sekarang');
  assert.match(api.edits.at(-1).text, /✔️ Dipilih: Ya, restart sekarang$/);
  await gw.handle({ update_id: 6, callback_query: { id: 'cbq2', from: { id: OWNER }, data: 'lq:1', message: { message_id: api.sent.length, chat: { id: OWNER } } } });
  assert.equal(client.started.length, 2, 'a second tap does nothing');
});

test('a broken leaked question is hidden instead of shown raw', async () => {
  const { gw, api } = await gateway([[{ status: 'completed', text: 'Selesai.\n{"kind":"viper_ask_user_v1","question":"Lanjut?","options":[{"id":"a"' }]]);
  await gw.handle(text(OWNER, 'cek')); await gw.idle();
  assert.equal(api.sent.at(-1).text, 'Selesai.');
  assert.ok(!api.sent.some(m => m.text.includes('viper_ask_user_v1')));
});

// A rendered part over Telegram's 4096 cap was rejected with "message is too long" and retried for hours.
test('every rendered part stays under Telegram\'s cap, even when tables pad the text', () => {
  const table = '| Modul | Bukti | Penilaian |\n|---|---|---|\n' +
    Array.from({ length: 40 }, (_, i) => `| \`modul-panjang-${i}\` dengan catatan | bukti ${i} yang panjang sekali | aman |`).join('\n');
  const markdown = `## Ringkasan\n\n${table}\n\n${'Kalimat penjelas yang cukup panjang. '.repeat(80)}\n\n${table}`;
  assert.ok(markdown.length > 4000, 'fixture is long enough to split');
  const parts = richChunks(markdown);
  assert.ok(parts.length > 1, 'long markdown is split');
  for (const [index, part] of parts.entries()) assert.ok(part.text.length < 4096, `part ${index} is ${part.text.length} chars`);
  const joined = parts.map(part => part.text).join('');
  assert.match(joined, /Ringkasan/);
  assert.match(joined, /modul-panjang-0/);
});

test('a single unbreakable line is hard-cut instead of sent over the cap', () => {
  const parts = richChunks('x'.repeat(20000));
  assert.ok(parts.length >= 5);
  for (const part of parts) assert.ok(part.text.length < 4096);
  assert.equal(parts.map(part => part.text).join('').length, 20000, 'no text is lost');
});
