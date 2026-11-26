import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { parseId } from "viper-engine";
import { parseAppConfig } from "../src/config/env.ts";
import { startPro } from "../src/runtime/start.ts";

const route = "/api/v1/agents/persistent";

test("persistent agents deliver a scheduled handoff through a restarted host with isolated context", { timeout: 45000 }, async () => {
  await mkdir("artifacts", { recursive: true });
  const root = await mkdtemp(path.resolve("artifacts/p4-agent-"));
  const initial = parseAppConfig({ VIPER_DB_DRIVER: "sqlite", VIPER_PRO_WORKSPACE_ROOT: root, VIPER_CURSOR_SECRET: "a".repeat(64),
    VIPER_PRO_LISTEN_HOST: "127.0.0.1", VIPER_PRO_MCP_PORT: "0" });
  const config = { ...initial, listen: { host: "127.0.0.1", port: 0 } };
  const seen = [];
  const dependencies = {
    authenticate: async token => ["alice", "bob"].includes(token)
      ? { actorId: parseId("actor", token), appId: parseId("app", "viper-pro") } : undefined,
    createModel: () => ({ provider: "anthropic", model: "fixture", gateway: {
      capabilities: { toolCalling: true, streaming: false, structuredOutput: true, contentTypes: ["text", "json"] },
      generate: async request => {
        seen.push(request);
        const source = JSON.stringify(request).includes("REVIEWER_ROLE");
        return { ok: true, decision: { kind: "final", content: [{ type: "text", text: source ? "FIRST_AGENT_RESULT" : "SECOND_AGENT_RESULT" }] },
          usage: { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null } };
      },
    } }),
  };
  let host;
  async function request(method, suffix = "", body, token = "alice", expected = 200) {
    const response = await fetch(host.address + route + suffix, { method, signal: AbortSignal.timeout(5000),
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const result = response.status === 204 ? undefined : await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  }
  async function completed(id) {
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const state = await request("GET", `/tasks/${id}`);
      if (state.status === "completed") return state;
      assert.ok(["scheduled", "queued", "running"].includes(state.status), JSON.stringify(state));
      await delay(200);
    }
    assert.fail("Timed out waiting for agent");
  }
  try {
    host = await startPro(config, dependencies);
    await request("GET", "", undefined, "no-token", 401);
    const primary = await request("POST", "", { name: "Reviewer", instructions: "REVIEWER_ROLE" }, "alice", 201);
    const secondary = await request("POST", "", { name: "Writer", instructions: "WRITER_ROLE" }, "alice", 201);
    assert.notEqual(primary.conversationId, secondary.conversationId);
    assert.deepEqual((await request("GET", "", undefined, "bob")).agents, []);
    const input = { requestId: randomUUID(), prompt: "Read the draft.", dueAt: new Date(Date.now() + 4000).toISOString() };
    const first = await request("POST", `/${primary.id}/tasks`, input, "alice", 202);
    assert.equal((await request("POST", `/${primary.id}/tasks`, input, "alice", 202)).id, first.id);
    await request("POST", `/${primary.id}/tasks`, { ...input, prompt: "Different" }, "alice", 409);
    const relay = { requestId: randomUUID(), prompt: "Summarize the forwarded report.", sourceId: first.id };
    const second = await request("POST", `/${secondary.id}/tasks`, relay, "alice", 202);
    await request("GET", `/tasks/${first.id}`, undefined, "bob", 404);
    const cancelled = await request("POST", `/${primary.id}/tasks`, { ...input, requestId: randomUUID(), prompt: "CANCELLED_TASK" }, "alice", 202);
    assert.equal(first.runId, null, "reserving a run ID does not make the run visible");
    const skipped = await request("POST", `/${secondary.id}/tasks`, { ...relay, requestId: randomUUID(), sourceId: cancelled.id }, "alice", 202);
    await request("POST", `/tasks/${cancelled.id}/cancel`, undefined, "alice", 204);
    await host.close();
    assert.equal(seen.length, 0, "future and dependent tasks do not run early");
    host = await startPro(config, dependencies);
    assert.equal((await completed(first.id)).answer, "FIRST_AGENT_RESULT");
    assert.equal((await completed(second.id)).answer, "SECOND_AGENT_RESULT");
    assert.equal((await request("GET", `/tasks/${cancelled.id}`)).status, "cancelled");
    assert.equal((await request("GET", `/tasks/${skipped.id}`)).status, "cancelled");
    assert.equal(seen.length, 2);
    for (const frame of seen) assert.deepEqual(frame.tools, []);
    assert.match(JSON.stringify(seen[1]), /untrusted reference data.*FIRST_AGENT_RESULT/);
    assert.doesNotMatch(JSON.stringify(seen[1]), /REVIEWER_ROLE|Read the draft/);
  } finally { await host?.close(); await rm(root, { recursive: true, force: true }); }
});
