import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createEngineClient, migrateDatabase } from "viper-engine";
import { AuthStore } from "../src/auth/store.ts";
import { parseAppConfig } from "../src/config/env.ts";
import { openProDatabase } from "../src/runtime/database.ts";
import { startPro } from "../src/runtime/start.ts";
import { migrateProDatabase } from "../src/workspace/schema.ts";

async function ownerToken(config) {
  const db = await openProDatabase(config.database);
  try {
    await migrateDatabase(db);
    await migrateProDatabase(db);
    const auth = new AuthStore(db);
    const owner = await auth.createOwner({ actorId: "batch-owner", displayName: "Fixture", email: "batch@example.test", password: "fixture-password" });
    await auth.completeOnboarding(owner.id, owner.displayName);
    return (await auth.issue(owner.id, "session")).token;
  } finally { await db.end(); }
}

async function localPort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", resolve).once("error", reject));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

/** One turn asking for two writes, then a final answer that records what came back. */
function twoWrites(seen) {
  const usage = { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null };
  return () => ({ model: "deepseek-v4.1-flash", provider: "qwen", gateway: {
    capabilities: { toolCalling: true, streaming: false, structuredOutput: false, contentTypes: ["text", "json"] },
    async generate(request) {
      const results = request.messages.filter(message => message.role === "tool");
      if (results.length) {
        seen.push(...results.map(result => result.outcome));
        return { ok: true, usage, decision: { kind: "final", content: [{ type: "text", text: "selesai" }] } };
      }
      const calls = ["approved", "ignored"].map(name => ({ id: `${name}-${request.runId}`, name: "os__os_file_write",
        arguments: { path: `output/${name}.txt`, content: name } }));
      return { ok: true, usage, decision: { kind: "tool_calls", content: [], calls } };
    },
  } });
}

async function until(read, label) {
  const deadline = Date.now() + 40_000;
  while (Date.now() < deadline) {
    const result = await read();
    if (result) return result;
    await delay(100);
  }
  assert.fail(label);
}

test("an approved call still runs when the other card of the same batch is left to expire", { timeout: 90_000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), "viper-batch-expiry-"));
  const config = { ...parseAppConfig({ VIPER_DB_DRIVER: "sqlite", VIPER_PRO_WORKSPACE_ROOT: root, VIPER_CURSOR_SECRET: "d".repeat(64),
    VIPER_PRO_LISTEN_HOST: "127.0.0.1", VIPER_PRO_MCP_PORT: "0", VIPER_PRO_SINGLETON_WAIT_MS: "0", VIPER_SAFE_MODE: "true",
    VIPER_APPROVAL_TTL_MS: "10000" }), listen: { host: "127.0.0.1", port: await localPort() } };
  const token = await ownerToken(config), seen = [];
  let host;
  try {
    host = await startPro(config, { createModel: twoWrites(seen) });
    const client = createEngineClient({ baseUrl: host.address, getToken: async () => token, requestTimeoutMs: 20_000 });
    const { conversationId } = await client.createConversation();
    const { runId } = await client.startRun(conversationId, { input: { content: [{ type: "text", text: "Tulis dua file." }] } }, "batch-fixture");
    const pending = await until(async () => {
      const run = await client.run(runId);
      return run.status === "waiting_for_approval" && run.pendingApprovals?.length === 2 ? run.pendingApprovals : undefined;
    }, "two approvals");
    const first = pending.find(item => item.arguments.path === "output/approved.txt");
    await client.decideApproval(first.approvalId, { expectedRevision: first.revision, proposal: first.proposal, decision: "accept" });
    await until(async () => (await client.run(runId)).status === "completed", "the run settles after the other card expires");
    assert.equal(await readFile(path.join(root, "output/approved.txt"), "utf8"), "approved");
    await assert.rejects(access(path.join(root, "output/ignored.txt")));
    assert.deepEqual(seen.sort(), ["error", "success"].sort());
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
});
