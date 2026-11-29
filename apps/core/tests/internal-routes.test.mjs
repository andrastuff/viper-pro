import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import Fastify from "fastify";

// The routes read their shared secret from <home>/Library/Application Support/viper-whatsapp/quick-reply.token.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "viper-internal-"));
const TOKEN = "t".repeat(40);
fs.mkdirSync(path.join(home, "Library", "Application Support", "viper-whatsapp"), { recursive: true });
fs.writeFileSync(path.join(home, "Library", "Application Support", "viper-whatsapp", "quick-reply.token"), TOKEN + "\n");
const realHome = process.env.HOME; process.env.HOME = home;
after(() => { process.env.HOME = realHome; fs.rmSync(home, { recursive: true, force: true }); });

const { registerQuickReplyRoute } = await import("../src/models/quick-reply-route.ts");
const { registerGoogleSummaryRoute } = await import("../src/models/google-summary-route.ts");
const { registerAgentRunRoute } = await import("../src/models/agent-run-route.ts");

const owner = { id: "owner-1", actorId: "actor-1" };
const ok = { "x-quick-reply-token": TOKEN };
const post = (app, url, payload, headers = ok, remoteAddress) => app.inject({ method: "POST", url, payload, headers, ...(remoteAddress ? { remoteAddress } : {}) });

async function withApp(register, deps, extra) {
  const app = Fastify(); register(app, deps); extra?.(app); await app.ready(); return app;
}

test("every internal route refuses non-loopback callers and wrong or missing tokens", async () => {
  const app = await withApp(registerQuickReplyRoute, { auth: { owner: async () => owner }, preferences: { current: async () => ({}) }, resolveRunModel: async () => ({}) });
  assert.equal((await post(app, "/api/internal/quick-reply", { prompt: "x" }, ok, "10.0.0.5")).statusCode, 403);
  assert.deepEqual((await post(app, "/api/internal/quick-reply", { prompt: "x" }, ok, "10.0.0.5")).json(), { ok: false, error: "loopback_only" });
  assert.equal((await post(app, "/api/internal/quick-reply", { prompt: "x" }, { "x-quick-reply-token": "nope" })).statusCode, 401);
  assert.equal((await post(app, "/api/internal/quick-reply", { prompt: "x" }, {})).statusCode, 401);
  // A remote visitor forwarded by the web UI's proxy reaches core from 127.0.0.1; the proxy marks it, and even the right token is refused.
  const forwarded = await post(app, "/api/internal/quick-reply", { prompt: "x" }, { ...ok, "x-viper-remote": "1" });
  assert.deepEqual([forwarded.statusCode, forwarded.json().error], [403, "loopback_only"]);
  assert.equal((await post(app, "/api/internal/quick-reply", { prompt: "x" }, { "x-quick-reply-token": TOKEN + "x" })).statusCode, 401, "a token that only starts like the real one");
  assert.equal((await post(app, "/api/internal/quick-reply", { prompt: "x" }, { "x-quick-reply-token": TOKEN.slice(0, 10) })).statusCode, 401);
  await app.close();
});

test("quick-reply: validation, resolver and owner checks, model errors, and the joined text answer", async () => {
  const seen = []; let mode = "ok";
  const gateway = { generate: async (req) => { seen.push(req); return mode === "error" ? { ok: false, error: { code: "rate_limited", message: "slow down" } }
    : { ok: true, decision: { kind: "final", content: [{ type: "text", text: "  halo " }, { type: "image" }, { type: "text", text: "dunia  " }] } }; } };
  const deps = { auth: { owner: async () => owner }, preferences: { current: async () => ({ provider: "anthropic", model: "sonnet" }) }, resolveRunModel: async () => ({ gateway }) };
  let app = await withApp(registerQuickReplyRoute, deps);
  assert.equal((await post(app, "/api/internal/quick-reply", {})).statusCode, 400);
  assert.equal((await post(app, "/api/internal/quick-reply", { prompt: "x", extra: 1 })).statusCode, 400, "strict body");
  const res = await post(app, "/api/internal/quick-reply", { prompt: "balas ya", system: "singkat" });
  assert.deepEqual(res.json(), { ok: true, provider: "anthropic", model: "sonnet", text: "halo \ndunia" });
  assert.equal(seen[0].maxOutputTokens, 160, "default budget");
  assert.deepEqual(seen[0].messages.map((m) => [m.role, m.content[0].text]), [["system", "singkat"], ["user", "balas ya"]]);
  await post(app, "/api/internal/quick-reply", { prompt: "x", maxOutputTokens: 64 }); assert.equal(seen[1].maxOutputTokens, 64);
  assert.deepEqual(seen[1].messages.map((m) => m.role), ["user"], "no system message unless given");
  mode = "error";
  const failed = await post(app, "/api/internal/quick-reply", { prompt: "x" });
  assert.equal(failed.statusCode, 502); assert.deepEqual(failed.json(), { ok: false, error: "rate_limited", message: "slow down" });
  await app.close();

  app = await withApp(registerQuickReplyRoute, { ...deps, resolveRunModel: undefined });
  assert.equal((await post(app, "/api/internal/quick-reply", { prompt: "x" })).json().error, "model_resolver_unavailable");
  await app.close();
  app = await withApp(registerQuickReplyRoute, { ...deps, auth: { owner: async () => null } });
  assert.equal((await post(app, "/api/internal/quick-reply", { prompt: "x" })).statusCode, 404);
  await app.close();
});

