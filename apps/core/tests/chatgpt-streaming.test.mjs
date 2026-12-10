import test from 'node:test';
import assert from 'node:assert/strict';
import { ChatGptPlanGateway } from '../src/models/chatgpt/gateway.ts';
import { readCompletedResponse } from '../src/models/chatgpt/stream.ts';
import { ResilientModelGateway } from '../src/models/resilient-gateway.ts';

const replay = { load: async () => null, capture: async (_scope, _conversation, value) => value };
const scope = { actorId: 'user-1', appId: 'app' };
const request = { scope, conversationId: 'conversation-1', modelCallId: 'model_call-1', model: 'model', messages: [], tools: [] };
const completed = '{"type":"response.completed","response":{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"ok"}]}]}}';

test('ChatGPT plan gateway advertises streaming and relays SSE progress as reasoning pulses', async () => {
  const gateway = new ChatGptPlanGateway(async () => 'secret', replay, async () => new Response(
    `data: {"type":"response.created"}\n\ndata: {"type":"response.output_text.delta","delta":"x"}\n\ndata: ${completed}\n\n`));
  assert.equal(gateway.capabilities.streaming, true);
  const events = [];
  const result = await gateway.generate(request, { onEvent: event => { events.push(event); } });
  assert.equal(result.ok, true);
  assert.equal(events.length, 3);
  assert.ok(events.every(event => event.type === 'reasoning_delta' && event.modelCallId === 'model_call-1'));
});

test('readCompletedResponse pulses once per SSE event and still returns only the completed response', async () => {
  let pulses = 0;
  const value = await readCompletedResponse(new Response(`data: {"type":"response.created"}\n\ndata: ${completed}\n\n`),
    async () => { pulses += 1; });
  assert.equal(value.status, 'completed');
  assert.equal(pulses, 2);
});

test('response.completed resolves and closes the reader before transport EOF', { timeout: 2000 }, async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(`data: ${completed}\n\n`)); },
    cancel() { cancelled = true; },
  });
  const value = await readCompletedResponse(new Response(stream));
  assert.equal(value.status, 'completed');
  assert.equal(cancelled, true);
});

test('a live but slow ChatGPT stream is not aborted by the first-event timeout (P1-E2)', async () => {
  // First event arrives immediately, completion 300ms later. Without streaming pulses the resilient gateway sees no
  // event and cuts the call at firstEventTimeoutMs=100; with pulses the idle timer (500ms) covers the gap.
  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(encoder.encode('data: {"type":"response.created"}\n\n'));
      await new Promise(resolve => setTimeout(resolve, 300));
      controller.enqueue(encoder.encode(`data: ${completed}\n\n`));
      controller.close();
    },
  });
  const chatgpt = new ChatGptPlanGateway(async () => 'secret', replay, async () => new Response(stream));
  const gateway = new ResilientModelGateway(chatgpt, { now: () => Date.now() },
    { idleTimeoutMs: 500, firstEventTimeoutMs: 100, retries: 0, backoffMs: 1 });
  const result = await gateway.generate(request, {});
  assert.equal(result.ok, true, JSON.stringify(result.ok ? 'ok' : result.error));
});
