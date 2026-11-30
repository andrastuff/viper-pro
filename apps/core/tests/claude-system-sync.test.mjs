// Claude Pro login shared with other Claude apps (~/.claude/.credentials.json). Refresh tokens rotate, so Viper must follow
// the shared file and write its own refreshes back, or the two apps lock each other out with 401 (2026-11-30).
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ClaudeCredentialsManager } from "../src/integrations/claude/credentials.js";
import { writeBackTokens } from "../src/integrations/claude/system-sync.js";

const HOUR = 3_600_000;

async function setup(t, viper, system) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-claude-sync-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, ".viper", "state"), { recursive: true });
  await fs.writeFile(path.join(dir, ".viper", "state", "claude-pro.json"), JSON.stringify({ source: "file", authMode: "claude_pro", ...viper }));
  const systemFile = path.join(dir, "credentials.json");
  await fs.writeFile(systemFile, JSON.stringify({ organizationUuid: "org", claudeAiOauth: { scopes: ["user:inference"], accountUuid: "acc", ...system } }));
  const manager = new ClaudeCredentialsManager(dir, { secret: null, systemFile });
  await manager.init();
  return { manager, systemFile };
}
const readSystem = async (file) => JSON.parse(await fs.readFile(file, "utf8"));

function stubTokenEndpoint(t, answer) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => answer;
  t.after(() => { globalThis.fetch = original; });
}

test("a newer token written to the shared file by another Claude app is adopted; an older one is ignored", async (t) => {
  const now = Date.now();
  const newer = await setup(t, { accessToken: "A", refreshToken: "R1", expiresAt: now + HOUR }, { accessToken: "B", refreshToken: "R2", expiresAt: now + 2 * HOUR });
  assert.equal(await newer.manager.getToken(), "B");
  assert.equal(newer.manager.getCredentials().refreshToken, "R2", "the rotated refresh token is taken too");
  const older = await setup(t, { accessToken: "A", refreshToken: "R1", expiresAt: now + 2 * HOUR }, { accessToken: "OLD", refreshToken: "R0", expiresAt: now + HOUR });
  assert.equal(await older.manager.getToken(), "A");
});

test("Viper's own refresh is written back to the shared file (other fields kept), so the other app is not locked out", async (t) => {
  const now = Date.now();
  const { manager, systemFile } = await setup(t, { accessToken: "A", refreshToken: "R1", expiresAt: now + 10_000 }, { accessToken: "A", refreshToken: "R1", expiresAt: now + 10_000 });
  stubTokenEndpoint(t, new Response(JSON.stringify({ access_token: "C", refresh_token: "R3", expires_in: 3600 }), { status: 200 }));
  assert.equal(await manager.getToken(), "C");
  const system = await readSystem(systemFile);
  assert.equal(system.claudeAiOauth.accessToken, "C");
  assert.equal(system.claudeAiOauth.refreshToken, "R3");
  assert.equal(system.claudeAiOauth.accountUuid, "acc");
  assert.equal(system.organizationUuid, "org");
});

test("a failed refresh (token already rotated elsewhere) falls back to the shared file's newer login", async (t) => {
  const now = Date.now();
  const { manager, systemFile } = await setup(t, { accessToken: "A", refreshToken: "R1", expiresAt: now + 10_000 }, { accessToken: "A", refreshToken: "R1", expiresAt: now + 10_000 });
  stubTokenEndpoint(t, new Response("{}", { status: 400 }));
  // the other app refreshes in between
  await fs.writeFile(systemFile, JSON.stringify({ claudeAiOauth: { accessToken: "D", refreshToken: "R9", expiresAt: now + 2 * HOUR } }));
  assert.equal(await manager.getToken(), "D");
});

test("write-back never overwrites a newer login: only when the file still holds the refresh token Viper used", async (t) => {
  const { systemFile } = await setup(t, { accessToken: "A" }, { accessToken: "X", refreshToken: "R-other" });
  assert.equal(await writeBackTokens("R1", { accessToken: "C", refreshToken: "R3" }, systemFile), false);
  assert.equal((await readSystem(systemFile)).claudeAiOauth.accessToken, "X");
});
