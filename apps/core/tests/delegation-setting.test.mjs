import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { createEngineHttpServer, migrateDatabase, openSqliteDatabase, parseId, scopeFromAuthenticatedIdentity } from 'viper-engine';
import { SqlAgentRunStore } from '../node_modules/viper-engine/dist/adapters/persistence/postgres/agent-store.js';
import { SQLITE_AGENTS } from '../node_modules/viper-engine/dist/adapters/persistence/sqlite/agent-store.js';
import { createProHttpOptions } from '../src/runtime/engine-options.js';

test('UI delegation preference reaches the real SQLite run and controls agent availability', async () => {
  const base = path.resolve('artifacts'); await fs.mkdir(base, { recursive: true });
  const dir = await fs.mkdtemp(path.join(base, 'delegation-'));
  const db = await openSqliteDatabase({ engine: path.join(dir, 'engine.db'), pro: path.join(dir, 'pro.db') });
  try {
    await migrateDatabase(db);
    const identity = { appId: parseId('app', 'viper-pro'), actorId: parseId('actor', 'owner') };
    const app = createEngineHttpServer(db, { ...createProHttpOptions(async () => identity, Buffer.alloc(32, 7)), schemaCheck: false });
    try {
      for (const mode of ['off', 'auto']) {
        const conv = await app.inject({ method: 'POST', url: '/api/v1/conversations', headers: { authorization: 'Bearer test' }, payload: { title: mode } });
        assert.equal(conv.statusCode, 201, conv.body);
        const run = await app.inject({ method: 'POST', url: `/api/v1/conversations/${conv.json().conversationId}/runs`,
          headers: { authorization: 'Bearer test', 'idempotency-key': `test-${mode}` },
          payload: { input: { content: [{ type: 'text', text: 'hello' }] }, options: { delegation: mode } } });
        assert.equal(run.statusCode, 202, run.body);
        const lineage = await new SqlAgentRunStore(db, SQLITE_AGENTS).lineage(scopeFromAuthenticatedIdentity(identity), run.json().runId);
        assert.equal(lineage.delegationDisabled === true, mode === 'off');
      }
    } finally { await app.close(); }
  } finally {
    await db.end();
    if (path.dirname(dir) === base && path.basename(dir).startsWith('delegation-')) await fs.rm(dir, { recursive: true, force: true });
  }
});
