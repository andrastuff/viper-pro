import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Fastify from "fastify";
import { ClaudeBridgeServer } from "../src/integrations/claude/bridge.js";
import { handleModelsRoute, resetClaudeModelsCache } from "../src/integrations/claude/bridge-proxy.js";
import { ClaudeCredentialsManager, detectSystemClaude } from "../src/integrations/claude/credentials.js";
import { getClaudeBridge, registerClaudeRoutes, resolveActiveAuthSource } from "../src/integrations/claude/routes.js";

test("detectSystemClaude returns structured detection info", async () => {
  const result = await detectSystemClaude();
  assert.equal(typeof result.detected, "boolean");
  if (result.detected) {
    assert.ok(result.source === "keychain" || result.source === "file");
  }
});

test("ClaudeCredentialsManager stores and clears manual credentials", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-claude-test-"));
  try {
    const manager = new ClaudeCredentialsManager(tmpDir, { systemFile: path.join(tmpDir, "no-system-login.json") });
    assert.equal(await manager.init(), null);
    assert.equal(await manager.getToken(), null);

    const saved = await manager.connectManual("test-token-xyz");
    assert.equal(saved.accessToken, "test-token-xyz");
    assert.equal(saved.source, "manual");
    assert.equal(await manager.getToken(), "test-token-xyz");

    // Re-init from file
    const manager2 = new ClaudeCredentialsManager(tmpDir, { systemFile: path.join(tmpDir, "no-system-login.json") });
    const restored = await manager2.init();
    assert.equal(restored?.accessToken, "test-token-xyz");

    await manager.disconnect();
    assert.equal(manager.getCredentials(), null);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

function fakeRes() {
  const out = { status: 0, body: "" };
  return { out, writeHead(status) { out.status = status; }, end(body) { out.body = body; } };
}

test("bridge /v1/models serves the account's live list, cached, and falls back to the built-in list on failure", async () => {
  resetClaudeModelsCache();
  const ctx = { manager: { getToken: async () => "tok-live" } };
  let calls = 0; let auth;
  const live = async (_url, init) => { calls += 1; auth = init.headers.authorization;
    return Response.json({ data: [{ id: "claude-opus-5-6", display_name: "Claude Opus 5.6" }] }); };
  const first = fakeRes();
  await handleModelsRoute(first, ctx, live);
  assert.equal(first.out.status, 200);
  assert.deepEqual(JSON.parse(first.out.body).data.map((m) => m.id), ["claude-opus-5-6"]);
  assert.equal(auth, "Bearer tok-live");
  const second = fakeRes();
  await handleModelsRoute(second, ctx, live);
  assert.equal(calls, 1, "cached for the next request");

  resetClaudeModelsCache();
  const failed = fakeRes();
  await handleModelsRoute(failed, ctx, async () => new Response("no", { status: 401 }));
  const ids = JSON.parse(failed.out.body).data.map((m) => m.id);
  assert.equal(failed.out.status, 200);
  assert.ok(ids.includes("claude-opus-5-6") && ids.includes("claude-sonnet-5-5"), "fallback still offers 5.6 and 5.5");
  resetClaudeModelsCache();
  const noToken = fakeRes();
  let fetched = false;
  await handleModelsRoute(noToken, { manager: { getToken: async () => null } }, async () => { fetched = true; return Response.json({}); });
  assert.equal(fetched, false, "no token, no upstream call");
  resetClaudeModelsCache();
});

test("ClaudeBridgeServer starts loopback server and serves /v1/models", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-claude-bridge-"));
  const prevKey = process.env.ANTHROPIC_API_KEY;
  const prevUrl = process.env.ANTHROPIC_BASE_URL;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_BASE_URL;
  try {
    const manager = new ClaudeCredentialsManager(tmpDir, { systemFile: path.join(tmpDir, "no-system-login.json") });
    await manager.connectManual("test-token-bridge");
    const bridge = new ClaudeBridgeServer(manager);

    const url = await bridge.start(0);
    assert.ok(url.startsWith("http://127.0.0.1:"));
    assert.equal(process.env.ANTHROPIC_BASE_URL, url);
    assert.equal(process.env.ANTHROPIC_API_KEY, "claude-pro-active");

    const res = await fetch(`${url}/v1/models`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body?.data));
    assert.ok(body.data.some((m) => m.id === "claude-sonnet-5-5"));

    await bridge.stop();
    assert.equal(bridge.url, "");
    assert.equal(process.env.ANTHROPIC_BASE_URL, undefined);
    assert.equal(process.env.ANTHROPIC_API_KEY, undefined);
  } finally {
    if (prevKey !== undefined) process.env.ANTHROPIC_API_KEY = prevKey;
    else delete process.env.ANTHROPIC_API_KEY;
    if (prevUrl !== undefined) process.env.ANTHROPIC_BASE_URL = prevUrl;
    else delete process.env.ANTHROPIC_BASE_URL;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("ClaudeBridgeServer backs up and restores existing env ANTHROPIC_API_KEY and authMode", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-claude-backup-"));
  const prevKey = process.env.ANTHROPIC_API_KEY;
  const prevUrl = process.env.ANTHROPIC_BASE_URL;
  process.env.ANTHROPIC_API_KEY = "sk-ant-real-test-key";
  delete process.env.ANTHROPIC_BASE_URL;
  try {
    const manager = new ClaudeCredentialsManager(tmpDir, { systemFile: path.join(tmpDir, "no-system-login.json") });
    await manager.connectManual("oauth-pro-token", "claude_pro");
    assert.equal(manager.getCredentials()?.authMode, "claude_pro");

    const bridge = new ClaudeBridgeServer(manager);
    assert.equal(bridge.hasOriginalApiKey(), true);
    assert.equal(bridge.getOriginalApiKey(), "sk-ant-real-test-key");

    const url = await bridge.start(0);
    assert.equal(process.env.ANTHROPIC_API_KEY, "claude-pro-active");
    assert.equal(process.env.ANTHROPIC_BASE_URL, url);
    assert.equal(bridge.hasOriginalApiKey(), true);
    assert.equal(bridge.getOriginalApiKey(), "sk-ant-real-test-key");

    await manager.setAuthMode("api_key");
    await bridge.stop();
    assert.equal(process.env.ANTHROPIC_API_KEY, "sk-ant-real-test-key");
    assert.equal(process.env.ANTHROPIC_BASE_URL, undefined);

    const reloaded = new ClaudeCredentialsManager(tmpDir, { systemFile: path.join(tmpDir, "no-system-login.json") });
    const restored = await reloaded.init();
    assert.equal(restored?.authMode, "api_key");
  } finally {
    if (prevKey !== undefined) process.env.ANTHROPIC_API_KEY = prevKey;
    else delete process.env.ANTHROPIC_API_KEY;
    if (prevUrl !== undefined) process.env.ANTHROPIC_BASE_URL = prevUrl;
    else delete process.env.ANTHROPIC_BASE_URL;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("resolveActiveAuthSource prefers Claude Pro unless user switched to api_key", () => {
  assert.equal(resolveActiveAuthSource(true, true, "claude_pro"), "claude_pro");
  assert.equal(resolveActiveAuthSource(true, true, "api_key"), "api_key");
  assert.equal(resolveActiveAuthSource(false, true, "claude_pro"), "api_key");
  assert.equal(resolveActiveAuthSource(false, false, "claude_pro"), "none");
});

test("switch-auth route switches between claude_pro and env api_key and rebinds models", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-claude-route-"));
  const prevKey = process.env.ANTHROPIC_API_KEY;
  const prevUrl = process.env.ANTHROPIC_BASE_URL;
  process.env.ANTHROPIC_API_KEY = "sk-ant-env-key";
  delete process.env.ANTHROPIC_BASE_URL;

  const app = Fastify();
  let rebinds = 0;
  let selected = [];
  let role = "owner";
  registerClaudeRoutes(app, {
    store: {
      identify: async () => ({ actorId: "a1", tenantId: "t1", onboarded: true, role }),
    },
    workspaceRoot: tmpDir,
    models: {
      getCatalog: () => ({ current: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" }, providers: [], efforts: [] }),
      selectModel: (provider, model) => { selected.push({ provider, model }); return { ok: true }; },
      configured: () => true,
      refreshCatalog: async () => {},
      rebindCurrent: () => { rebinds += 1; },
    },
  });

  try {
    const headers = { authorization: "Bearer vps_test" };
    role = "user";
    assert.equal((await app.inject({ method: "GET", url: "/api/pro/integrations/claude", headers })).statusCode, 403);
    assert.equal((await app.inject({ method: "POST", url: "/api/pro/integrations/claude/disconnect", headers })).statusCode, 403);
    role = "owner";
    const connectRes = await app.inject({
      method: "POST",
      url: "/api/pro/integrations/claude/connect-pro",
      headers,
      payload: { token: "sk-ant-oat-pro" },
    });
    assert.equal(connectRes.statusCode, 200);
    const connectedBody = connectRes.json();
    assert.equal(connectedBody.hasEnvApiKey, true);
    assert.equal(connectedBody.activeAuthSource, "claude_pro");
    assert.equal(process.env.ANTHROPIC_API_KEY, "claude-pro-active");
    assert.throws(() => getClaudeBridge(path.join(tmpDir, "other-workspace")), /different workspace/);

    const switchApiRes = await app.inject({
      method: "POST",
      url: "/api/pro/integrations/claude/switch-auth",
      headers,
      payload: { mode: "api_key" },
    });
    assert.equal(switchApiRes.statusCode, 200);
    assert.equal(switchApiRes.json().activeAuthSource, "api_key");
    assert.equal(process.env.ANTHROPIC_API_KEY, "sk-ant-env-key");

    const switchProRes = await app.inject({
      method: "POST",
      url: "/api/pro/integrations/claude/switch-auth",
      headers,
      payload: { mode: "claude_pro" },
    });
    assert.equal(switchProRes.statusCode, 200);
    assert.equal(switchProRes.json().activeAuthSource, "claude_pro");
    assert.equal(process.env.ANTHROPIC_API_KEY, "claude-pro-active");
    assert.ok(rebinds >= 3);
    assert.ok(selected.length >= 2);

    // Negative case: invalid short token returns HTTP 400 instead of HTTP 500
    const badConnect = await app.inject({
      method: "POST",
      url: "/api/pro/integrations/claude/connect-pro",
      headers,
      payload: { token: "abc" },
    });
    assert.equal(badConnect.statusCode, 400);

    // Connect keeping api_key as active default preserves original key
    const keepApi = await app.inject({
      method: "POST",
      url: "/api/pro/integrations/claude/connect-pro",
      headers,
      payload: { token: "sk-ant-oat-reserve", mode: "api_key" },
    });
    assert.equal(keepApi.statusCode, 200);
    assert.equal(keepApi.json().activeAuthSource, "api_key");
    assert.equal(process.env.ANTHROPIC_API_KEY, "sk-ant-env-key");
  } finally {
    await app.inject({ method: "POST", url: "/api/pro/integrations/claude/disconnect", headers: { authorization: "Bearer vps_test" } });
    await app.close();
    if (prevKey !== undefined) process.env.ANTHROPIC_API_KEY = prevKey;
    else delete process.env.ANTHROPIC_API_KEY;
    if (prevUrl !== undefined) process.env.ANTHROPIC_BASE_URL = prevUrl;
    else delete process.env.ANTHROPIC_BASE_URL;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("ClaudeBridgeServer concurrent start() reuses one listener and keeps backup intact", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-claude-race-"));
  const prevKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "sk-ant-concurrent";
  try {
    const manager = new ClaudeCredentialsManager(tmpDir, { systemFile: path.join(tmpDir, "no-system-login.json") });
    await manager.connectManual("oauth-pro-concurrent");
    const bridge = new ClaudeBridgeServer(manager);
    const [u1, u2] = await Promise.all([bridge.start(0), bridge.start(0)]);
    assert.equal(u1, u2);
    assert.equal(bridge.getOriginalApiKey(), "sk-ant-concurrent");
    await bridge.stop();
    assert.equal(process.env.ANTHROPIC_API_KEY, "sk-ant-concurrent");
  } finally {
    if (prevKey !== undefined) process.env.ANTHROPIC_API_KEY = prevKey;
    else delete process.env.ANTHROPIC_API_KEY;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