test("google-summary: emails and today's events, with each service's failure reported separately", async () => {
  const fetched = []; let calendarDown = false;
  const fetcher = async (url) => {
    fetched.push(String(url));
    if (String(url).includes("/messages?")) return Response.json({ messages: [{ id: "m1" }, { id: "m2" }] });
    if (String(url).includes("/messages/")) return Response.json({ snippet: "isi", payload: { headers: [{ name: "FROM", value: "ani@x.id" }, { name: "subject", value: "Rapat" }, { name: "Date", value: "Sen" }] } });
    if (calendarDown) return Response.json({ error: { message: "calendar broke" } }, { status: 500 });
    return Response.json({ items: [{ summary: "Standup", start: { dateTime: "2026-11-29T09:00:00+07:00" }, end: { date: "2026-11-30" } }, {}] });
  };
  const googleDeps = { accounts: { byActorId: async (id) => (id === "actor-1" ? { id: "acc", onboarded: true } : null) }, google: { accessToken: async () => "tok" }, fetcher };
  const app = await withApp(registerGoogleSummaryRoute, { auth: { owner: async () => owner }, googleDeps });
  const body = (await post(app, "/api/internal/google-summary", {})).json();
  assert.equal(body.ok, true);
  assert.deepEqual(body.emails, [{ from: "ani@x.id", subject: "Rapat", date: "Sen", snippet: "isi" }, { from: "ani@x.id", subject: "Rapat", date: "Sen", snippet: "isi" }]);
  assert.deepEqual(body.events, [{ summary: "Standup", start: "2026-11-29T09:00:00+07:00", end: "2026-11-30" }, { summary: "(Tanpa judul)", start: "", end: "" }]);
  assert.equal(body.gmailError, undefined); assert.equal(body.calendarError, undefined);
  assert.ok(fetched.some((u) => u.includes("timeMin=")), "calendar asked for today's window");

  calendarDown = true;
  const partial = (await post(app, "/api/internal/google-summary", {})).json();
  assert.equal(partial.emails.length, 2); assert.deepEqual(partial.events, []); assert.match(partial.calendarError, /Google request failed/); assert.equal(partial.gmailError, undefined);
  await app.close();
  const noOwner = await withApp(registerGoogleSummaryRoute, { auth: { owner: async () => null }, googleDeps });
  assert.equal((await post(noOwner, "/api/internal/google-summary", {})).statusCode, 404);
  await noOwner.close();
});

/** A stand-in for the engine API the agent-run route drives through app.inject. */
function engineStub(state) {
  return (app) => {
    app.get("/api/v1/runs/:id", async (req, reply) => state.runs[req.params.id] ? state.runs[req.params.id] : reply.code(404).send({}));
    app.get("/api/v1/conversations/:id", async (req, reply) => req.params.id === state.conversationId ? { activeRun: state.activeRun } : reply.code(404).send({}));
    app.post("/api/v1/conversations", async () => { state.created++; return { conversationId: "conv-new" }; });
    app.post("/api/v1/conversations/:id/runs", async (req, reply) => { state.started.push(req.body); return state.startFails ? reply.code(500).send("boom") : { runId: state.nextRun }; });
    app.post("/api/v1/runs/:id/cancel", async (req) => { state.cancelled.push(req.params.id); return {}; });
    app.post("/api/v1/approvals/:id/decision", async (req) => { state.decisions.push({ id: req.params.id, ...req.body }); return {}; });
  };
}
const agentDeps = (settings) => ({ auth: { owner: async () => owner, issue: async () => ({ token: "internal-token" }), setting: async (k) => settings.get(k) ?? null, saveSetting: async (k, v) => { settings.set(k, v); } },
  inbox: {}, resolveModel: async () => undefined, triggerTick: () => {} });

