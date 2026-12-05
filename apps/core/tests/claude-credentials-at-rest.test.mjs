// The Claude Pro OAuth tokens are secrets: on disk they are sealed with the deployment secret, like model API keys.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ClaudeCredentialsManager } from "../src/integrations/claude/credentials.js";

const SECRET = "ab".repeat(32);
const OTHER = "cd".repeat(32);
const file = (dir) => path.join(dir, ".viper", "state", "claude-pro.json");

async function tmp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-claude-rest-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test("tokens are not stored in clear text and survive a restart", async (t) => {
  const dir = await tmp(t);
  const manager = new ClaudeCredentialsManager(dir, { secret: SECRET, systemFile: path.join(dir, "no-system-login.json") });
  await manager.connectManual("sk-ant-oat01-SECRET-ACCESS-TOKEN");
  const onDisk = await fs.readFile(file(dir), "utf8");
  assert.equal(onDisk.includes("SECRET-ACCESS-TOKEN"), false, "the access token must not be readable from the file");
  assert.match(onDisk, /"sealed"/);

  const restarted = new ClaudeCredentialsManager(dir, { secret: SECRET, systemFile: path.join(dir, "no-system-login.json") });
  assert.equal((await restarted.init())?.accessToken, "sk-ant-oat01-SECRET-ACCESS-TOKEN");
});

test("a file written before encryption is read, then sealed on the next save", async (t) => {
  const dir = await tmp(t);
  await fs.mkdir(path.dirname(file(dir)), { recursive: true });
  await fs.writeFile(file(dir), JSON.stringify({ accessToken: "legacy-plain-token", authMode: "claude_pro" }));
  const manager = new ClaudeCredentialsManager(dir, { secret: SECRET, systemFile: path.join(dir, "no-system-login.json") });
  assert.equal((await manager.init())?.accessToken, "legacy-plain-token");
  // init alone upgrades the file, so the clear-text copy does not linger until the next login
  assert.equal((await fs.readFile(file(dir), "utf8")).includes("legacy-plain-token"), false);
});

test("a changed deployment secret does not crash: the integration reports disconnected and keeps the file", async (t) => {
  const dir = await tmp(t);
  await new ClaudeCredentialsManager(dir, { secret: SECRET, systemFile: path.join(dir, "no-system-login.json") }).connectManual("token-under-old-secret");
  const errors = [];
  const original = console.error;
  console.error = (line) => errors.push(String(line));
  t.after(() => { console.error = original; });

  const manager = new ClaudeCredentialsManager(dir, { secret: OTHER, systemFile: path.join(dir, "no-system-login.json") });
  assert.equal(await manager.init(), null);
  assert.equal(await manager.getToken(), null);
  assert.ok(errors.some((line) => line.includes("claude_pro_credentials_unreadable")), "the reason is logged, without the token");
  assert.equal(errors.some((line) => line.includes("token-under-old-secret")), false);
  await fs.access(file(dir)); // not deleted: restoring the old secret brings the login back
});

test("a corrupted sealed file is treated as no login", async (t) => {
  const dir = await tmp(t);
  await fs.mkdir(path.dirname(file(dir)), { recursive: true });
  await fs.writeFile(file(dir), JSON.stringify({ sealed: "v1.not.valid.base64" }));
  const original = console.error;
  console.error = () => {};
  t.after(() => { console.error = original; });
  assert.equal(await new ClaudeCredentialsManager(dir, { secret: SECRET, systemFile: path.join(dir, "no-system-login.json") }).init(), null);
});

test("without a deployment secret (tests, scripts) it still works", async (t) => {
  const dir = await tmp(t);
  const manager = new ClaudeCredentialsManager(dir, { secret: null, systemFile: path.join(dir, "no-system-login.json") });
  await manager.connectManual("no-secret-token");
  assert.equal((await new ClaudeCredentialsManager(dir, { secret: null, systemFile: path.join(dir, "no-system-login.json") }).init())?.accessToken, "no-secret-token");
});
