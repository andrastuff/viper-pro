import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { SecretBox } from '../src/auth/crypto.ts';
import { TelegramConnections } from '../src/channels/telegram/connections.ts';
import { BotSupervisor } from '../src/channels/telegram/supervisor.ts';
import { registerTelegramRoutes, TELEGRAM_BASE } from '../src/channels/telegram/routes.ts';
import { TelegramApiError } from '../src/channels/telegram/api.ts';

const TOKEN_A = '111111:' + 'a'.repeat(35), TOKEN_B = '222222:' + 'b'.repeat(35);
const BOTS = { [TOKEN_A]: { id: 111111, username: 'alice_viper_bot' }, [TOKEN_B]: { id: 222222, username: 'bob_viper_bot' } };

/** AuthStore stub: settings map + API tokens (issue / revoke by digest prefix) + sessions for two users. */
function memoryStore() {
  const map = new Map(), issued = [], revoked = [];
  const accounts = { vps_alice: { id: 'acc-alice', onboarded: true }, vps_bob: { id: 'acc-bob', onboarded: true }, vpt_alice: { id: 'acc-alice', onboarded: true } };
  return { map, issued, revoked,
    setting: async (key) => map.get(key) || null, saveSetting: async (key, value) => { map.set(key, value); },
    issue: async (accountId, kind, label) => { const token = `vpt_${accountId}_${issued.length}`; issued.push({ accountId, kind, label, token }); return { token, expiresAt: null }; },
    revokeApiToken: async (accountId, prefix) => { revoked.push({ accountId, prefix }); return 1; },
    identify: async (token) => accounts[token] ?? null };
}

/** Fake Telegram per bot token: a queue of updates, sent messages, getMe/deleteWebhook. */
function fakeTelegram() {
  const bots = new Map();
  const bot = (token) => bots.get(token) ?? bots.set(token, { queue: [], sent: [], webhookDeleted: false, fail: null }).get(token);
  return { bot,
    api: (token) => ({
      updates: async () => { const b = bot(token); if (b.fail) throw b.fail; const out = b.queue; b.queue = []; await new Promise(r => setTimeout(r, 2)); return out; },
      send: async (chatId, text, buttons) => { bot(token).sent.push({ chatId, text, buttons }); return { message_id: 1 }; },
      edit: async () => {}, answer: async () => {} }),
    admin: (token) => ({
      me: async () => { if (!BOTS[token]) throw new TelegramApiError('Unauthorized', 401); return BOTS[token]; },
      deleteWebhook: async () => { bot(token).webhookDeleted = true; } }) };
}

/** Engine client stub that records which Viper token (= which user) started each run. */
function fakeEngine() {
  const started = [];
  return { started, clientFor: (viperToken) => ({
    createConversation: async () => ({ conversationId: `conv-${viperToken}` }),
    startRun: async (conversationId, body) => { started.push({ viperToken, conversationId, text: body.input.content[0].text }); return { runId: `run-${started.length}` }; },
    run: async (runId) => ({ runId, status: 'completed', finalMessage: { role: 'assistant', content: [{ type: 'text', text: `selesai ${runId}` }] } }),
    cancel: async () => ({}), decideApproval: async () => ({}) }) };
}

async function setup() {
  const store = memoryStore(), telegram = fakeTelegram(), engine = fakeEngine(), logs = [];
  const connections = new TelegramConnections(store, new SecretBox('c'.repeat(64)));
  const supervisor = new BotSupervisor({ connections, apiFor: telegram.api, clientFor: engine.clientFor, maxAutoContinue: 2,
    follow: { pollMs: 1, sleep: async () => {} }, sleep: async () => {}, pollTimeoutSec: 0, log: e => logs.push(e) });
  const app = Fastify();
  registerTelegramRoutes(app, { store, connections, supervisor, adminFor: telegram.admin });
  const call = (token, method, url, payload) => app.inject({ method, url: TELEGRAM_BASE + url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
  return { store, telegram, engine, logs, connections, supervisor, app, call };
}
const until = async (check, ms = 2000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await check()) return; await new Promise(r => setTimeout(r, 5)); } throw new Error('timeout'); };
const message = (chatId, text, id, type = 'private') => ({ update_id: id, message: { message_id: id, chat: { id: chatId, type }, from: { id: chatId, username: `u${chatId}` }, text } });

