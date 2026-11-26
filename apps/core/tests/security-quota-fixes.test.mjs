// Browser vault key, bounded Claude login state, Sonnet as the Anthropic default.
import assert from "node:assert/strict";
import test from "node:test";
import { storeSecret, getSecretValue, deleteSecret } from "../src/browser/secrets/vault.ts";
import { generateClaudeAuthUrl, pendingClaudeLogins } from "../src/integrations/claude/oauth.ts";
import { PROVIDERS, providerModel } from "../src/models/providers.ts";

function withEnv(t, values) {
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) value === undefined ? delete process.env[key] : (process.env[key] = value);
  t.after(() => { for (const [key, value] of Object.entries(saved)) value === undefined ? delete process.env[key] : (process.env[key] = value); });
}

test("vault works with a text VIPER_SECRET_KEY (it was read as hex: wrong key length, login storage crashed)", (t) => {
  withEnv(t, { VIPER_SECRET_KEY: "a plain-text deployment passphrase", VIPER_CURSOR_SECRET: undefined });
  const meta = storeSecret("text-key-login", "hunter2", ["https://example.com"]);
  assert.equal(getSecretValue(meta.id, "https://example.com/login"), "hunter2");
  deleteSecret(meta.id);
});

test("vault works without any deployment secret and does not depend on one", (t) => {
  withEnv(t, { VIPER_SECRET_KEY: undefined, VIPER_CURSOR_SECRET: undefined });
  const meta = storeSecret("no-secret-login", "pw", []);
  withEnv(t, { VIPER_SECRET_KEY: "changed afterwards" });
  assert.equal(getSecretValue(meta.id, "https://any.example"), "pw", "a key change while running must not break stored secrets");
  deleteSecret(meta.id);
});

test("pending Claude logins stay bounded however often the status page asks for a login URL", () => {
  for (let index = 0; index < 1000; index += 1) generateClaudeAuthUrl();
  assert.ok(pendingClaudeLogins() <= 100, `pending logins: ${pendingClaudeLogins()}`);
});

test("the newest login URL still works after older ones were evicted", async (t) => {
  for (let index = 0; index < 300; index += 1) generateClaudeAuthUrl();
  const state = new URL(generateClaudeAuthUrl()).searchParams.get("state");
  const original = globalThis.fetch;
  const bodies = [];
  globalThis.fetch = async (_url, init) => { bodies.push(JSON.parse(init.body)); return Response.json({ access_token: "tok" }); };
  t.after(() => { globalThis.fetch = original; });
  const { exchangeClaudeAuthCode } = await import("../src/integrations/claude/oauth.ts");
  assert.ok(await exchangeClaudeAuthCode(`code#${state}`));
  assert.ok(bodies[0].code_verifier, "the PKCE verifier of the newest login is still known");
});

test("Anthropic defaults to Sonnet: Opus used the Claude Pro quota fastest", () => {
  assert.equal(PROVIDERS.anthropic.defaultModel, "claude-sonnet-5-5");
  assert.equal(providerModel("anthropic", {}), "claude-sonnet-5-5");
  assert.equal(providerModel("anthropic", { VIPER_MODEL: "claude-opus-5-5" }), "claude-opus-5-5", "an explicit choice is kept");
});
