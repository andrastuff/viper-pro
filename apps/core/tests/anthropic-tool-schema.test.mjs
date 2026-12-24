import assert from "node:assert/strict";
import test from "node:test";
import { wrapSmartModel } from "../src/runtime/smart-gateway.ts";

const constraints = {
  type: "object",
  additionalProperties: false,
  required: ["pattern"],
  properties: {
    pattern: { type: "string", minLength: 1, maxLength: 256, pattern: "^[a-z]+$" },
    limit: { type: "integer", minimum: 1, maximum: 200 },
    flags: { type: "object", additionalProperties: false, required: ["kind"],
      properties: { kind: { type: "string", enum: ["literal", "regex"] } } },
  },
};
// What an own tool is sent: meaningful limits, patterns, enums and required stay; redundant keywords go.
const compact = {
  type: "object",
  required: ["pattern"],
  properties: {
    pattern: { type: "string", maxLength: 256, pattern: "^[a-z]+$" },
    limit: { type: "integer", minimum: 1, maximum: 200 },
    flags: { type: "object", required: ["kind"], properties: { kind: { type: "string", enum: ["literal", "regex"] } } },
  },
};
const schema = { $schema: "http://json-schema.org/draft-07/schema#", ...constraints };
const tools = [
  { name: "os__os_grep", description: "Long baseline description", inputSchema: schema },
  { name: "external__os_grep", description: "Third-party tool", inputSchema: schema },
  { name: "os__future_tool", inputSchema: { ...schema, $schema: "https://json-schema.org/draft/2020-12/schema" } },
];
const request = { scope: { actorId: "schema-test", appId: "fixture" }, conversationId: "tool-schema-fixture",
  runId: "run-tool-schema", stepId: "step-1", modelCallId: "model-call-tool-schema", model: "m", stableToolCount: 2,
  messages: [{ id: "u1", role: "user", content: [{ type: "text", text: "Find release notes." }] }], tools,
  maxOutputTokens: 250 };

async function sentTools(provider, projected = false) {
  let captured;
  const binding = wrapSmartModel({ provider, gateway: { capabilities: {}, async generate(value) {
    captured = value;
    return { ok: true, decision: { kind: "final", content: [{ type: "text", text: "ok" }] },
      usage: { source: "provider", inputTokens: 1, outputTokens: 1, totalTokens: 2 } };
  } } });
  const messages = projected ? binding.gateway.projectObservations(request.messages, request) : request.messages;
  await binding.gateway.generate({ ...request, messages });
  assert.equal(captured.stableToolCount, 2);
  return captured.tools;
}

test("Anthropic uses compact schemas by default and preserves constraints, order, and third-party schemas", async () => {
  const outbound = await sentTools("anthropic", true);
  assert.deepEqual(outbound.map(tool => tool.name), tools.map(tool => tool.name));
  assert.deepEqual(outbound[0].inputSchema, compact);
  assert.notEqual(outbound[0].description, tools[0].description);
  assert.equal(outbound[1], tools[1]);
  // A dialect other than draft-07 is kept, the redundant keywords still go.
  assert.deepEqual(outbound[2].inputSchema, { ...compact, $schema: "https://json-schema.org/draft/2020-12/schema" });
  assert.equal(tools[0].inputSchema.$schema, "http://json-schema.org/draft-07/schema#");
  assert.deepEqual(outbound, await sentTools("anthropic"));
});

test("other providers receive the same compact catalog (schemas are paid on every call)", async () => {
  assert.deepEqual(await sentTools("qwen", true), await sentTools("anthropic", true));
});

test("a property that shares a keyword's name is kept, and a uuid keeps its format but not the long regex", async () => {
  const inputSchema = { type: "object", additionalProperties: false, properties: {
    minLength: { type: "integer" }, additionalProperties: { type: "boolean" }, pattern: { type: "string", pattern: "^a$" },
    id: { type: "string", format: "uuid", pattern: "^[0-9a-f-]{36}$" } } };
  let captured;
  const binding = wrapSmartModel({ provider: "qwen", gateway: { capabilities: {}, async generate(value) {
    captured = value;
    return { ok: true, decision: { kind: "final", content: [{ type: "text", text: "ok" }] },
      usage: { source: "provider", inputTokens: 1, outputTokens: 1, totalTokens: 2 } };
  } } });
  await binding.gateway.generate({ ...request, tools: [{ name: "agent_spawn", inputSchema }] });
  assert.deepEqual(captured.tools[0].inputSchema, { type: "object", properties: {
    minLength: { type: "integer" }, additionalProperties: { type: "boolean" }, pattern: { type: "string", pattern: "^a$" },
    id: { type: "string", format: "uuid" } } });
});
