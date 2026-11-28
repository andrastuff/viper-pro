import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const emptyUsage = { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null };

test("FallbackModelGateway falls back on HTTP 429 rate_limited and records cooldown per model", async () => {
  const { FallbackModelGateway, parseFallbackSpecs } = await import("../src/models/fallback-gateway.ts");
  const { sharedRateLimitTracker } = await import("../src/models/rate-limit-tracker.ts");

  const builtIn = parseFallbackSpecs("antigravity", "gemini-4-hydrogen-sonar");
  assert.deepEqual(builtIn, [{ provider: "antigravity", model: "gemini-3.8-flash-tiered" }]);

  const custom = parseFallbackSpecs("antigravity", "gemini-4-hydrogen-sonar", "gemini-3.8-flash-tiered, deepseek:deepseek-chat");
  assert.deepEqual(custom, [
    { provider: "antigravity", model: "gemini-3.8-flash-tiered" },
    { provider: "deepseek", model: "deepseek-chat" },
  ]);

  const caps = { toolCalling: true, streaming: false, structuredOutput: false, contentTypes: ["text"] };
  const primary = {
    capabilities: caps,
    generate: async () => ({
      ok: false,
      error: { code: "rate_limited", message: "Antigravity request failed (HTTP 429): Resets in 5m.", retryable: true },
      usage: emptyUsage,
    }),
  };
  let seenModel = "";
  const fallback = {
    capabilities: caps,
    generate: async (req) => {
      seenModel = req.model;
      return { ok: true, output: { text: "ok-from-flash", toolCalls: [] }, finishReason: "stop", usage: emptyUsage };
    },
  };

  // Clear any cross-test state pollution from the shared singleton before assertions.
  sharedRateLimitTracker.clear("antigravity");
  try {
    const gw = new FallbackModelGateway("antigravity", primary, [
      { provider: "antigravity", model: "gemini-3.8-flash-tiered", gateway: fallback },
    ]);
    const res = await gw.generate({ model: "gemini-4-hydrogen-sonar", messages: [], tools: [] });
    assert.equal(res.ok, true);
    assert.equal(seenModel, "gemini-3.8-flash-tiered");
    assert.equal(sharedRateLimitTracker.getModelLimit("antigravity", "gemini-4-hydrogen-sonar")?.limited, true);
    assert.equal(sharedRateLimitTracker.getModelLimit("antigravity", "gemini-3.8-flash-tiered"), undefined);
  } finally {
    sharedRateLimitTracker.clear("antigravity");
  }
});

