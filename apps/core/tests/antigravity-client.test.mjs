import test from "node:test";
import assert from "node:assert/strict";
import { AntigravityClient } from "../src/models/antigravity/client.ts";

test("client uses the requesting user's token and does not expose it in errors", async () => {
  const calls = [], scope = { actorId: 'alice', appId: 'app' };
  const client = new AntigravityClient({ clientId: 'id', clientSecret: 'secret', tokens: { load: async input => {
    assert.equal(input, scope); return 'refresh-fixture';
  } }, fetcher: async (url, options) => {
    calls.push({ url: String(url), options });
    if (calls.length === 1) return Response.json({ access_token: 'access-fixture' });
    if (calls.length === 2) return Response.json({ cloudaicompanionProject: 'project' });
    return Response.json({ response: { candidates: [] } });
  } });
  await client.generate(scope, 'gemini-test', { contents: [] }, 'request');
  assert.match(calls[0].url, /^https:\/\/oauth2\.googleapis\.com\//);
  assert.equal(calls[1].options.headers.authorization, 'Bearer access-fixture');
  assert.equal(JSON.parse(calls[2].options.body).project, 'project');
  const fail = new AntigravityClient({ clientId: 'id', clientSecret: 'secret', tokens: { load: async () => 'refresh-fixture' },
    fetcher: async () => new Response('secret body', { status: 403 }) });
  await assert.rejects(fail.generate(scope, 'x', {}, 'id'), error => /HTTP 403/.test(error.message) && !error.message.includes('secret'));
});

test("model discovery is scoped and returns bounded model identifiers", async () => {
  let count = 0;
  const client = new AntigravityClient({ clientId: 'id', clientSecret: 'secret', tokens: { load: async () => 'refresh-fixture' },
    fetcher: async () => {
      count++;
      if (count === 1) return Response.json({ access_token: 'access-fixture' });
      if (count === 2) return Response.json({ cloudaicompanionProject: 'project' });
      return Response.json({ models: { 'gemini-valid': {}, 'bad model': {} } });
    } });
  assert.deepEqual(await client.models({ actorId: 'alice', appId: 'app' }), ['gemini-valid']);
});