test('two users connect their own bots; each chat runs only as its own account', async (t) => {
  const s = await setup(); t.after(() => s.supervisor.stopAll());
  assert.equal((await s.call('vps_alice', 'PUT', '', { botToken: TOKEN_A })).json().bot.username, 'alice_viper_bot');
  assert.equal((await s.call('vps_bob', 'PUT', '', { botToken: TOKEN_B })).json().bot.username, 'bob_viper_bot');
  assert.ok(s.telegram.bot(TOKEN_A).webhookDeleted, 'webhook removed so polling works');
  assert.deepEqual(s.store.issued.map(i => [i.accountId, i.label]), [['acc-alice', 'Telegram (otomatis)'], ['acc-bob', 'Telegram (otomatis)']]);

  const pairA = (await s.call('vps_alice', 'POST', '/pair')).json();
  assert.match(pairA.link, /^https:\/\/t\.me\/alice_viper_bot\?start=/);
  const pairB = (await s.call('vps_bob', 'POST', '/pair')).json();

  // Bob's code does not work on Alice's bot; a stranger without a code is refused.
  s.telegram.bot(TOKEN_A).queue.push(message(900, `/start ${pairB.code}`, 1), message(901, 'halo', 2));
  await until(() => s.telegram.bot(TOKEN_A).sent.length >= 2);
  assert.ok(s.telegram.bot(TOKEN_A).sent.every(m => /belum terhubung/.test(m.text)));

  s.telegram.bot(TOKEN_A).queue.push(message(500, `/start ${pairA.code}`, 3));
  s.telegram.bot(TOKEN_B).queue.push(message(600, `/start ${pairB.code}`, 1));
  await until(async () => (await s.connections.get('acc-alice'))?.chat && (await s.connections.get('acc-bob'))?.chat);

  s.telegram.bot(TOKEN_A).queue.push(message(500, 'laporan alice', 4));
  s.telegram.bot(TOKEN_B).queue.push(message(600, 'laporan bob', 2));
  await until(() => s.engine.started.length === 2);
  const byText = Object.fromEntries(s.engine.started.map(r => [r.text, r.viperToken]));
  assert.equal(byText['laporan alice'], 'vpt_acc-alice_0');
  assert.equal(byText['laporan bob'], 'vpt_acc-bob_1');
  await until(() => s.telegram.bot(TOKEN_A).sent.some(m => /^selesai/.test(m.text)));

  const view = (await s.call('vps_alice', 'GET', '')).json();
  assert.equal(view.chat.username, 'u500'); assert.equal(view.state, 'running');
  assert.ok(!JSON.stringify(view).includes(TOKEN_A) && !JSON.stringify(view).includes('vpt_'), 'no secrets in the status');
});

test('a paired account refuses a second chat, codes work once, pairing codes are ignored in groups', async (t) => {
  const s = await setup(); t.after(() => s.supervisor.stopAll());
  await s.call('vps_alice', 'PUT', '', { botToken: TOKEN_A });
  const { code } = (await s.call('vps_alice', 'POST', '/pair')).json();
  s.telegram.bot(TOKEN_A).queue.push(message(-100, `/start ${code}`, 1, 'group'), message(500, `/start ${code}`, 2), message(501, `/start ${code}`, 3));
  await until(() => s.telegram.bot(TOKEN_A).sent.length >= 2);
  const sent = s.telegram.bot(TOKEN_A).sent;
  // The group message is dropped silently: an unregistered group never pairs and never gets a reply.
  assert.match(sent[0].text, /Terhubung/);
  assert.match(sent[1].text, /belum terhubung/);
  assert.ok(sent.every(m => m.chatId !== -100), 'nothing was sent to the group');
  assert.equal((await s.connections.get('acc-alice')).chat.id, 500);
});

