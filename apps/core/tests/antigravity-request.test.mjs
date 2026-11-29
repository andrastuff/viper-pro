import test from "node:test";
import assert from "node:assert/strict";
import { toAntigravityRequest } from "../src/models/antigravity/request.ts";

test("replays the original signature and tool result in a later model request", async () => {
  const request = { scope: { actorId: 'a', appId: 'app' }, conversationId: 'conversation', maxOutputTokens: 100,
    tools: [], messages: [{ role: 'system', content: [{ type: 'text', text: 'system' }] },
      { role: 'assistant', content: [], toolCalls: [{ id: 'call', name: 'lookup', arguments: { x: 1 } }] },
      { role: 'tool', toolCallId: 'call', outcome: 'success', content: [{ type: 'text', text: 'found' }] }] };
  const load = async (scope, conversation, call) => {
    assert.equal(conversation, 'conversation'); assert.equal(call, 'call');
    return JSON.stringify({ signature: 'signed', providerId: 'native' });
  };
  const result = await toAntigravityRequest(request, { load });
  assert.equal(result.contents[0].parts[0].thoughtSignature, 'signed');
  assert.deepEqual(result.contents[1].parts[0].functionResponse, { name: 'lookup', id: 'native', response: { outcome: 'success', output: 'found' } });
  // Unsigned calls (engine-synthesized or from another provider) are replayed as text, never as functionCall.
  const unsigned = await toAntigravityRequest(request, { load: async () => null });
  assert.equal(unsigned.contents[0].parts[0].functionCall, undefined);
  assert.match(unsigned.contents[0].parts[0].text, /tool call lookup/);
  assert.match(unsigned.contents[1].parts[0].text, /tool result lookup success\]\nfound/);
});

test("tool schemas are reduced to the Gemini-supported subset", async () => {
  const tools = [{ name: 't', description: 'd', inputSchema: { $schema: 'x', type: 'object', additionalProperties: false,
    properties: { a: { type: ['string', 'null'] }, b: { const: 'k' }, c: { type: 'array', items: { type: 'object', additionalProperties: {} } } },
    required: ['a', 'missing'] } }];
  const result = await toAntigravityRequest({ scope: { actorId: 'a', appId: 'app' }, conversationId: 'c', maxOutputTokens: 1,
    tools, messages: [{ role: 'user', content: [{ type: 'text', text: 'hai' }] }] }, { load: async () => null });
  const params = result.tools[0].functionDeclarations[0].parameters;
  assert.equal(params.$schema, undefined); assert.equal(params.additionalProperties, undefined);
  assert.deepEqual(params.properties.a, { type: 'string', nullable: true });
  assert.deepEqual(params.properties.b, { enum: ['k'], type: 'string' });
  assert.deepEqual(params.properties.c.items, { type: 'object', properties: {} });
  assert.deepEqual(params.required, ['a']);
});

test("replays parallel sibling calls without duplicating thoughtSignature", async () => {
  const store = new Map([
    ['c1', JSON.stringify({ signature: 'sig-1', providerId: 'id-1' })],
    ['c2', JSON.stringify({ signature: null, batchSibling: true, providerId: 'id-2' })],
  ]);
  const result = await toAntigravityRequest({
    scope: { actorId: 'a', appId: 'app' },
    conversationId: 'conv',
    maxOutputTokens: 100,
    tools: [],
    messages: [
      { role: 'assistant', content: [], toolCalls: [
        { id: 'c1', name: 'os_info', arguments: {} },
        { id: 'c2', name: 'os_process_list', arguments: {} },
      ] },
      { role: 'tool', toolCallId: 'c1', outcome: 'success', content: [{ type: 'text', text: 'win' }] },
      { role: 'tool', toolCallId: 'c2', outcome: 'success', content: [{ type: 'text', text: 'pids' }] },
    ],
  }, { load: async (_s, _c, id) => store.get(id) ?? null });
  assert.equal(result.contents[0].parts[0].thoughtSignature, 'sig-1');
  assert.equal(result.contents[0].parts[1].thoughtSignature, undefined);
  assert.deepEqual(result.contents[0].parts[1].functionCall, { name: 'os_process_list', args: {}, id: 'id-2' });
  assert.deepEqual(result.contents[2].parts[0].functionResponse, { name: 'os_process_list', id: 'id-2', response: { outcome: 'success', output: 'pids' } });
});

test("maps inline image and reference audio blocks to Gemini inlineData and fileData parts", async () => {
  const result = await toAntigravityRequest({
    scope: { actorId: 'a', appId: 'app' },
    conversationId: 'conv-media',
    maxOutputTokens: 100,
    tools: [],
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: 'Lihat gambar ini' },
        { type: 'image', source: { kind: 'inline', mediaType: 'image/png', encoding: 'base64', data: 'AQID' } },
        { type: 'audio', source: { kind: 'reference', mediaType: 'audio/mp3', uri: 'https://example.com/a.mp3' } },
      ],
    }],
  }, { load: async () => null });
  assert.deepEqual(result.contents[0].parts, [
    { text: 'Lihat gambar ini' },
    { inlineData: { mimeType: 'image/png', data: 'AQID' } },
    { fileData: { mimeType: 'audio/mp3', fileUri: 'https://example.com/a.mp3' } },
  ]);
});

test("maps effort levels to Gemini thinkingConfig.thinkingBudget", async () => {
  const baseReq = {
    scope: { actorId: 'a', appId: 'app' },
    conversationId: 'conv-effort',
    maxOutputTokens: 100,
    tools: [],
    messages: [{ role: 'user', content: [{ type: 'text', text: 'halo' }] }],
  };
  const none = await toAntigravityRequest(baseReq, { load: async () => null });
  assert.equal(none.generationConfig.thinkingConfig, undefined);

  const low = await toAntigravityRequest(baseReq, { load: async () => null }, 'low');
  assert.deepEqual(low.generationConfig.thinkingConfig, { thinkingBudget: 1024 });

  const medium = await toAntigravityRequest(baseReq, { load: async () => null }, 'medium');
  assert.deepEqual(medium.generationConfig.thinkingConfig, { thinkingBudget: 8192 });

  const high = await toAntigravityRequest(baseReq, { load: async () => null }, 'high');
  assert.deepEqual(high.generationConfig.thinkingConfig, { thinkingBudget: 24576 });
});
