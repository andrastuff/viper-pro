import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { probeMcpTools } from '../src/integrations/mcp/probe.ts';
import { ALL, allowsMcpTool, parseMcpHubConfig, runsWithoutApproval } from '../src/integrations/mcp/config.ts';

/** A real MCP server on loopback (stateless Streamable HTTP); `requireAuth` answers 401 like an OAuth-protected server. */
async function startServer({ requireAuth = false } = {}) {
  const httpServer = http.createServer(async (req, res) => {
    if (requireAuth && req.headers.authorization !== 'Bearer ok') { res.writeHead(401, { 'www-authenticate': 'Bearer' }).end(); return; }
    const server = new McpServer({ name: 'demo', version: '1.0.0' });
    server.registerTool('search_docs', { description: 'Cari dokumen', annotations: { readOnlyHint: true } }, async () => ({ content: [] }));
    server.registerTool('delete_page', { description: 'Hapus halaman', annotations: { readOnlyHint: false, destructiveHint: true } }, async () => ({ content: [] }));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => { void transport.handleRequest(req, res, body ? JSON.parse(body) : undefined); });
  });
  await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${httpServer.address().port}/mcp`, close: () => new Promise(resolve => httpServer.close(resolve)) };
}

test('a connector needs only a name and URL: every tool is offered, read-only hints run, the rest asks', () => {
  const [server] = parseMcpHubConfig({ servers: [{ id: 'docs', url: 'https://mcp.example.com/mcp' }] });
  assert.deepEqual(server.allow, [ALL]);
  assert.deepEqual(server.readOnly, [ALL]);
  assert.equal(allowsMcpTool(server, 'anything'), true);
  assert.equal(runsWithoutApproval(server, 'search_docs', { readOnlyHint: true }), true);
  assert.equal(runsWithoutApproval(server, 'delete_page', { readOnlyHint: false, destructiveHint: true }), false);
  assert.equal(runsWithoutApproval(server, 'lying_tool', { readOnlyHint: true, destructiveHint: true }), false, 'destructive always asks');
  assert.equal(runsWithoutApproval(server, 'no_hints', undefined), false);
  const off = { ...server, deny: ['delete_page'] };
  assert.equal(allowsMcpTool(off, 'delete_page'), false, 'a tool switched off is not offered');
});

test('older configs with explicit lists keep their exact meaning', () => {
  const [legacy] = parseMcpHubConfig({ servers: [{ id: 'notes', url: 'http://127.0.0.1:7001/mcp', allow: ['note_list', 'note_write'], readOnly: ['note_list'] }] });
  assert.equal(allowsMcpTool(legacy, 'note_list'), true);
  assert.equal(allowsMcpTool(legacy, 'other'), false);
  assert.equal(runsWithoutApproval(legacy, 'note_write', { readOnlyHint: true }), false, 'only listed tools may skip approval');
  assert.throws(() => parseMcpHubConfig({ servers: [{ id: 'bad', url: 'https://x.example/mcp', allow: ['a'], readOnly: ['b'] }] }), /subset/);
});

test('probe lists the tools of a real MCP server with their hints', async () => {
  const server = await startServer();
  try {
    const result = await probeMcpTools(server.url, undefined, 5000);
    assert.equal(result.ok, true, JSON.stringify(result));
    const byName = Object.fromEntries(result.tools.map(tool => [tool.name, tool]));
    assert.deepEqual(Object.keys(byName).sort(), ['delete_page', 'search_docs']);
    assert.equal(byName.search_docs.readOnly, true);
    assert.equal(byName.delete_page.destructive, true);
  } finally { await server.close(); }
});

test('a server that answers 401 is reported as needing a login, not as unreachable', async () => {
  const server = await startServer({ requireAuth: true });
  try {
    const refused = await probeMcpTools(server.url, undefined, 5000);
    assert.equal(refused.ok, false);
    assert.equal(refused.code, 'auth_required');
    const allowed = await probeMcpTools(server.url, 'ok', 5000);
    assert.equal(allowed.ok, true, 'the bearer token is sent');
  } finally { await server.close(); }
  const gone = await probeMcpTools('http://127.0.0.1:9/mcp', undefined, 2000);
  assert.equal(gone.ok, false);
  assert.equal(gone.code, 'unreachable');
});
