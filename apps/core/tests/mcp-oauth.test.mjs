import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { SecretBox } from '../src/auth/crypto.ts';
import { McpLoginRequired, McpOAuth } from '../src/integrations/mcp/oauth.ts';
import { probeMcpTools } from '../src/integrations/mcp/probe.ts';

const REDIRECT = 'http://localhost:3100/api/integrations/mcp/callback';

/** A standard OAuth-protected MCP server: resource + AS metadata, dynamic registration, PKCE S256, refresh. */
async function startProtectedServer() {
  const issued = { codes: new Map(), tokens: new Set(), registrations: 0, refreshes: 0, revocations: 0 };
  let base = '';
  const json = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  const read = req => new Promise(resolve => { let body = ''; req.on('data', c => { body += c; }); req.on('end', () => resolve(body)); });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, base);
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return json(res, 200, { resource: `${base}/mcp`, authorization_servers: [base] });
    if (url.pathname.startsWith('/.well-known/oauth-authorization-server') || url.pathname.startsWith('/.well-known/openid-configuration')) {
      return json(res, 200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`,
        revocation_endpoint: `${base}/revoke`, response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], grant_types_supported: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_methods_supported: ['none'] });
    }
    if (url.pathname === '/register') { issued.registrations += 1; const meta = JSON.parse(await read(req)); return json(res, 201, { ...meta, client_id: 'client-1' }); }
    if (url.pathname === '/authorize') {
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
      const code = `code-${issued.codes.size + 1}`;
      issued.codes.set(code, url.searchParams.get('code_challenge'));
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.searchParams.set('code', code); back.searchParams.set('state', url.searchParams.get('state'));
      return res.writeHead(302, { location: back.toString() }).end();
    }
    if (url.pathname === '/token') {
      const form = new URLSearchParams(await read(req));
      if (form.get('grant_type') === 'authorization_code') {
        const challenge = issued.codes.get(form.get('code'));
        const proof = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        if (!challenge || challenge !== proof) return json(res, 400, { error: 'invalid_grant' });
        issued.codes.delete(form.get('code'));
        issued.tokens.add('at-1');
        return json(res, 200, { access_token: 'at-1', token_type: 'Bearer', expires_in: 3600, refresh_token: 'rt-1' });
      }
      if (form.get('grant_type') === 'refresh_token' && form.get('refresh_token') === 'rt-1') {
        issued.refreshes += 1; const token = `at-${issued.refreshes + 1}`; issued.tokens.add(token);
        return json(res, 200, { access_token: token, token_type: 'Bearer', expires_in: 3600, refresh_token: 'rt-1' });
      }
      return json(res, 400, { error: 'invalid_grant' });
    }
    if (url.pathname === '/revoke') {
      const form = new URLSearchParams(await read(req));
      const token = form.get('token');
      if (token) issued.tokens.delete(token);
      issued.revocations += 1;
      return json(res, 200, {});
    }
    if (url.pathname === '/mcp') {
      const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
      if (!issued.tokens.has(token)) {
        return res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` }).end();
      }
      const mcp = new McpServer({ name: 'protected', version: '1.0.0' });
      mcp.registerTool('list_zones', { description: 'Daftar zona', annotations: { readOnlyHint: true } }, async () => ({ content: [] }));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => { void transport.close(); void mcp.close(); });
      await mcp.connect(transport);
      const body = await read(req);
      return transport.handleRequest(req, res, body ? JSON.parse(body) : undefined);
    }
    res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  return { base, issued, close: () => new Promise(resolve => server.close(resolve)) };
}

function memoryStore() {
  const settings = new Map();
  return { settings, setting: async key => settings.get(key) ?? null, saveSetting: async (key, value) => { settings.set(key, value); } };
}

/** The browser leg: follow the authorization URL and read code + state from the redirect. */
async function consent(authUrl) {
  const response = await fetch(authUrl, { redirect: 'manual' });
  const back = new URL(response.headers.get('location'));
  assert.equal(`${back.origin}${back.pathname}`, REDIRECT);
  return { code: back.searchParams.get('code'), state: back.searchParams.get('state') };
}

test('standard MCP OAuth: discovery, dynamic registration, PKCE login, sealed tokens, tools with the token, refresh', async () => {
  const remote = await startProtectedServer();
  const store = memoryStore();
  let clock = 1_000_000;
  const oauth = new McpOAuth(store, new SecretBox('test-secret'), fetch, () => clock);
  const server = { id: 'cf', url: `${remote.base}/mcp`, enabled: true, roles: ['owner'], allow: ['*'], deny: [], readOnly: ['*'], auth: { kind: 'oauth' } };
  try {
    assert.equal((await probeMcpTools(server.url, undefined, 5000)).code, 'auth_required', 'the server wants a login');
    assert.equal(await oauth.connected('acc-1', server), false);
    await assert.rejects(oauth.accessToken('acc-1', server), McpLoginRequired);

    const authUrl = await oauth.begin('acc-1', server, REDIRECT);
    assert.match(authUrl, /\/authorize\?/);
    assert.equal(remote.issued.registrations, 1, 'dynamic client registration');
    const { code, state } = await consent(authUrl);
    await assert.rejects(oauth.complete('acc-2', code, state), /kedaluwarsa|tidak dikenal/, 'state is bound to the account that started');

    const again = await consent(await oauth.begin('acc-1', server, REDIRECT));
    assert.equal(remote.issued.registrations, 1, 'the registered client is reused');
    await oauth.complete('acc-1', again.code, again.state);
    assert.equal(await oauth.connected('acc-1', server), true);
    assert.equal(await oauth.accessToken('acc-1', server), 'at-1');
    const sealed = [...store.settings.values()].join(' ');
    assert.ok(!sealed.includes('at-1') && !sealed.includes('rt-1'), 'tokens are stored sealed, never in clear');

    const listed = await probeMcpTools(server.url, await oauth.accessToken('acc-1', server), 5000);
    assert.equal(listed.ok, true, JSON.stringify(listed));
    assert.deepEqual(listed.tools.map(tool => tool.name), ['list_zones']);

    clock += 3600_000; // expired: refreshed with the refresh token
    assert.equal(await oauth.accessToken('acc-1', server), 'at-2');
    assert.equal(remote.issued.refreshes, 1);
    assert.equal(await oauth.accessToken('acc-1', server, 'at-2'), 'at-3', 'a token the server rejected is replaced');
    assert.equal(remote.issued.refreshes, 2);

    const fresh = new McpOAuth(store, new SecretBox('test-secret'), fetch, () => clock);
    assert.equal(await fresh.connected('acc-1', server), true, 'survives a restart (sealed in settings)');
    await oauth.disconnect('acc-1', 'cf', server.url);
    assert.equal(await oauth.connected('acc-1', server), false);
    assert.equal(remote.issued.revocations, 1, 'remote revocation endpoint called on disconnect');
    assert.equal(remote.issued.tokens.has('at-3'), false, 'access token removed remotely');
  } finally { await remote.close(); }
});
