import assert from "node:assert/strict";
import test from "node:test";
import { wrapSmartModel } from "../src/runtime/smart-gateway.ts";

const setting = "VIPER_ANTHROPIC_SLIM_TOOL_SCHEMAS";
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

async function sentTools(provider, enabled, projected = false) {
  const previous = process.env[setting];
  try {
    if (enabled) process.env[setting] = "true";
    else delete process.env[setting];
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
  } finally {
    if (previous === undefined) delete process.env[setting];
    else process.env[setting] = previous;
  }
}

test("Anthropic opt-in preserves semantic constraints, order, original and third-party schemas", async () => {
  const outbound = await sentTools("anthropic", true, true);
  assert.deepEqual(outbound.map(tool => tool.name), tools.map(tool => tool.name));
  assert.deepEqual(outbound[0].inputSchema, constraints);
  assert.notEqual(outbound[0].description, tools[0].description);
  assert.equal(outbound[1], tools[1]);
  assert.equal(outbound[2], tools[2]);
  assert.equal(tools[0].inputSchema.$schema, "http://json-schema.org/draft-07/schema#");
  assert.deepEqual(outbound, await sentTools("anthropic", true));
});

test("omitted flag and a different provider send the existing catalog", async () => {
  assert.equal(await sentTools("anthropic", false), tools);
  assert.equal(await sentTools("qwen", true), tools);
});