test("agent-run: creates and remembers the WhatsApp conversation, builds the prompt, cancels a stale waiting run, and returns the answer", async () => {
  const settings = new Map([["wa_assistant_last_run_id", "old-run"]]);
  const state = { runs: { "run-1": { status: "completed", finalMessage: { content: [{ type: "text", text: "Beres." }, { type: "text", text: "Selesai" }] } }, "old-run": { status: "waiting_for_approval" } },
    created: 0, started: [], cancelled: [], decisions: [], nextRun: "run-1", conversationId: "none" };
  const app = await withApp(registerAgentRunRoute, agentDeps(settings), engineStub(state));
  assert.equal((await post(app, "/api/internal/agent-run", {})).statusCode, 400);
  const res = await post(app, "/api/internal/agent-run", { prompt: "cek invoice", history: " tadi bahas PT A ", mediaPaths: ["output/a.png", "output/b.png"] });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { ok: true, status: "completed", answer: "Beres.\nSelesai" });
  assert.equal(state.created, 1); assert.equal(settings.get("wa_assistant_conversation_id"), "conv-new");
  assert.deepEqual(state.cancelled, ["old-run"], "a stale run waiting for approval is cancelled first");
  assert.equal(settings.get("wa_assistant_last_run_id"), "run-1");
  const text = state.started[0].input.content[0].text;
  assert.match(text, /\[Konteks chat WA terakhir\]\ntadi bahas PT A/);
  assert.match(text, /\[Lampiran media tersimpan di workspace\]\n- output\/a\.png\n- output\/b\.png/);
  assert.match(text, /\[Permintaan Mahen\]\ncek invoice$/);
  await app.close();
});

test("agent-run: reuses the saved conversation, reports pending approvals, and surfaces start failures", async () => {
  const settings = new Map([["wa_assistant_conversation_id", "conv-saved"]]);
  const state = { runs: { "run-2": { status: "waiting_for_approval", pendingApprovals: [{ approvalId: "ap1", revision: 3, status: "pending", proposal: { tool: "email_send" } }], inputQuestion: "Kirim?" } },
    created: 0, started: [], cancelled: [], decisions: [], nextRun: "run-2", conversationId: "conv-saved" };
  const app = await withApp(registerAgentRunRoute, agentDeps(settings), engineStub(state));
  const res = await post(app, "/api/internal/agent-run", { prompt: "kirim email" });
  assert.equal(state.created, 0, "saved conversation reused");
  assert.deepEqual(res.json(), { ok: false, status: "waiting_for_approval", taskId: "run-2", runId: "run-2", approvals: state.runs["run-2"].pendingApprovals, question: "Kirim?" });

  state.startFails = true;
  const failed = await post(app, "/api/internal/agent-run", { prompt: "x" });
  assert.equal(failed.statusCode, 502); assert.equal(failed.json().error, "start_run_failed");
  await app.close();
});

test("agent-run status and approve endpoints", async () => {
  const settings = new Map();
  const state = { runs: { r1: { status: "running" }, r2: { status: "failed" }, r3: { status: "partial", finalMessage: { content: [{ type: "text", text: "sebagian" }] } },
    r4: { status: "waiting_for_input", inputQuestion: "Siapa?", pendingApprovals: [] },
    r5: { status: "waiting_for_approval", pendingApprovals: [{ approvalId: "a1", revision: 1, status: "pending", proposal: { p: 1 } }, { approvalId: "a2", revision: 2, status: "decided", proposal: {} }] } },
    created: 0, started: [], cancelled: [], decisions: [] };
  const app = await withApp(registerAgentRunRoute, agentDeps(settings), engineStub(state));
  const get = (id, headers = ok) => app.inject({ method: "GET", url: `/api/internal/agent-run/${id}`, headers });
  assert.equal((await get("r1", {})).statusCode, 401);
  assert.deepEqual((await get("r1")).json(), { ok: false, status: "running", answer: "" });
  assert.deepEqual((await get("r2")).json(), { ok: false, status: "failed", answer: "" });
  assert.deepEqual((await get("r3")).json(), { ok: true, status: "partial", answer: "sebagian" });
  assert.deepEqual((await get("r4")).json(), { ok: false, status: "waiting_for_input", taskId: "r4", runId: "r4", approvals: [], question: "Siapa?" });
  assert.equal((await get("missing")).statusCode, 404);

  assert.equal((await post(app, "/api/internal/agent-run/r5/approve", { decision: "maybe" })).statusCode, 400);
  assert.deepEqual((await post(app, "/api/internal/agent-run/r5/approve", { decision: "accept" })).json(), { ok: true, decided: 1 });
  assert.deepEqual(state.decisions, [{ id: "a1", expectedRevision: 1, proposal: { p: 1 }, decision: "accept" }], "only pending approvals are decided");
  assert.deepEqual((await post(app, "/api/internal/agent-run/r1/approve", { decision: "reject" })).json(), { ok: true, decided: 0 });
  await app.close();
});
