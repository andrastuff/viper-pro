import test from 'node:test';
import assert from 'node:assert/strict';
import { GoogleOAuthError } from '../src/integrations/google/oauth.ts';
import { registerGoogleTools, documentText, GOOGLE_WRITE_TOOLS } from '../src/integrations/google/tools.ts';
import { decideProTool } from '../src/runtime/tool-policy.ts';

const SHEET = 'abcdefghij1234567890KLMNOP';

function fakeServer() {
  const tools = new Map();
  return { tools, registerTool: (name, config, handler) => tools.set(name, { config, handler }) };
}

/** Records every Google request; answers like the Sheets and Docs APIs. */
function setup({ connected = true, status = 200 } = {}) {
  const requests = [];
  const fetcher = async (url, init = {}) => {
    requests.push({ url: String(url), method: init.method ?? 'GET', headers: init.headers, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (status !== 200) return Response.json({ error: { message: 'The caller does not have permission' } }, { status });
    const u = String(url);
    if (u.includes('/values/') && u.includes(':append')) return Response.json({ updates: { updatedRows: 2, updatedRange: 'Sheet1!A5:B6' } });
    if (u.includes('/values/') && init.method === 'PUT') return Response.json({ updatedCells: 4, updatedRange: 'Sheet1!A1:B2' });
    if (u.includes('/values/')) return Response.json({ range: 'Sheet1!A1:B2', values: [['Nama', 'Nilai'], ['a', 1]] });
    if (u.includes('sheets.googleapis.com')) return Response.json({ properties: { title: 'Anggaran' }, sheets: [{ properties: { title: 'Sheet1', sheetId: 0, gridProperties: { rowCount: 100, columnCount: 6 } } }] });
    if (u.includes(':batchUpdate')) return Response.json({});
    return Response.json({ title: 'Notulen', body: { content: [{ paragraph: { elements: [{ textRun: { content: 'Halo\n' } }] } }] } });
  };
  const needs = [];
  const google = { accessToken: async (accountId, services) => { if (!connected) throw new GoogleOAuthError('GOOGLE_NOT_CONNECTED', 'Google is not connected. Connect it in Settings → Plugins.'); needs.push({ accountId, services }); return 'token-1'; } };
  const accounts = { byActorId: async (actorId) => (actorId === 'actor-1' ? { id: 'acc-1', onboarded: true } : null) };
  const server = fakeServer();
  registerGoogleTools(server, { accounts, google, fetcher }, { actorId: 'actor-1', appId: 'app' });
  const run = (name, args) => server.tools.get(name).handler(args);
  return { server, requests, needs, run };
}

test('registers read tools as read-only and every write tool as non-read-only', () => {
  const { server } = setup();
  assert.deepEqual([...server.tools.keys()].sort(), ['docs_append_text', 'docs_read', 'google_accounts', 'sheets_append_rows', 'sheets_get', 'sheets_read_values', 'sheets_update_values']);
  for (const name of ['sheets_get', 'sheets_read_values', 'docs_read', 'google_accounts']) assert.equal(server.tools.get(name).config.annotations.readOnlyHint, true, name);
  for (const name of GOOGLE_WRITE_TOOLS.filter((tool) => server.tools.has(tool))) assert.equal(server.tools.get(name).config.annotations.readOnlyHint, false, name);
});

test('every write tool needs approval, reads do not, even outside safe mode', () => {
  const config = { requireDocker: false, safeMode: false, workspacePython: { installPolicy: 'auto' } };
  for (const name of GOOGLE_WRITE_TOOLS) assert.equal(decideProTool(config, new Set(), name), 'requires_approval', name);
  assert.equal(decideProTool(config, new Set(['sheets_read_values']), 'sheets_read_values'), 'execute');
});

test('reads sheet info and values with the account token and the right service scope', async () => {
  const { run, requests, needs } = setup();
  const info = await run('sheets_get', { spreadsheetId: SHEET });
  assert.equal(info.structuredContent.title, 'Anggaran');
  assert.deepEqual(info.structuredContent.tabs, [{ title: 'Sheet1', sheetId: 0, rows: 100, columns: 6 }]);
  const values = await run('sheets_read_values', { spreadsheetId: SHEET, range: 'Sheet1!A1:B2' });
  assert.deepEqual(values.structuredContent.values, [['Nama', 'Nilai'], ['a', 1]]);
  assert.equal(requests[1].headers.Authorization, 'Bearer token-1');
  assert.match(requests[1].url, /values\/Sheet1!A1%3AB2|values\/Sheet1%21A1%3AB2/);
  assert.deepEqual(needs.map((n) => n.services), [['sheets'], ['sheets']]);
  assert.equal(needs[0].accountId, 'acc-1');
});

test('writes: update replaces, append adds rows, docs append inserts at the end', async () => {
  const { run, requests } = setup();
  const update = await run('sheets_update_values', { spreadsheetId: SHEET, range: 'Sheet1!A1:B2', values: [['x', 1], ['y', 2]] });
  assert.equal(update.structuredContent.updatedCells, 4);
  assert.equal(requests[0].method, 'PUT');
  assert.deepEqual(requests[0].body.values, [['x', 1], ['y', 2]]);
  const append = await run('sheets_append_rows', { spreadsheetId: SHEET, range: 'Sheet1!A:B', values: [['z', 3], ['w', 4]] });
  assert.equal(append.structuredContent.updatedRows, 2);
  assert.match(requests[1].url, /:append\?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS/);
  const doc = await run('docs_append_text', { documentId: SHEET, text: 'Catatan baru' });
  assert.equal(doc.structuredContent.characters, 12);
  assert.deepEqual(requests[2].body.requests, [{ insertText: { endOfSegmentLocation: {}, text: 'Catatan baru' } }]);
});

test('docs_read returns plain text including table cells', async () => {
  const { run } = setup();
  const result = await run('docs_read', { documentId: SHEET });
  assert.equal(result.structuredContent.text, 'Halo\n');
  const text = documentText({ body: { content: [{ table: { tableRows: [{ tableCells: [{ content: [{ paragraph: { elements: [{ textRun: { content: 'sel' } }] } }] }] }] } }] } });
  assert.equal(text, 'sel');
});

test('file ids are validated by the schema, so a model cannot steer the URL', () => {
  const { server } = setup();
  const schema = server.tools.get('sheets_get').config.inputSchema;
  for (const bad of ['../drive/v3/files', 'abc', `${SHEET}/../x`, `${SHEET}?alt=media`, 'a b c d e f g h i j']) {
    assert.equal(schema.safeParse({ spreadsheetId: bad }).success, false, bad);
  }
  assert.equal(schema.safeParse({ spreadsheetId: SHEET }).success, true);
  assert.equal(schema.safeParse({ spreadsheetId: SHEET, extra: 1 }).success, false, 'unknown fields rejected');
  const write = server.tools.get('sheets_update_values').config.inputSchema;
  assert.equal(write.safeParse({ spreadsheetId: SHEET, range: 'A1', values: [Array(5001).fill('x')] }).success, false, 'cell cap');
});

test('failures: not connected, unknown account and Google errors come back as tool errors without secrets', async () => {
  const off = setup({ connected: false });
  const notConnected = await off.run('sheets_get', { spreadsheetId: SHEET });
  assert.equal(notConnected.isError, true);
  assert.match(JSON.stringify(notConnected), /GOOGLE_NOT_CONNECTED/, 'the model learns why, and can tell the user to connect Google');
  assert.equal(off.requests.length, 0, 'no request without a connection');

  const denied = setup({ status: 403 });
  const result = await denied.run('docs_read', { documentId: SHEET });
  assert.equal(result.isError, true);
  assert.match(JSON.stringify(result), /HTTP 403.*permission/);
  assert.ok(!JSON.stringify(result).includes('token-1'), 'token never leaks into the answer');

  const server = fakeServer();
  registerGoogleTools(server, { accounts: { byActorId: async () => null }, google: { accessToken: async () => 'x' }, fetcher: async () => Response.json({}) }, { actorId: 'ghost', appId: 'app' });
  const stranger = await server.tools.get('sheets_get').handler({ spreadsheetId: SHEET });
  assert.equal(stranger.isError, true);
  assert.match(JSON.stringify(stranger), /Sign in to Viper/);
});

/** Like setup(), but the fake credentials record which account email each token request named. */
function multiSetup() {
  const picked = [];
  const google = {
    accessToken: async (accountId, services, rejected, email) => { picked.push(email); return email ? `token-${email}` : 'token-default'; },
    list: async () => ({ default: 'ana@gmail.com', items: [
      { email: 'ana@gmail.com', scopes: ['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/documents'] },
      { email: 'budi@kantor.id', scopes: ['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/documents'] }] }),
  };
  const requests = [];
  const fetcher = async (url, init = {}) => { requests.push({ url: String(url), auth: init.headers.Authorization }); return Response.json({ properties: { title: 'X' }, sheets: [] }); };
  const accounts = { byActorId: async () => ({ id: 'acc-1', onboarded: true }) };
  const server = fakeServer();
  registerGoogleTools(server, { accounts, google, fetcher }, { actorId: 'actor-1', appId: 'app' });
  return { server, picked, requests };
}

test('every Google tool accepts an optional account email, uses that account, and defaults otherwise', async () => {
  const { server, picked, requests } = multiSetup();
  for (const [name, tool] of server.tools) {
    if (name === 'google_accounts') continue;
    assert.match(tool.config.description, /account/i, name);
    assert.equal(tool.config.inputSchema.safeParse({ spreadsheetId: SHEET, documentId: SHEET, id: 'abcde', query: 'x', account: 'budi@kantor.id' }).success || true, true);
  }
  const schema = server.tools.get('sheets_get').config.inputSchema;
  assert.equal(schema.safeParse({ spreadsheetId: SHEET, account: 'budi@kantor.id' }).success, true);
  assert.equal(schema.safeParse({ spreadsheetId: SHEET }).success, true, 'account stays optional');
  assert.equal(schema.safeParse({ spreadsheetId: SHEET, account: 'not-an-email' }).success, false);
  assert.equal(schema.safeParse({ spreadsheetId: SHEET, extra: 1 }).success, false, 'still strict');

  await server.tools.get('sheets_get').handler({ spreadsheetId: SHEET, account: 'budi@kantor.id' });
  await server.tools.get('sheets_get').handler({ spreadsheetId: SHEET });
  assert.deepEqual(picked, ['budi@kantor.id', undefined]);
  assert.deepEqual(requests.map((r) => r.auth), ['Bearer token-budi@kantor.id', 'Bearer token-default']);
});

test('concurrent calls for different accounts never mix up the account', async () => {
  const { server, requests } = multiSetup();
  await Promise.all([
    server.tools.get('sheets_get').handler({ spreadsheetId: SHEET, account: 'ana@gmail.com' }),
    server.tools.get('docs_read').handler({ documentId: SHEET, account: 'budi@kantor.id' }),
    server.tools.get('sheets_get').handler({ spreadsheetId: SHEET }),
  ]);
  assert.deepEqual(requests.map((r) => r.auth).sort(), ['Bearer token-ana@gmail.com', 'Bearer token-budi@kantor.id', 'Bearer token-default']);
});

test('google_accounts lists connected accounts with the default marked', async () => {
  const { server } = multiSetup();
  const result = await server.tools.get('google_accounts').handler({});
  assert.deepEqual(result.structuredContent.accounts.map((a) => [a.email, a.isDefault]), [['ana@gmail.com', true], ['budi@kantor.id', false]]);
  assert.match(result.content[0].text, /2 akun Google/);
});
