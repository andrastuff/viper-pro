import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { migrateDatabase, openSqliteDatabase } from 'viper-engine';
import { deliverRun } from '../src/channels/telegram/delivery.ts';
import { readRunDiagnosis } from '../src/usage/run-diagnosis.ts';
import { seedDiagnosisRun } from './fixtures/run-diagnosis-ledger.mjs';

// 2026-12-30: 293 of 357 partial runs had a final answer (`tool_failures`), yet looked the same as runs that were cut off.
const RUN = 'run-partial';

/** Last text of the Telegram status line after a run ended. */
async function telegramStatus(reason, answer = 'Sudah saya cek.', status = 'partial') {
  const texts = [];
  const client = {
    run: async () => ({ runId: RUN, conversationId: 'c', status, lastEventSequence: 3, finalMessage: answer ? { content: [{ type: 'text', text: answer }] } : undefined }),
    async *events() { yield { event: { sequence: 3, type: `run.${status}`, payload: { status, revision: 3, reason, ...(answer ? { finalMessageId: 'm' } : {}) } } }; },
  };
  const api = { send: async (_c, text) => { texts.push(['send', text]); return { message_id: 7 }; }, edit: async (_c, _m, text) => { texts.push(['edit', text]); return true; },
    remove: async () => { throw new Error('keep the status line'); }, typing: async () => undefined, draft: async () => undefined };
  // The run ends only after the status line exists, otherwise there is nothing to label.
  const started = Date.now(), run = client.run;
  client.run = async () => Date.now() - started < 120 ? { runId: RUN, conversationId: 'c', status: 'running', lastEventSequence: 1 } : run();
  await deliverRun({ client, api, chat: { activeRunId: RUN }, chatId: 1, runId: RUN, signal: AbortSignal.timeout(5000), follow: { pollMs: 10 },
    activity: { delayMs: 5, statusDelayMs: 5 }, showActivity: true, maxAutoContinue: 0,
    approvals: { auto: async () => false, closeCards: async () => undefined }, questions: { close: async () => undefined },
    persist: async () => undefined, notify: async () => undefined, markDelivered: () => undefined, forgetNotice: () => undefined });
  return texts;
}

test('telegram names why a run is partial and keeps the answer as it is', { timeout: 30000 }, async () => {
  const cases = [
    [{ code: 'INVALID_STATE', message: 'x' }, '🟡 Dijawab · ada langkah gagal'], ['tool_failures', '🟡 Dijawab · ada langkah gagal'],
    [{ code: 'OUTCOME_UNKNOWN', message: 'x' }, '🟠 Hasil belum pasti'], ['unknown_outcome', '🟠 Hasil belum pasti'],
    [{ code: 'BUDGET_EXCEEDED', message: 'x', limit: 'token_limit' }, '⏸ Terhenti di batas'], ['step_limit', '⏸ Terhenti di batas'],
    [{ code: 'SOMETHING_NEW' }, '🟡 Selesai sebagian'], [undefined, '🟡 Selesai sebagian'],
  ];
  for (const [reason, label] of cases) {
    const texts = (await telegramStatus(reason)).map(([, text]) => text);
    assert.ok(texts.includes(label), `${JSON.stringify(reason)} -> ${JSON.stringify(texts)}`);
    if (typeof reason === 'object' && reason.code !== 'BUDGET_EXCEEDED') assert.ok(texts.includes('Sudah saya cek.'), 'the answer is not changed');
  }
});

test('telegram never says a run was answered without an answer, and completed stays completed', { timeout: 30000 }, async () => {
  const empty = (await telegramStatus({ code: 'INVALID_STATE' }, '')).map(([, text]) => text);
  assert.ok(empty.includes('🟡 Selesai sebagian'), JSON.stringify(empty));
  assert.ok(!empty.some(text => text.includes('Dijawab')));
  const unsure = (await telegramStatus({ code: 'OUTCOME_UNKNOWN' }, '')).map(([, text]) => text);
  assert.ok(unsure.some(text => /belum selesai: .*belum pasti/.test(text)), 'words, not a raw code: ' + JSON.stringify(unsure));
  assert.ok((await telegramStatus(undefined, 'Beres.', 'completed')).some(([, text]) => text === '✅ Selesai'));
});

const scope = { actorId: 'alice', appId: 'viper', tenantId: 'tenant' }, owner = ['alice', 'viper', 'tenant'];
async function ledger(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-partial-outcome-'));
  const db = await openSqliteDatabase({ engine: path.join(dir, 'engine.db'), pro: path.join(dir, 'pro.db') });
  t.after(async () => { await db.end(); await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  await migrateDatabase(db);
  const seed = async (id, status, reason, statuses = []) => {
    const { chat } = await seedDiagnosisRun(db, { trace: id, status, wallMs: 900, approvals: [], model: [{ startMs: 10, endMs: 80, outcome: 'succeeded', inputTokens: 5 }],
      attempts: statuses.map(([tool, state], i) => ({ startMs: 100 + i, endMs: 200 + i, status: state, tool })) });
    if (reason !== undefined) await db.query(`INSERT INTO viper_engine.run_events (run_id,sequence,event_id,actor_id,app_id,tenant_key,conversation_id,type,occurred_at_ms,payload)
      VALUES ($1,1,$2,$3,$4,$5,$6,$7,1900,$8)`, [id, `${id}-event`, ...owner, chat, `run.${status}`, JSON.stringify({ reason, revision: 2 })]);
    return readRunDiagnosis(db, scope, id);
  };
  return seed;
}

test('diagnosis explains a partial run and names the steps that failed, never their input', async t => {
  const seed = await ledger(t);
  const answered = await seed('a', 'partial', 'tool_failures', [['os_shell_exec', 'failed'], ['os_shell_exec', 'failed'], ['os_file_read', 'succeeded'], ['python_execute', 'failed']]);
  assert.equal(answered.status, 'partial', 'the stored status does not change');
  assert.equal(answered.partialKind, 'answered');
  assert.deepEqual(answered.unsettledSteps, [{ tool: 'os_shell_exec', failed: 2, unconfirmed: 0 }, { tool: 'python_execute', failed: 1, unconfirmed: 0 }]);
  const unsure = await seed('b', 'partial', 'unknown_outcome', [['python_execute', 'unknown']]);
  assert.equal(unsure.partialKind, 'unconfirmed');
  assert.deepEqual(unsure.unsettledSteps, [{ tool: 'python_execute', failed: 0, unconfirmed: 1 }]);
  for (const [id, reason] of [['c', 'step_limit'], ['d', 'token_limit'], ['e', 'token_budget_closing'], ['f', 'deadline_exceeded']]) assert.equal((await seed(id, 'partial', reason)).partialKind, 'limit', reason);
  for (const [id, reason] of [['g', undefined], ['h', 'something_new']]) assert.equal((await seed(id, 'partial', reason)).partialKind, null, String(reason));
  const done = await seed('i', 'completed', 'recovered_tool_failures', [['os_shell_exec', 'failed']]);
  assert.equal(done.partialKind, null); assert.deepEqual(done.unsettledSteps, [], 'a completed run raises no doubt');
});
