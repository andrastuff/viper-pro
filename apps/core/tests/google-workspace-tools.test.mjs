import test from 'node:test';
import assert from 'node:assert/strict';
import { registerGoogleWorkspaceTools, rawMessage } from '../src/integrations/google/workspace-tools.ts';
import { GOOGLE_WRITE_TOOLS } from '../src/integrations/google/tools.ts';
import { decideProTool } from '../src/runtime/tool-policy.ts';

function setup() {
  const tools = new Map();
  const server = { registerTool: (name, config, handler) => tools.set(name, { config, handler }) };
  const requests = [];
  const fetcher = async (url, init = {}) => {
    requests.push({ url: String(url), method: init.method ?? 'GET', headers: init.headers, body: init.body });
    const u = String(url);
    if (u.includes('/messages/send')) return Response.json({ id: 'm1', threadId: 't1' });
    if (u.includes('/drafts')) return Response.json({ id: 'd1' });
    if (u.includes('/messages?')) return Response.json({ messages: [{ id: 'abc12345' }] });
    if (u.includes('/messages/')) return Response.json({ snippet: 'hai', payload: { headers: [{ name: 'Subject', value: 'Tes' }, { name: 'From', value: 'a@b.com' }] } });
    return Response.json({});
  };
  const needs = [];
  const google = { accessToken: async (_id, services) => { needs.push(services); return 'tok'; } };
  const accounts = { byActorId: async () => ({ id: 'acc-1', onboarded: true }) };
  registerGoogleWorkspaceTools(server, { accounts, google, fetcher }, { actorId: 'actor-1', appId: 'app' });
  return { tools, requests, needs, run: (name, args) => tools.get(name).handler(args) };
}

test('registers gmail, calendar, contacts and drive tools; writes are not read-only and need approval', () => {
  const { tools } = setup();
  for (const name of ['gmail_search', 'gmail_read', 'gmail_send', 'gmail_create_draft', 'calendar_list_events', 'calendar_create_event', 'contacts_search', 'drive_search', 'drive_upload_text']) assert.ok(tools.has(name), name);
  for (const name of GOOGLE_WRITE_TOOLS.filter((tool) => tools.has(tool))) assert.equal(tools.get(name).config.annotations.readOnlyHint, false, name);
  const config = { requireDocker: false, safeMode: false, workspacePython: { installPolicy: 'auto' } };
  for (const name of ['gmail_send', 'gmail_create_draft', 'calendar_create_event', 'drive_upload_text']) assert.equal(decideProTool(config, new Set(), name), 'requires_approval', name);
  assert.equal(decideProTool(config, new Set(['gmail_search']), 'gmail_search'), 'execute');
});

test('gmail_send posts a base64url MIME message with the gmail scope', async () => {
  const { run, requests, needs } = setup();
  const result = await run('gmail_send', { to: ['rachmad.mahendra@duluin.com'], subject: 'Tes Viper', body: 'Halo dari Viper' });
  assert.equal(result.structuredContent.ok, true);
  assert.deepEqual(needs[0], ['gmail']);
  const raw = JSON.parse(requests[0].body).raw;
  const mime = Buffer.from(raw, 'base64url').toString('utf8');
  assert.match(mime, /^To: rachmad\.mahendra@duluin\.com/);
  assert.match(mime, /Subject: Tes Viper/);
});

test('rawMessage encodes non-ASCII subjects and rejects header injection through the schema', async () => {
  const mime = Buffer.from(rawMessage({ to: ['a@b.com'], subject: 'Halo ✓', body: 'x' }), 'base64url').toString('utf8');
  assert.match(mime, /Subject: =\?UTF-8\?B\?/);
  const { tools } = setup();
  const schema = tools.get('gmail_send').config.inputSchema;
  assert.equal(schema.safeParse({ to: ['a@b.com'], subject: 'x\r\nBcc: evil@x.com', body: 'y' }).success, false);
  assert.equal(schema.safeParse({ to: ['not-an-email'], subject: 'x', body: 'y' }).success, false);
});

test('rawMessage sends multipart/alternative when html is given, plain text otherwise', async () => {
  const plain = Buffer.from(rawMessage({ to: ['a@b.com'], subject: 's', body: 'hai' }), 'base64url').toString('utf8');
  assert.match(plain, /Content-Type: text\/plain; charset=UTF-8/);
  assert.doesNotMatch(plain, /multipart\/alternative/);
  const mime = Buffer.from(rawMessage({ to: ['a@b.com'], subject: 's', body: 'hai', html: '<p><b>hai</b></p>' }), 'base64url').toString('utf8');
  assert.match(mime, /Content-Type: multipart\/alternative; boundary="viper-/);
  assert.match(mime, /Content-Type: text\/html; charset=UTF-8/);
  const htmlPart = mime.split('Content-Type: text/html; charset=UTF-8')[1].split(/\r\n\r\n/)[1].split(/\r\n--/)[0].replace(/\r\n/g, '');
  assert.equal(Buffer.from(htmlPart, 'base64').toString('utf8'), '<p><b>hai</b></p>');
  const schema = setup().tools.get('gmail_send').config.inputSchema;
  assert.equal(schema.safeParse({ to: ['a@b.com'], subject: 's', body: 'y', html: '<p>x</p>' }).success, true);
});
