import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { dreamingOllamaOrigin } from "../src/dreaming/ollama-http.ts";
import { createOllamaDreamExtractor } from "../src/dreaming/ollama.ts";

const model = "qwen2.5:3b-instruct-q4_0";
const evidence = [{ id: "m-1", conversationId: "c-1", text: "Project Halma uses SQLite for local deployments.",
  observedAt: "2026-11-28T00:00:00.000Z" }];
const fixture = { drafts: [{ kind: "fact", summary: evidence[0].text, rationale: "The user stated this project fact.",
  citations: [{ id: "m-1", excerpt: evidence[0].text }] }] };
const input = (patch = {}) => ({ provider: "ollama", model, maxTokens: 4096, signal: AbortSignal.timeout(10_000), evidence, ...patch });
const hasReason = reason => error => error?.reason === reason;

async function withServer(t, handler) {
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  return createOllamaDreamExtractor(`http://127.0.0.1:${server.address().port}`);
}

const answer = (patch = {}) => ({
  model: `${model}:local`, done: true, done_reason: "stop", response: JSON.stringify(fixture),
  prompt_eval_count: 260, eval_count: 150, ...patch,
});

function send(res, payload) {
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(payload));
}

test("Dreaming uses literal loopback and the configured native port", () => {
  assert.equal(dreamingOllamaOrigin({}), "http://127.0.0.1:11434");
  for (const [endpoint, expected] of [
    ["http://localhost:17234/v1/", "http://127.0.0.1:17234"],
    ["http://[::1]:8999/v1", "http://[::1]:8999"],
    ["https://elsewhere.example/v1", null],
    ["http://[::ffff:127.0.0.1]/v1", null],
    ["http://127.0.0.1/forward/v1", null],
    ["http://user@127.0.0.1/v1", null],
  ]) assert.equal(dreamingOllamaOrigin({ OLLAMA_BASE_URL: endpoint }), expected);
  assert.throws(() => createOllamaDreamExtractor("https://elsewhere.example"), hasReason("provider_unavailable"));
});

test("Ollama transport sends only the pinned local model, schema and bounded evidence", async t => {
  const requests = [];
  const extract = await withServer(t, async (req, res) => {
    requests.push(req.url);
    if (req.url === "/api/version") return send(res, { version: "0.31.1" });
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    assert.equal(req.method, "POST");
    assert.equal(body.model, `${model}:local`);
    assert.ok(body.prompt.includes(evidence[0].text));
    assert.equal(body.format.properties.drafts.type, "array");
    assert.deepEqual([body.raw, body.stream, body.think, body.shift, body.truncate], [true, false, false, false, false]);
    assert.deepEqual(body.options, { num_ctx: 4096, num_predict: 1024, temperature: 0 });
    assert.ok(Buffer.byteLength(body.prompt) + body.options.num_predict <= body.options.num_ctx);
    send(res, answer());
  });
  await assert.rejects(extract(input({ model: "qwen2.5:cloud" })), hasReason("provider_unavailable"));
  await assert.rejects(extract(input({ model: "gpt-oss:20b-cloud" })), hasReason("provider_unavailable"));
  await assert.rejects(extract(input({ maxTokens: 1000 })), hasReason("budget_exhausted"));
  await assert.rejects(extract(input({ evidence: [{ ...evidence[0], text: "🧪".repeat(2000) }] })), hasReason("budget_exhausted"));
  assert.deepEqual(requests, []);
  assert.deepEqual(await extract(input({ maxTokens: 4100 })), {
    drafts: fixture.drafts.map(item => ({ ...item, action: "propose" })), tokens: 410,
  });
  assert.deepEqual(requests, ["/api/version", "/api/generate"]);
});

test("Ollama rejects old versions, HTTP redirects and unusable responses", async t => {
  let mode = "old", generation = 0;
  const extract = await withServer(t, (req, res) => {
    if (req.url === "/api/version") return send(res, { version: mode === "old" ? "0.30.9" : "0.31.1" });
    generation++;
    if (mode === "redirect") { res.writeHead(307, { location: "/other" }); res.end(); return; }
    const variants = {
      truncated: { done_reason: "length" }, output: { eval_count: 1025 },
      budget: { prompt_eval_count: 4050 }, usage: { prompt_eval_count: undefined },
      cloud: { remote_host: "https://upstream.example" }, wrongModel: { model: "different:latest" }, extra: { response: '{"drafts":[],"other":true}' },
    };
    send(res, answer(variants[mode]));
  });
  await assert.rejects(extract(input()), hasReason("provider_unavailable"));
  assert.equal(generation, 0);
  for (const [condition, expected] of Object.entries({ redirect: "provider_unavailable", truncated: "budget_exhausted",
    output: "budget_exhausted", budget: "budget_exhausted", usage: "invalid_output", cloud: "invalid_output",
    wrongModel: "invalid_output", extra: "invalid_output" })) {
    mode = condition;
    await assert.rejects(extract(input()), hasReason(expected));
  }
  assert.equal(generation, 8, "no redirected request or retry was sent");
});

test("abort closes the Ollama request before it can publish output", async t => {
  let started = false, closed = false;
  const extract = await withServer(t, (req, res) => {
    if (req.url === "/api/version") return send(res, { version: "0.31.1" });
    started = true;
    res.once("close", () => { closed = true; });
  });
  const abort = new AbortController();
  t.after(() => abort.abort());
  const pending = extract(input({ signal: abort.signal }));
  while (!started) await delay(5);
  abort.abort();
  await assert.rejects(pending, { name: "AbortError" });
  for (let i = 0; !closed && i < 50; i++) await delay(5);
  assert.ok(closed);
});

const live = process.env.VIPER_TEST_DREAMING_OLLAMA_ORIGIN;
test("real local Ollama extracts a supported fact from synthetic evidence", { skip: !live, timeout: 90_000 }, async () => {
  const extract = createOllamaDreamExtractor(live);
  const result = await extract(input({ maxTokens: 4096, signal: AbortSignal.timeout(85_000) }));
  assert.ok(result.tokens > 0 && result.tokens <= 4096);
  assert.ok(result.drafts.some(draft => /sqlite/i.test(draft.summary) &&
    draft.citations.some(citation => citation.id === evidence[0].id && evidence[0].text.includes(citation.excerpt))),
  JSON.stringify(result));
});
