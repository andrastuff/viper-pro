// Negative cases for the Claude Pro bridge and its OAuth credentials (no network: Anthropic is never contacted).
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ClaudeBridgeServer } from "../src/integrations/claude/bridge.js";
import { ClaudeCredentialsManager } from "../src/integrations/claude/credentials.js";

const HOUR = 3_600_000;

/** A manager loaded from a saved state file, like after a restart. */
async function managerWith(dir, oauth) {
  await fs.mkdir(path.join(dir, ".viper", "state"), { recursive: true });
  await fs.writeFile(path.join(dir, ".viper", "state", "claude-pro.json"), JSON.stringify(oauth));
  const manager = new ClaudeCredentialsManager(dir, { systemFile: path.join(dir, "no-system-login.json") });
  await manager.init();
  return manager;
}

/** Replaces global fetch (used by the token refresh) for one test. */
function stubFetch(t, handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), body: init?.body }); return handler(calls.length); };
  t.after(() => { globalThis.fetch = original; });
  return calls;
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function tmp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-claude-neg-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test("refresh keeps the refresh token, source and plan when the response omits them", async (t) => {
  const dir = await tmp(t);
  const manager = await managerWith(dir, {
    accessToken: "old", refreshToken: "r1", expiresAt: Date.now() - HOUR, source: "file", subscriptionType: "max",
  });
  stubFetch(t, () => json(200, { access_token: "new", expires_in: 3600 })); // no refresh_token: it stays valid
  assert.equal(await manager.getToken(), "new");
  const creds = manager.getCredentials();
  assert.equal(creds.refreshToken, "r1", "a refresh without refresh_token must not erase the one we have");
  assert.equal(creds.source, "file");
  assert.equal(creds.subscriptionType, "max");
});

test("concurrent requests near expiry refresh the token once", async (t) => {
  const dir = await tmp(t);
  const manager = await managerWith(dir, { accessToken: "old", refreshToken: "r1", expiresAt: Date.now() - HOUR });
  const calls = stubFetch(t, async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
    return json(200, { access_token: "new", refresh_token: "r2", expires_in: 3600 });
  });
  const tokens = await Promise.all([manager.getToken(), manager.getToken(), manager.getToken()]);
  assert.deepEqual(tokens, ["new", "new", "new"]);
  assert.equal(calls.length, 1, "one refresh per expiry: parallel refreshes can invalidate each other's rotated tokens");
});

test("an expired token whose refresh fails is not handed out", async (t) => {
  const dir = await tmp(t);
  const manager = await managerWith(dir, { accessToken: "old", refreshToken: "r1", expiresAt: Date.now() - HOUR });
  stubFetch(t, () => json(400, { error: "invalid_grant" }));
  assert.equal(await manager.getToken(), null);
});

test("a token close to expiry stays usable when its refresh fails", async (t) => {
  const dir = await tmp(t);
  const manager = await managerWith(dir, { accessToken: "still-valid", refreshToken: "r1", expiresAt: Date.now() + 30_000 });
  stubFetch(t, () => json(400, { error: "temporarily_unavailable" }));
  assert.equal(await manager.getToken(), "still-valid");
});

test("overlapping credential changes persist the last operation", async (t) => {
  const dir = await tmp(t);
  const manager = new ClaudeCredentialsManager(dir, { secret: "test-deployment-secret", systemFile: path.join(dir, "no-system-login.json") });
  await Promise.all([
    manager.connectManual("first-token-123"),
    manager.disconnect(),
    manager.connectManual("second-token-456"),
  ]);
  const restored = new ClaudeCredentialsManager(dir, { secret: "test-deployment-secret", systemFile: path.join(dir, "no-system-login.json") });
  assert.equal((await restored.init())?.accessToken, "second-token-456");
  await Promise.all([manager.connectManual("third-token-789"), manager.disconnect()]);
  assert.equal(await new ClaudeCredentialsManager(dir, { secret: "test-deployment-secret", systemFile: path.join(dir, "no-system-login.json") }).init(), null);
});

test("disconnect while refresh is in flight keeps the account disconnected", async (t) => {
  const dir = await tmp(t);
  const manager = await managerWith(dir, { accessToken: "old", refreshToken: "r1", expiresAt: Date.now() - HOUR });
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  stubFetch(t, async () => { await waiting; return json(200, { access_token: "new", expires_in: 3600 }); });
  const refresh = manager.getToken();
  await manager.disconnect();
  release();
  assert.equal(await refresh, null);
  assert.equal(await manager.getToken(), null);
  assert.equal(await new ClaudeCredentialsManager(dir, { systemFile: path.join(dir, "no-system-login.json") }).init(), null);
});

