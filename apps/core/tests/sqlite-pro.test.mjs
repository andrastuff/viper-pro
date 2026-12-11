import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, unlink } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { migrateDatabase, parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { SecretBox } from "../src/auth/crypto.ts";
import { AuthStore } from "../src/auth/store.ts";
import { createTelegramClient } from "../src/channels/telegram/core-client.ts";
import { prepareTelegramRun } from "../src/channels/telegram/start-run.ts";
import { TERMS_VERSION } from "../src/auth/onboarding-routes.ts";
import { parseAppConfig } from "../src/config/env.ts";
import { EvolutionStore } from "../src/evolution/store.ts";
import { lockProDatabase, openProDatabase } from "../src/runtime/database.ts";
import { startPro } from "../src/runtime/start.ts";
import { ProgressStore } from "../src/workspace/progress.ts";
import { assertProSchema, migrateProDatabase } from "../src/workspace/schema.ts";
import { WorkspaceStore } from "../src/workspace/store.ts";

const secret = "b".repeat(64);
const credentials = { email: "sqlite-owner@example.com", password: "test-password-long" };
const fixtureModel = () => ({
  provider: "anthropic", model: "local-fixture", gateway: {
    capabilities: { toolCalling: true, streaming: false, structuredOutput: true, contentTypes: ["text", "json"] },
    generate: async () => ({
      ok: true, decision: { kind: "final", content: [{ type: "text", text: "Viper Pro SQLite fixture" }] },
      usage: { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null },
    }),
  },
});

async function request(host, endpoint, body, token, status = 200, headers = {}) {
  const result = await fetch(host.address + endpoint, {
    ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    signal: AbortSignal.timeout(10000),
  });
  const data = await result.json();
  assert.equal(result.status, status, JSON.stringify(data));
  return data;
}

async function prepare(config) {
  const db = await openProDatabase(config.database);
  try {
    await assert.rejects(assertProSchema(db), /not migrated/);
    await migrateDatabase(db);
    await migrateProDatabase(db);
    await migrateProDatabase(db); // a retry checks checksums and does not recreate tables
    await assertProSchema(db);
  } finally { await db.end(); }
}

async function firstSetup(host, root) {
  const status = await request(host, "/api/pro/setup/status");
  assert.equal(status.phase, "account");
  assert.equal(status.codeRequired, true);
  await request(host, "/api/v1/conversations", {}, "unverified-token", 401);
  await request(host, "/api/pro/setup", credentials, undefined, 403);
  const { code } = JSON.parse(await readFile(path.join(root, ".viper/state/setup-code.json"), "utf8"));
  const created = await request(host, "/api/pro/setup", { ...credentials, code });
  assert.match(created.token, /^vps_/);
  await request(host, "/api/v1/conversations", {}, created.token, 401);
  const state = await request(host, "/api/pro/onboarding", undefined, created.token);
  assert.equal(state.health.database, "sqlite");
  assert.equal((await request(host, "/api/pro/onboarding/model", { skip: true }, created.token)).step, "profile");
}

async function finishAndChat(host) {
  assert.equal((await request(host, "/api/pro/setup/status")).phase, "continue");
  const login = await request(host, "/api/pro/auth/login", credentials);
  assert.equal((await request(host, "/api/pro/onboarding", undefined, login.token)).step, "profile");
  await request(host, "/api/pro/onboarding/complete", { displayName: "SQLite Owner", acceptedTerms: TERMS_VERSION }, login.token);
  await request(host, "/api/pro/setup/status").then(status => assert.equal(status.needsSetup, false));
  const conversation = await request(host, "/api/v1/conversations", { title: "SQLite" }, login.token, 201);
  const id = conversation.conversationId;
  const run = await request(host, `/api/v1/conversations/${id}/runs`, { input: { content: [{ type: "text", text: "Hi" }] } },
    login.token, 202, { "idempotency-key": "fixture" });
  for (let index = 0; index < 100; index += 1) {
    const state = await request(host, `/api/v1/runs/${run.runId}`, undefined, login.token);
    if (state.status === "completed") return { id, token: login.token };
    if (["failed", "cancelled", "partial"].includes(state.status)) throw new Error(JSON.stringify(state));
    await delay(100);
  }
  throw new Error("Pro SQLite worker did not finish");
}

async function verifyStores(config, token) {
  const db = await openProDatabase(config.database);
  try {
    const auth = new AuthStore(db);
    const account = await auth.identify(token);
    assert.ok(account?.onboarded);
    const box = new SecretBox(secret);
    const encrypted = box.seal("fixture-key");
    await auth.saveSetting("test.encrypted", encrypted);
    assert.equal(box.open(await auth.setting("test.encrypted")), "fixture-key");
    const scope = scopeFromAuthenticatedIdentity({ appId: parseId("app", "viper-pro"), actorId: parseId("actor", account.actorId) });
    const workspaces = new WorkspaceStore(db);
    const workspace = await workspaces.personal(scope);
    const progress = new ProgressStore(db, workspace.id);
    const body = { goal: "test", status: "working", completed: [], next: [], blockers: [], evidence: [] };
    assert.equal((await progress.save(scope, "demo", "main", 0, body)).revision, 1);
    assert.deepEqual((await progress.read("demo")).body, body);
    await assert.rejects(progress.save(scope, "demo", "main", 0, body), /revision conflict/);
    const evolution = new EvolutionStore(db, workspaces);
    const evolutionRecord = await evolution.create(scope, "Fixture evolution", ["A"]);
    const saved = await evolution.save(scope, evolutionRecord, "proposed", { goal: "Updated" });
    assert.equal(saved.revision, 2);
    assert.equal((await evolution.list(scope)).items[0].goal, "Updated");
  } finally { await db.end(); }
}

async function issueMember(config, ownerToken) {
  const db = await openProDatabase(config.database);
  try {
    const auth = new AuthStore(db);
    const id = randomUUID(), now = new Date().toISOString();
    const owner = await auth.identify(ownerToken);
    await db.query(`INSERT INTO viper_pro.accounts(id,username,email,display_name,password_hash,role,actor_id,created_at,onboarded_at)
      VALUES ($1,'member','member@example.com','Member',$2,'user','member-actor',$3,$3)`, [id, owner.passwordHash, now]);
    const memberScope = scopeFromAuthenticatedIdentity({ appId: parseId("app", "viper-pro"), actorId: parseId("actor", "member-actor") });
    const own = await new WorkspaceStore(db).personal(memberScope);
    assert.equal(await new ProgressStore(db, own.id).read("demo"), null);
    return (await auth.issue(id, "session")).token;
  } finally { await db.end(); }
}

async function verifyRestore(config, token, conversationId) {
  const restoredDir = path.join(config.workspaceRoot, "restored");
  await mkdir(restoredDir, { mode: 0o700 });
  for (const file of ["engine.db", "pro.db"]) await cp(path.join(config.database.directory, file), path.join(restoredDir, file));
  const restored = await openProDatabase({ driver: "sqlite", directory: restoredDir });
  try {
    await assertProSchema(restored);
    assert.ok(await new AuthStore(restored).identify(token));
    for (const schema of ["viper_engine", "viper_pro"]) {
      const integrity = await restored.query(`PRAGMA ${schema}.integrity_check`);
      assert.equal(integrity.rows[0].integrity_check, "ok");
      assert.deepEqual((await restored.query(`PRAGMA ${schema}.foreign_key_check`)).rows, []);
    }
    const chat = await restored.query("SELECT id FROM viper_engine.conversations WHERE id = $1", [conversationId]);
    assert.equal(chat.rows.length, 1);
  } finally { await restored.end(); }
  await unlink(path.join(restoredDir, "pro.db"));
  await assert.rejects(openProDatabase({ driver: "sqlite", directory: restoredDir }), /Incomplete SQLite database directory/);
  await assert.rejects(readFile(path.join(restoredDir, "pro.db")), { code: "ENOENT" });
  const link = path.join(config.workspaceRoot, "linked-db");
  await symlink(restoredDir, link, process.platform === "win32" ? "junction" : "dir");
  try {
    const unsafe = { driver: "sqlite", directory: link };
    await assert.rejects(openProDatabase(unsafe), /symbolic link/);
    await assert.rejects(lockProDatabase(unsafe, "viper-pro", 0), /symbolic link/);
  } finally { await unlink(link); }
}

test("Viper Pro boots from empty SQLite, resumes onboarding and persists chats across restarts", { timeout: 60000 }, async () => {
  const base = path.resolve("artifacts");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(path.join(base, "pro-sqlite-"));
  const config = { ...parseAppConfig({ VIPER_DB_DRIVER: "sqlite", VIPER_PRO_WORKSPACE_ROOT: root, VIPER_CURSOR_SECRET: secret,
    VIPER_PRO_LISTEN_HOST: "127.0.0.1", VIPER_PRO_MCP_PORT: "0", VIPER_PRO_SINGLETON_WAIT_MS: "0" }), listen: { host: "127.0.0.1", port: 0 } };
  const start = () => startPro(config, { createModel: fixtureModel });
  const originalKey = process.env.OPENAI_API_KEY;
  try {
    await prepare(config);
    const first = await start();
    try { await firstSetup(first, root); } finally { await first.close(); }
    const second = await start();
    let chat;
    try { chat = await finishAndChat(second); } finally { await second.close(); }
    await verifyStores(config, chat.token);
    const memberToken = await issueMember(config, chat.token);
    process.env.OPENAI_API_KEY = "fixture-key";
    const third = await start();
    try {
      const view = await request(third, `/api/v1/conversations/${chat.id}`, undefined, chat.token);
      assert.match(JSON.stringify(view.messages), /Viper Pro SQLite fixture/);
      await request(third, `/api/v1/conversations/${chat.id}`, undefined, memberToken, 404);
      const telegram = createTelegramClient(third.address, chat.token);
      const outsider = createTelegramClient(third.address, memberToken);
      const unread = await telegram.discoverRun(chat.id, 0, AbortSignal.timeout(5_000));
      assert.ok(unread?.runId, "a completed run is discoverable after the persisted cursor");
      assert.deepEqual(await telegram.discoverRun(chat.id, undefined, AbortSignal.timeout(5_000)), { position: unread.position });
      assert.equal(await outsider.discoverRun(chat.id, 0, AbortSignal.timeout(5_000)), null);
      for (const [token, model] of [[chat.token, "owner-model"], [memberToken, "member-model"]]) {
        await request(third, "/api/v1/models", { provider: "openai", model, addModels: [`${model}-extra`, model] }, token);
        if (token === chat.token) assert.equal((await telegram.models.select({ effort: "high" }, AbortSignal.timeout(5_000))).ok, true);
        const conversation = await request(third, "/api/v1/conversations", { title: model }, token, 201);
        const runId = token === chat.token
          ? await prepareTelegramRun(telegram, conversation, "Hi", model, 0, async () => {}, AbortSignal.timeout(5_000))
          : (await request(third, `/api/v1/conversations/${conversation.conversationId}/runs`,
            { input: { content: [{ type: "text", text: "Hi" }] }, options: { effort: "low" } },
            token, 202, { "idempotency-key": model })).runId;
        assert.ok(runId);
        const db = await openProDatabase(config.database);
        try {
          const events = await db.query("SELECT payload FROM viper_engine.run_events WHERE run_id = $1 AND type = 'run.queued'", [runId]);
          assert.equal(JSON.parse(events.rows[0].payload).queuedModel.model, model);
          const stored = await db.query("SELECT effort FROM viper_engine.runs WHERE id=$1", [runId]);
          assert.equal(stored.rows[0].effort, token === chat.token ? "high" : "low");
        } finally { await db.end(); }
      }
      assert.equal((await request(third, "/api/v1/models", undefined, chat.token)).current.model, "owner-model");
      assert.equal((await request(third, "/api/v1/models", undefined, chat.token)).current.effort, "high");
      await request(third, "/api/v1/models", { provider: "openai", model: "owner-model-extra" }, chat.token);
    } finally { await third.close(); }
    const reopened = await start();
    try {
      const catalog = await request(reopened, "/api/v1/models", undefined, chat.token);
      const ids = catalog.providers.find(provider => provider.id === "openai").models.map(model => model.id);
      assert.equal(catalog.current.model, "owner-model-extra");
      assert.equal(catalog.current.effort, "high");
      assert.equal(ids.filter(id => id === "owner-model").length, 1);
      assert.ok(ids.includes("owner-model-extra"));
      assert.ok(!ids.some(id => id.startsWith("member-model")));
    } finally { await reopened.close(); }
    await verifyRestore(config, chat.token, chat.id);
  } finally {
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
    assert.equal(path.dirname(path.resolve(root)), base);
    await rm(root, { recursive: true, force: true });
  }
});
