import assert from "node:assert/strict";
import test from "node:test";
import { isQwenAuthFailure, withQwenEnvKeyFallback } from "../src/models/qwen-key-fallback.js";

const caps = { toolCalling: true, streaming: false, structuredOutput: false, contentTypes: ["text"] };
const usage = { source: "provider", inputTokens: 1, outputTokens: 1, totalTokens: 2 };
const okResult = { ok: true, decision: { kind: "final", content: [{ type: "text", text: "ok" }] }, usage };
const fail = (code) => ({ ok: false, error: { code, retryable: false, message: code }, usage: { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null } });
const gateway = (result) => ({ capabilities: caps, generate: async () => result });
const req = { model: "qwen3.8-flash" };

test("isQwenAuthFailure: only authentication_required triggers fallback", () => {
  assert.equal(isQwenAuthFailure(fail("authentication_required")), true);
  assert.equal(isQwenAuthFailure(fail("permission")), false);
  assert.equal(isQwenAuthFailure(fail("rate_limited")), false);
  assert.equal(isQwenAuthFailure(fail("timeout")), false);
  assert.equal(isQwenAuthFailure(okResult), false);
});

test("falls back to the env key when the active key is rejected", async () => {
  let fallbackCalls = 0;
  const wrapped = withQwenEnvKeyFallback(gateway(fail("authentication_required")), () => { fallbackCalls += 1; return gateway(okResult); });
  const result = await wrapped.generate(req, {});
  assert.equal(result.ok, true);
  assert.equal(fallbackCalls, 1);
});

test("does not fall back when the primary succeeds", async () => {
  let fallbackCalls = 0;
  const wrapped = withQwenEnvKeyFallback(gateway(okResult), () => { fallbackCalls += 1; return gateway(fail("authentication_required")); });
  const result = await wrapped.generate(req, {});
  assert.equal(result.ok, true);
  assert.equal(fallbackCalls, 0);
});

test("does not fall back on non-auth failures (rate limit, content filter)", async () => {
  for (const code of ["rate_limited", "permission", "timeout"]) {
    let fallbackCalls = 0;
    const wrapped = withQwenEnvKeyFallback(gateway(fail(code)), () => { fallbackCalls += 1; return gateway(okResult); });
    const result = await wrapped.generate(req, {});
    assert.equal(result.ok, false);
    assert.equal(result.error.code, code);
    assert.equal(fallbackCalls, 0);
  }
});

test("returns the primary failure when no env fallback key is available", async () => {
  const wrapped = withQwenEnvKeyFallback(gateway(fail("authentication_required")), () => undefined);
  const result = await wrapped.generate(req, {});
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "authentication_required");
});

test("builds the fallback gateway once and reuses it across calls", async () => {
  let factoryCalls = 0;
  const wrapped = withQwenEnvKeyFallback(gateway(fail("authentication_required")), () => { factoryCalls += 1; return gateway(okResult); });
  await wrapped.generate(req, {});
  await wrapped.generate(req, {});
  assert.equal(factoryCalls, 1);
});

test("if the env fallback also fails auth, its failure is returned (no loop)", async () => {
  const wrapped = withQwenEnvKeyFallback(gateway(fail("authentication_required")), () => gateway(fail("authentication_required")));
  const result = await wrapped.generate(req, {});
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "authentication_required");
});

test("preserves the primary capabilities", () => {
  const wrapped = withQwenEnvKeyFallback(gateway(okResult), () => undefined);
  assert.deepEqual(wrapped.capabilities, caps);
});
