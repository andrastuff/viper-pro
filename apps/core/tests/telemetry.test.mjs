// OTLP export of finished runs, on the real SQLite schema and against a local HTTP collector.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { migrateDatabase, openSqliteDatabase } from "viper-engine";
import { parseTelemetryConfig, startTelemetry, TelemetryExporter } from "../src/telemetry/exporter.ts";
import { runSpans } from "../src/telemetry/otlp-spans.ts";

const T0 = Date.parse("2026-12-28T00:00:00Z");
const attributesOf = span => Object.fromEntries(span.attributes.map(({ key, value }) => [key, value.stringValue ?? Number(value.intValue)]));

test("without an endpoint nothing starts; a malformed setting is refused", () => {
  assert.equal(parseTelemetryConfig({}), undefined);
  assert.equal(startTelemetry({ query: async () => assert.fail("must not query") }, {}), undefined);
  assert.deepEqual(parseTelemetryConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:4318/", OTEL_EXPORTER_OTLP_HEADERS: "x-key=a%20b" }),
    { url: "http://127.0.0.1:4318/v1/traces", headers: { "x-key": "a b" }, serviceName: "viper-pro" });
  assert.throws(() => parseTelemetryConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: "file:///etc/passwd" }), /OTEL_EXPORTER_OTLP_ENDPOINT/);
  assert.throws(() => parseTelemetryConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: "http://h", OTEL_EXPORTER_OTLP_HEADERS: "nokey" }), /OTEL_EXPORTER_OTLP_HEADERS/);
});

test("model and tool spans carry usage and errors; a sub-agent run joins its parent's trace", () => {
  const run = { id: "child", parentRunId: "root", rootRunId: "root", conversationId: "c", status: "failed", agentProfile: "tester", startMs: T0, endMs: T0 + 100 };
  const [root] = runSpans({ ...run, id: "root", parentRunId: undefined, rootRunId: undefined, status: "completed" }, [], []);
  const [agent, model, tool] = runSpans(run,
    [{ id: "m", provider: "anthropic", model: "x", outcome: "failed", failureCode: "timeout", inputTokens: 7, outputTokens: undefined, cacheReadTokens: 3, startMs: T0, endMs: T0 + 5 }],
    [{ toolCallId: "t", attempt: 1, toolName: "os_grep", resultKind: "succeeded", startMs: T0 + 5, endMs: T0 + 9 }]);
  assert.equal(agent.traceId, root.traceId);
  assert.equal(agent.parentSpanId, root.spanId);
  assert.equal(root.parentSpanId, undefined);
  assert.equal(model.parentSpanId, agent.spanId);
  assert.equal(attributesOf(model)["gen_ai.usage.input_tokens"], 7);
  assert.equal("gen_ai.usage.output_tokens" in attributesOf(model), false, "unknown usage is left out, not sent as zero");
  assert.equal(attributesOf(model)["error.type"], "timeout");
  assert.equal(attributesOf(tool)["gen_ai.tool.name"], "os_grep");
  assert.equal(tool.status, undefined);
  assert.equal(agent.endTimeUnixNano, `${T0 + 100}000000`);
});

test("finished runs are sent once, in order; a refused batch is sent again", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "viper-telemetry-"));
  const db = await openSqliteDatabase({ engine: path.join(dir, "engine.db"), pro: path.join(dir, "pro.db") });
  const bodies = [];
  let status = 200;
  const server = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    if (status === 200) bodies.push({ url: request.url, key: request.headers["x-key"], ...JSON.parse(body) });
    response.writeHead(status).end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.close(); await db.end(); await rm(dir, { recursive: true, force: true, maxRetries: 3 }); });

  await migrateDatabase(db);
  await db.query(`INSERT INTO viper_engine.conversations (id, actor_id, app_id, tenant_key, title, next_message_position, created_at_ms, updated_at_ms)
    VALUES ('c', 'a', 'viper-pro', '', 'SECRET_TITLE', 0, $1, $1)`, [T0]);
  const addRun = (id, state, endMs) => db.query(`INSERT INTO viper_engine.runs (id, actor_id, app_id, tenant_key, conversation_id, status, created_at_ms, updated_at_ms)
    VALUES ($1, 'a', 'viper-pro', '', 'c', $2, $3, $4)`, [id, state, T0, endMs]);
  let now = T0;
  const exporter = new TelemetryExporter(db, { url: `http://127.0.0.1:${server.address().port}/v1/traces`, headers: { "x-key": "k" }, serviceName: "viper-pro" }, () => now);
  await addRun("before", "completed", T0 - 1);
  for (let index = 0; index < 21; index++) await addRun(`r${String(index).padStart(2, "0")}`, "completed", T0 + 1000);
  await addRun("active", "running", T0 + 1000);
  now = T0 + 60_000;

  status = 503;
  await assert.rejects(exporter.flush(), /HTTP 503/);
  status = 200;
  assert.equal(await exporter.flush(), 21, "equal end times across a batch border are neither skipped nor repeated");
  assert.equal(await exporter.flush(), 0);
  assert.equal(bodies.length, 2);
  const spans = bodies.flatMap(body => body.resourceSpans[0].scopeSpans[0].spans);
  assert.equal(new Set(spans.map(span => span.spanId)).size, 21);
  assert.equal(spans.some(span => ["before", "active"].includes(attributesOf(span)["viper.run.id"])), false);
  assert.equal(bodies[0].url, "/v1/traces");
  assert.equal(bodies[0].key, "k");
  assert.doesNotMatch(JSON.stringify(bodies), /SECRET_TITLE/);
  await exporter.stop();
});
