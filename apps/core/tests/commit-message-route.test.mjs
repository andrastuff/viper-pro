import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { registerCommitMessageRoute } from "../src/models/commit-message-route.ts";

const identity = { actorId: "actor-1", appId: "viper-pro" };
async function appWith({ signedIn = true, resolver = true, generate }) {
  const app = Fastify();
  registerCommitMessageRoute(app, {
    identify: async () => (signedIn ? identity : undefined),
    preferences: { current: async () => ({ provider: "anthropic", model: "sonnet" }) },
    resolveRunModel: resolver ? async () => ({ gateway: { generate } }) : undefined,
  });
  await app.ready(); return app;
}
const post = (app, payload) => app.inject({ method: "POST", url: "/api/v1/git/commit-message", payload });
const finalText = (...texts) => ({ ok: true, decision: { kind: "final", content: texts.map((text) => ({ type: "text", text })) } });

test("commit message route: auth, validation and resolver checks", async () => {
  const generate = async () => finalText("feat: x");
  let app = await appWith({ signedIn: false, generate });
  assert.deepEqual([(await post(app, { diff: "d" })).statusCode, (await post(app, { diff: "d" })).json().error], [401, "unauthorized"]); await app.close();
  app = await appWith({ generate });
  assert.equal((await post(app, {})).statusCode, 400); assert.equal((await post(app, { diff: "" })).statusCode, 400); assert.equal((await post(app, { diff: "d", extra: 1 })).statusCode, 400);
  assert.equal((await post(app, { diff: "x".repeat(60_001) })).statusCode, 400); await app.close();
  app = await appWith({ resolver: false, generate });
  const res = await post(app, { diff: "d" }); assert.equal(res.statusCode, 503); assert.equal(res.json().error, "model_resolver_unavailable"); await app.close();
});

test("commit message route: prompt, request shape, cleaning of the answer, and failures", async () => {
  const seen = []; let answer = finalText("```\nfeat(ui): add diff view\n\n- editor\n```");
  const app = await appWith({ generate: async (req) => { seen.push(req); return answer; } });
  const ok = await post(app, { diff: "+line", files: ["a.ts", "b.ts"], recent: ["fix: x", "feat: y"] });
  assert.deepEqual(ok.json(), { ok: true, message: "feat(ui): add diff view\n\n- editor" });
  assert.equal(seen[0].maxOutputTokens, 300); assert.equal(seen[0].model, "sonnet"); assert.deepEqual(seen[0].tools, []);
  assert.deepEqual(seen[0].messages.map((m) => m.role), ["system", "user"]);
  assert.match(seen[0].messages[0].content[0].text, /Conventional Commits/);
  assert.equal(seen[0].messages[1].content[0].text, "Recent commit subjects:\n- fix: x\n- feat: y\n\nChanged files:\na.ts\nb.ts\n\nDiff:\n+line");
  await post(app, { diff: "only diff" });
  assert.equal(seen[1].messages[1].content[0].text, "Diff:\nonly diff", "no empty sections");

  answer = finalText('"fix: quoted"'); assert.equal((await post(app, { diff: "d" })).json().message, "fix: quoted");
  answer = { ok: true, decision: { kind: "tool_calls", calls: [], content: [{ type: "text", text: "chore: from tool turn" }] } };
  assert.equal((await post(app, { diff: "d" })).json().message, "chore: from tool turn");
  answer = finalText("   ", "```\n```"); const empty = await post(app, { diff: "d" });
  assert.equal(empty.statusCode, 502); assert.equal(empty.json().error, "empty_message");
  answer = { ok: true, decision: { kind: "other" } }; assert.equal((await post(app, { diff: "d" })).json().error, "empty_message");
  answer = { ok: false, error: { code: "rate_limited", message: "slow" } };
  const failed = await post(app, { diff: "d" }); assert.equal(failed.statusCode, 502); assert.deepEqual(failed.json(), { ok: false, error: "rate_limited", message: "slow" });
  await app.close();
});
