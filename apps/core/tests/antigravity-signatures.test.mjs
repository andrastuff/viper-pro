import test from "node:test";
import assert from "node:assert/strict";
import { SecretBox } from "../src/auth/crypto.ts";
import { AntigravitySignatureStore } from "../src/models/antigravity/signatures.ts";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { migrateDatabase } from "viper-engine";
import { migrateProDatabase } from "../src/workspace/schema.ts";
import { openProDatabase } from "../src/runtime/database.ts";
import { AuthStore } from "../src/auth/store.ts";
import { AntigravityTokenStore } from "../src/models/antigravity/token-store.ts";

test("tool signatures are scoped, encrypted and immutable across replay", async () => {
  const data = new Map();
  const pool = { query: async (sql, params) => {
    const [key, value] = params;
    if (sql.startsWith('INSERT')) { if (!data.has(key)) data.set(key, value); return { rows: [] }; }
    if (sql.startsWith('DELETE')) { data.delete(key); return { rows: [] }; }
    return { rows: data.has(key) ? [{ value: data.get(key) }] : [] };
  } };
  const store = new AntigravitySignatureStore(pool, new SecretBox('fixture-secret'));
  const alice = { actorId: 'alice', appId: 'app', tenantId: 'tenant' }, bob = { ...alice, actorId: 'bob' };
  const signature = 's'.repeat(500);
  await store.save(alice, 'run', 'tool', signature);
  await store.save(alice, 'run', 'tool', signature);
  assert.equal(await store.load(alice, 'run', 'tool'), signature);
  assert.equal(await store.load(bob, 'run', 'tool'), null);
  assert.equal(await store.load(alice, 'other', 'tool'), null);
  assert.ok(![...data.values()][0].includes(signature));
  await assert.rejects(store.save(alice, 'run', 'tool', 'different'), /conflict/);
  assert.equal(await store.load(alice, 'run', 'tool'), signature);
  await store.remove(alice, 'run', 'tool');
  assert.equal(await store.load(alice, 'run', 'tool'), null);
});

test("signature survives database reopen and rejects concurrent conflicting writes", async () => {
  const directory = await mkdtemp(path.resolve('artifacts/antigravity-signatures-'));
  let pool = await openProDatabase({ driver: 'sqlite', directory });
  const scope = { actorId: 'alice', appId: 'app' }, box = new SecretBox('fixture-secret');
  try {
    await migrateDatabase(pool); await migrateProDatabase(pool);
    const store = new AntigravitySignatureStore(pool, box);
    const token = `1//${'x'.repeat(40)}`;
    await new AntigravityTokenStore(new AuthStore(pool), box).save(scope, token);
    const writes = await Promise.allSettled([store.save(scope, 'run', 'tool', 'first'), store.save(scope, 'run', 'tool', 'second')]);
    assert.equal(writes.filter(result => result.status === 'fulfilled').length, 1,
      writes.filter(result => result.status === 'rejected').map(result => String(result.reason)).join('; '));
    const saved = await store.load(scope, 'run', 'tool');
    await pool.end(); pool = await openProDatabase({ driver: 'sqlite', directory });
    assert.equal(await new AntigravitySignatureStore(pool, box).load(scope, 'run', 'tool'), saved);
    assert.equal(await new AntigravityTokenStore(new AuthStore(pool), box).load(scope), token);
  } finally { await pool.end(); await rm(directory, { recursive: true, force: true }); }
});
