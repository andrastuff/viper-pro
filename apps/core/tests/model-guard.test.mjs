import test from 'node:test'; import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { registerModelGuard } from '../src/auth/model-guard.ts';

test('no API key for the run model: starting a run is refused with a clear code; everything else passes', async () => {
  let configured = false;
  const asked = [];
  const app = Fastify();
  app.post('/api/v1/conversations/:conversationId/runs', async () => ({ started: true }));
  app.post('/api/v1/conversations', async () => ({ created: true }));
  app.get('/api/v1/conversations/:conversationId', async () => ({ read: true }));
  // registered after the routes, like the engine's; the check gets the request (the run may pick its own model)
  registerModelGuard(app, async (request) => { asked.push(request.url); return configured; });
  const call = (method, url) => app.inject({ method, url, payload: method === 'POST' ? {} : undefined });
  const refused = await call('POST', '/api/v1/conversations/c1/runs');
  assert.equal(refused.statusCode, 409);
  assert.equal(refused.json().error.code, 'MODEL_KEY_NOT_CONFIGURED');
  assert.deepEqual(asked, ['/api/v1/conversations/c1/runs'], 'only run starts are checked');
  assert.equal((await call('POST', '/api/v1/conversations')).statusCode, 200, 'creating a conversation is fine');
  assert.equal((await call('GET', '/api/v1/conversations/c1')).statusCode, 200);
  configured = true;
  assert.equal((await call('POST', '/api/v1/conversations/c1/runs')).statusCode, 200, 'works once a key exists');
  await app.close();
});
