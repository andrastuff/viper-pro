import test from "node:test";
import assert from "node:assert/strict";
import { SecretBox } from "../src/auth/crypto.ts";
import { AntigravityTokenStore } from "../src/models/antigravity/token-store.ts";

test("Antigravity credentials are encrypted, isolated by scope and reject swapped ciphertext", async () => {
  const values = new Map(), settings = { setting: async key => values.get(key) ?? null,
    saveSetting: async (key, value) => { values.set(key, value); }, deleteSetting: async key => values.delete(key) };
  const vault = new AntigravityTokenStore(settings, new SecretBox('fixture-secret'));
  const alice = { actorId: 'alice', appId: 'viper', tenantId: 'team-a' };
  const bob = { actorId: 'bob', appId: 'viper', tenantId: 'team-a' };
  const elsewhere = { ...alice, tenantId: 'team-b' };
  const token = `1//${'x'.repeat(40)}`;
  await vault.save(alice, token);
  assert.equal(await vault.load(alice), token);
  assert.equal(await vault.load(bob), null);
  assert.equal(await vault.load(elsewhere), null);
  assert.ok(![...values.values()][0].includes(token));
  await vault.save(bob, `1//${'y'.repeat(40)}`);
  const [aliceKey, bobKey] = [...values.keys()];
  values.set(bobKey, values.get(aliceKey));
  await assert.rejects(vault.load(bob), /unavailable or invalid/);
  assert.equal(await vault.remove(alice), true);
  assert.equal(await vault.load(alice), null);
});