test("ChannelRegistry and WhatsAppChannelAdapter report health and send messages", async () => {
  const { ChannelRegistry } = await import("../src/channels/adapter.ts");
  const { WhatsAppChannelAdapter } = await import("../src/channels/whatsapp-adapter.ts");

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "viper-wa-test-"));
  const tokenPath = path.join(tmp, "bridge.token");
  await fs.writeFile(tokenPath, "test-bridge-token-12345678901234567890\n", "utf8");

  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url: String(url), method: init?.method ?? "GET" });
    if (String(url).endsWith("/health")) {
      return Response.json({ ok: true, ready: true, uptimeSec: 42 });
    }
    if (String(url).endsWith("/send")) {
      return Response.json({ ok: true, id: "msg-1" });
    }
    return new Response("not found", { status: 404 });
  };

  try {
    const registry = new ChannelRegistry();
    const wa = new WhatsAppChannelAdapter({ bridgeUrl: "http://127.0.0.1:4789", tokenPath, fetcher });
    registry.register(wa);

    const health = await registry.healthAll();
    assert.deepEqual(health, [{ id: "whatsapp", connected: true, state: "running" }]);

    const sent = await wa.sendMessage({ chatId: "628123@c.us" }, { text: "Halo dari Viper" });
    assert.deepEqual(sent, { ok: true, id: "msg-1" });
    assert.equal(calls.length, 2);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("runNoAgentCheck runs zero-LLM scheduled checks with trigger conditions", async () => {
  const { runNoAgentCheck } = await import("../src/jobs/no-agent.ts");

  const silent = await runNoAgentCheck({
    binary: process.execPath,
    args: ["-e", "process.exit(0)"],
    triggerWhen: "non_empty_stdout",
  });
  assert.equal(silent.triggered, false);
  assert.equal(silent.exitCode, 0);

  const alert = await runNoAgentCheck({
    binary: process.execPath,
    args: ["-e", "console.log('disk_usage=92%')"],
    triggerWhen: "non_empty_stdout",
  });
  assert.equal(alert.triggered, true);
  assert.equal(alert.stdout, "disk_usage=92%");

  const failing = await runNoAgentCheck({
    binary: process.execPath,
    args: ["-e", "process.exit(2)"],
    triggerWhen: "non_zero_exit",
  });
  assert.equal(failing.triggered, true);
  assert.equal(failing.exitCode, 2);
});

test("ChannelPolicy enforces DM pairing codes and group allowlists", async () => {
  const { ChannelPolicy } = await import("../src/channels/policy.ts");
  let clock = 1_000;
  const policy = new ChannelPolicy(() => clock);
  policy.setRule({ channel: "whatsapp", senderIds: ["628111"], groupIds: ["grp-1@g.us"], dmPolicy: "pairing" });

  assert.equal(policy.isAllowed({ channel: "whatsapp", senderId: "628111", chatId: "628111", isGroup: false }), true);
  assert.equal(policy.isAllowed({ channel: "whatsapp", senderId: "628999", chatId: "628999", isGroup: false }), false);
  assert.equal(policy.isAllowed({ channel: "whatsapp", senderId: "628999", chatId: "grp-1@g.us", isGroup: true }), true);

  const ticket = policy.issuePairingCode("whatsapp", "628999");
  const updated = policy.approvePairingCode(ticket.code);
  assert.ok(updated?.senderIds.includes("628999"));
  assert.equal(policy.isAllowed({ channel: "whatsapp", senderId: "628999", chatId: "628999", isGroup: false }), true);
});

test("synthesizeSkillDrafts writes SKILL.md drafts from 3+ successful runs", async () => {
  const { synthesizeSkillDrafts } = await import("../src/learning/synthesizer.ts");
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "viper-skill-synth-"));
  const rows = [
    { runId: "r1", tool: "os_file_read", status: "succeeded", at: 1, external: false },
    { runId: "r1", tool: "python_execute", status: "succeeded", at: 2, external: false },
    { runId: "r1", tool: "os_file_write", status: "succeeded", at: 3, external: false },
    { runId: "r2", tool: "os_file_read", status: "succeeded", at: 4, external: false },
    { runId: "r2", tool: "python_execute", status: "failed", at: 5, external: false },
    { runId: "r2", tool: "python_execute", status: "succeeded", at: 6, external: false },
    { runId: "r2", tool: "os_file_write", status: "succeeded", at: 7, external: false },
    { runId: "r3", tool: "os_file_read", status: "succeeded", at: 8, external: false },
    { runId: "r3", tool: "python_execute", status: "succeeded", at: 9, external: false },
    { runId: "r3", tool: "os_file_write", status: "succeeded", at: 10, external: false },
  ];
  try {
    const first = await synthesizeSkillDrafts(rows, tmp);
    assert.equal(first.length, 1);
    assert.equal(first[0]?.created, true);
    const md = await fs.readFile(first[0].filePath, "utf8");
    assert.match(md, /status: draft/);
    assert.match(md, /Known Pitfalls & Recovery/);

    const second = await synthesizeSkillDrafts(rows, tmp);
    assert.equal(second[0]?.created, false);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("startToolRpcServer authenticates and dispatches programmatic tool calls", async () => {
  const { startToolRpcServer } = await import("../src/python/rpc-bridge.ts");
  const rpc = await startToolRpcServer({
    echo: async (args) => ({ echoed: args.msg }),
  });
  try {
    const unauth = await fetch(rpc.url, { method: "POST", body: JSON.stringify({ tool: "echo", args: { msg: "hi" } }) });
    assert.equal(unauth.status, 401);

    const ok = await fetch(rpc.url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-viper-rpc-token": rpc.token },
      body: JSON.stringify({ tool: "echo", args: { msg: "hello-viper" } }),
    });
    assert.equal(ok.status, 200);
    const json = await ok.json();
    assert.deepEqual(json, { ok: true, data: { echoed: "hello-viper" } });
  } finally {
    await rpc.close();
  }
});