test('the same bot cannot be connected by two accounts; bad tokens are explained', async (t) => {
  const s = await setup(); t.after(() => s.supervisor.stopAll());
  await s.call('vps_alice', 'PUT', '', { botToken: TOKEN_A });
  const taken = await s.call('vps_bob', 'PUT', '', { botToken: TOKEN_A });
  assert.equal(taken.statusCode, 400); assert.equal(taken.json().error.code, 'TELEGRAM_BOT_IN_USE');
  const unknown = await s.call('vps_bob', 'PUT', '', { botToken: '999999:' + 'z'.repeat(35) });
  assert.equal(unknown.json().error.code, 'TELEGRAM_REJECTED'); assert.match(unknown.json().error.message, /BotFather/);
  const malformed = await s.call('vps_bob', 'PUT', '', { botToken: 'abc' });
  assert.equal(malformed.json().error.code, 'INVALID_INPUT');
});

test('only a browser session may change the connection; API tokens may read', async (t) => {
  const s = await setup(); t.after(() => s.supervisor.stopAll());
  assert.equal((await s.call('vpt_alice', 'PUT', '', { botToken: TOKEN_A })).statusCode, 403);
  assert.equal((await s.call('vpt_alice', 'GET', '')).statusCode, 200);
  assert.equal((await s.call('nobody', 'GET', '')).statusCode, 401);
});

test('pause, resume, test message and disconnect (revokes the internal token)', async (t) => {
  const s = await setup(); t.after(() => s.supervisor.stopAll());
  await s.call('vps_alice', 'PUT', '', { botToken: TOKEN_A });
  assert.equal((await s.call('vps_alice', 'POST', '/test')).json().error.code, 'TELEGRAM_NOT_PAIRED');
  const { code } = (await s.call('vps_alice', 'POST', '/pair')).json();
  s.telegram.bot(TOKEN_A).queue.push(message(500, `/start ${code}`, 1));
  await until(async () => (await s.connections.get('acc-alice'))?.chat);
  assert.equal((await s.call('vps_alice', 'POST', '/test')).json().sent, true);
  assert.equal((await s.call('vps_alice', 'POST', '/pause')).json().paused, true);
  s.telegram.bot(TOKEN_A).queue.push(message(500, 'kerjakan', 2));
  await until(() => s.telegram.bot(TOKEN_A).sent.some(m => /dijeda/.test(m.text)));
  assert.equal(s.engine.started.length, 0);
  assert.equal((await s.call('vps_alice', 'POST', '/resume')).json().paused, false);
  const after = (await s.call('vps_alice', 'DELETE', '')).json();
  assert.equal(after.connected, false);
  assert.equal(s.store.revoked[0].accountId, 'acc-alice');
  assert.equal(await s.connections.get('acc-alice'), null);
  assert.deepEqual(await s.connections.accounts(), []);
  // The bot is free again for another account.
  assert.equal((await s.call('vps_bob', 'PUT', '', { botToken: TOKEN_A })).statusCode, 200);
});

test('a revoked bot token stops its loop and is reported; other bots keep running', async (t) => {
  const s = await setup(); t.after(() => s.supervisor.stopAll());
  await s.call('vps_alice', 'PUT', '', { botToken: TOKEN_A });
  await s.call('vps_bob', 'PUT', '', { botToken: TOKEN_B });
  s.telegram.bot(TOKEN_A).fail = new TelegramApiError('Unauthorized', 401);
  await until(() => s.supervisor.status('acc-alice').state === 'token_revoked');
  assert.equal(s.supervisor.status('acc-bob').state, 'running');
  assert.equal((await s.call('vps_alice', 'GET', '')).json().state, 'token_revoked');
});

test('startAll resumes every connected bot after a restart, keeping the pairing', async (t) => {
  const s = await setup();
  await s.call('vps_alice', 'PUT', '', { botToken: TOKEN_A });
  const { code } = (await s.call('vps_alice', 'POST', '/pair')).json();
  s.telegram.bot(TOKEN_A).queue.push(message(500, `/start ${code}`, 1));
  await until(async () => (await s.connections.get('acc-alice'))?.chat);
  await s.supervisor.stopAll();
  const restarted = new BotSupervisor({ connections: s.connections, apiFor: s.telegram.api, clientFor: s.engine.clientFor, maxAutoContinue: 2,
    follow: { pollMs: 1, sleep: async () => {} }, sleep: async () => {}, pollTimeoutSec: 0, log: () => {} });
  t.after(() => restarted.stopAll());
  await restarted.startAll();
  s.telegram.bot(TOKEN_A).queue.push(message(500, 'setelah restart', 2));
  await until(() => s.engine.started.some(r => r.text === 'setelah restart'));
});
