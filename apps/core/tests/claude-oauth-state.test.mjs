import assert from "node:assert/strict";
import { test } from "node:test";
import { exchangeClaudeAuthCode, generateClaudeAuthUrl } from "../src/integrations/claude/oauth.ts";

test("OAuth code exchange checks state, expiry and reuse", async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let now = 100000;
  let calls = 0;
  Date.now = () => now;
  globalThis.fetch = async () => {
    calls += 1;
    return Response.json({ access_token: "fixture-token" });
  };
  try {
    const state = new URL(generateClaudeAuthUrl()).searchParams.get("state");
    assert.equal(await exchangeClaudeAuthCode("code#unknown"), null);
    assert.ok(await exchangeClaudeAuthCode(`code#${state}`));
    assert.equal(await exchangeClaudeAuthCode(`code#${state}`), null);
    const expired = new URL(generateClaudeAuthUrl()).searchParams.get("state");
    now += 600001;
    assert.equal(await exchangeClaudeAuthCode(`code#${expired}`), null);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    Date.now = originalNow;
  }
});
