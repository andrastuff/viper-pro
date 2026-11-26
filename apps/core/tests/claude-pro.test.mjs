import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ClaudeBridgeServer } from "../src/integrations/claude/bridge.js";
import { ClaudeCredentialsManager, detectSystemClaude } from "../src/integrations/claude/credentials.js";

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
    const manager = new ClaudeCredentialsManager(tmpDir);
    assert.equal(await manager.init(), null);
    assert.equal(await manager.getToken(), null);

    const saved = await manager.connectManual("test-token-xyz");
    assert.equal(saved.accessToken, "test-token-xyz");
    assert.equal(saved.source, "manual");
    assert.equal(await manager.getToken(), "test-token-xyz");

    // Re-init from file
    const manager2 = new ClaudeCredentialsManager(tmpDir);
    const restored = await manager2.init();
    assert.equal(restored?.accessToken, "test-token-xyz");

    await manager.disconnect();
    assert.equal(manager.getCredentials(), null);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("ClaudeBridgeServer starts loopback server and serves /v1/models", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-claude-bridge-"));
  try {
    const manager = new ClaudeCredentialsManager(tmpDir);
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
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