/** Raw request, so Origin and Host can be set freely (fetch may forbid them). */
function raw(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      let text = "";
      res.on("data", (chunk) => { text += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, text }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function bridgeFor(t, dir) {
  const prevKey = process.env.ANTHROPIC_API_KEY;
  const prevUrl = process.env.ANTHROPIC_BASE_URL;
  const manager = await managerWith(dir, { accessToken: "tok", expiresAt: Date.now() + HOUR });
  const bridge = new ClaudeBridgeServer(manager);
  const url = await bridge.start(0);
  t.after(async () => {
    await bridge.stop();
    if (prevKey !== undefined) process.env.ANTHROPIC_API_KEY = prevKey; else delete process.env.ANTHROPIC_API_KEY;
    if (prevUrl !== undefined) process.env.ANTHROPIC_BASE_URL = prevUrl; else delete process.env.ANTHROPIC_BASE_URL;
  });
  return url;
}

test("a web page (Origin header) cannot use the bridge", async (t) => {
  const url = await bridgeFor(t, await tmp(t));
  const res = await raw(`${url}/v1/models`, { headers: { Origin: "https://evil.example" } });
  assert.equal(res.status, 403);
});

test("a DNS-rebinding Host cannot use the bridge", async (t) => {
  const url = await bridgeFor(t, await tmp(t));
  const res = await raw(`${url}/v1/models`, { headers: { Host: "evil.example" } });
  assert.equal(res.status, 403);
});

test("local SDK-style requests are still served", async (t) => {
  const url = await bridgeFor(t, await tmp(t));
  const res = await raw(`${url}/v1/models`);
  assert.equal(res.status, 200);
});

test("bridge rejects oversized model requests before contacting the provider", async (t) => {
  const url = await bridgeFor(t, await tmp(t));
  const response = await fetch(`${url}/v1/messages`, {
    method: "POST", body: "x".repeat(16 * 1024 * 1024 + 1),
    headers: { "Content-Type": "application/json" },
  });
  assert.equal(response.status, 413);
});

test("stopping while the bridge starts leaves no listener and restores the environment", async (t) => {
  const manager = await managerWith(await tmp(t), { accessToken: "tok", expiresAt: Date.now() + HOUR });
  const bridge = new ClaudeBridgeServer(manager);
  const key = process.env.ANTHROPIC_API_KEY;
  const base = process.env.ANTHROPIC_BASE_URL;
  await Promise.all([bridge.start(0), bridge.stop()]);
  assert.equal(bridge.isRunning, false);
  assert.equal(process.env.ANTHROPIC_API_KEY, key);
  assert.equal(process.env.ANTHROPIC_BASE_URL, base);
});

test("bridge forwards the client's /v1/messages sub-route (count_tokens is not turned into a generation)", async () => {
  const { messagesUpstreamPath } = await import("../src/integrations/claude/bridge-proxy.ts");
  assert.equal(messagesUpstreamPath("/v1/messages"), "/v1/messages");
  assert.equal(messagesUpstreamPath("/v1/messages/count_tokens?beta=true"), "/v1/messages/count_tokens");
  assert.equal(messagesUpstreamPath("/v1/messages/batches"), "/v1/messages/batches");
  assert.equal(messagesUpstreamPath("/v1/messages/../admin"), "/v1/messages", "no traversal to other endpoints");
  assert.equal(messagesUpstreamPath("/v1/other"), "/v1/messages");
  assert.equal(messagesUpstreamPath(undefined), "/v1/messages");
});

test("bridge proxy aborts silent upstreams on timeout, propagates client close, and survives upstream reset after headers", async (t) => {
  const { proxyRequest } = await import("../src/integrations/claude/bridge-proxy.ts");
  let mode = "hang";
  let upstreamClosed = false;
  const upstream = http.createServer((req, res) => {
    req.on("close", () => { upstreamClosed = true; });
    if (mode === "hang") return;
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write("data: {}\n\n");
    setTimeout(() => req.socket?.destroy(), 15);
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  t.after(() => upstream.close());
  const upstreamUrl = `http://127.0.0.1:${upstream.address().port}`;

  const proxy = http.createServer((req, res) => {
    const timeoutMs = req.url?.includes("fast-timeout") ? 40 : 5000;
    proxyRequest("/v1/messages", "POST", {}, Buffer.from("{}"), res, { clientReq: req, baseUrl: upstreamUrl, timeoutMs });
  });
  await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  t.after(() => proxy.close());
  const proxyUrl = `http://127.0.0.1:${proxy.address().port}`;

  const timedOut = await raw(`${proxyUrl}/fast-timeout`, { method: "POST" });
  assert.equal(timedOut.status, 504);

  upstreamClosed = false;
  await new Promise((resolve) => {
    const cReq = http.request(`${proxyUrl}/cancel`, { method: "POST" });
    cReq.on("error", () => resolve());
    cReq.write("{}");
    cReq.end();
    setTimeout(() => { cReq.destroy(); setTimeout(resolve, 40); }, 25);
  });
  assert.equal(upstreamClosed, true, "closing the bridge client aborts the upstream request");

  mode = "reset-after-headers";
  await new Promise((resolve) => {
    const req = http.request(`${proxyUrl}/stream-reset`, { method: "POST" }, (res) => {
      res.on("data", () => {});
      res.on("end", resolve);
      res.on("close", resolve);
      res.on("error", resolve);
    });
    req.on("error", resolve);
    req.end();
  });
});
