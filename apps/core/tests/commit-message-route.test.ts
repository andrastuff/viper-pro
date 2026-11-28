import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { parseId } from "viper-engine";
import { registerCommitMessageRoute } from "../src/models/commit-message-route.js";

const IDENTITY = { appId: parseId("app", "viper-pro"), actorId: parseId("actor", "owner") };

function makePrefs() {
  return {
    current: async () => ({ provider: "antigravity", model: "gemini-test" }),
  } as unknown as Parameters<typeof registerCommitMessageRoute>[1]["preferences"];
}

test("POST /api/v1/git/commit-message returns 401 when unauthenticated", async () => {
  const app = Fastify();
  registerCommitMessageRoute(app, {
    identify: async () => undefined,
    preferences: makePrefs(),
  });
  const res = await app.inject({ method: "POST", url: "/api/v1/git/commit-message", payload: { diff: "+a" } });
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.json(), { ok: false, error: "unauthorized" });
});

test("POST /api/v1/git/commit-message returns 400 on invalid body and 503 without resolver", async () => {
  const app = Fastify();
  registerCommitMessageRoute(app, {
    identify: async () => IDENTITY,
    preferences: makePrefs(),
  });
  const bad = await app.inject({ method: "POST", url: "/api/v1/git/commit-message", payload: { diff: "" } });
  assert.equal(bad.statusCode, 400);
  const noModel = await app.inject({ method: "POST", url: "/api/v1/git/commit-message", payload: { diff: "+const x = 1;" } });
  assert.equal(noModel.statusCode, 503);
});

test("POST /api/v1/git/commit-message cleans fences and returns generated message", async () => {
  const app = Fastify();
  let capturedPrompt = "";
  registerCommitMessageRoute(app, {
    identify: async () => IDENTITY,
    preferences: makePrefs(),
    resolveRunModel: async () => ({
      gateway: {
        generate: async (req: { messages: readonly { role: string; content: readonly { type: string; text?: string }[] }[] }) => {
          const userMsg = req.messages.find((m) => m.role === "user");
          capturedPrompt = userMsg?.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("") ?? "";
          return {
            ok: true,
            decision: { kind: "final", content: [{ type: "text", text: "```\n\"feat(git): add diff preview\"\n```" }] },
          };
        },
      },
    }) as unknown as Awaited<ReturnType<NonNullable<Parameters<typeof registerCommitMessageRoute>[1]["resolveRunModel"]>>>,
  });
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/git/commit-message",
    payload: { diff: "+export const x = 1;", files: ["src/a.ts"], recent: ["feat: init"] },
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { ok: true, message: "feat(git): add diff preview" });
  assert.match(capturedPrompt, /Recent commit subjects:/);
  assert.match(capturedPrompt, /Changed files:/);
});

test("POST /api/v1/git/commit-message returns 502 when gateway fails or returns empty", async () => {
  const app = Fastify();
  registerCommitMessageRoute(app, {
    identify: async () => IDENTITY,
    preferences: makePrefs(),
    resolveRunModel: async () => ({
      gateway: {
        generate: async () => ({ ok: false, error: { code: "rate_limited", message: "slow down" } }),
      },
    }) as unknown as Awaited<ReturnType<NonNullable<Parameters<typeof registerCommitMessageRoute>[1]["resolveRunModel"]>>>,
  });
  const res = await app.inject({ method: "POST", url: "/api/v1/git/commit-message", payload: { diff: "+a" } });
  assert.equal(res.statusCode, 502);
  assert.deepEqual(res.json(), { ok: false, error: "rate_limited", message: "slow down" });
});
