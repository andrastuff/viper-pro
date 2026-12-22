// skill_list reports how many skills match and how many are installed, so "how many skills" needs no shell digging.
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startOsMcpHttpServer } from '../src/server/os-mcp-server.ts';
import { SkillEngine } from '../src/skills/index.ts';

test('skill_list returns total and catalogSize next to the page', async () => {
  const workspace = await fs.mkdtemp(path.resolve('artifacts/skill-total-'));
  const skills = new SkillEngine('skills', { workspaceRoot: workspace });
  const host = await startOsMcpHttpServer(0, '127.0.0.1', { workspaceRoot: workspace, skills });
  const client = new Client({ name: 'skill-total', version: '1' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(host.url), { requestInit: { headers: { authorization: 'Bearer ' + host.accessToken } } }));
    const page = (await client.callTool({ name: 'skill_list', arguments: { limit: 2 } })).structuredContent;
    assert.equal(page.items.length, 2);
    assert.ok(Number.isInteger(page.catalogSize) && page.catalogSize >= 3, 'catalogSize counts installed skills');
    assert.equal(page.total, page.catalogSize, 'no query: every skill matches');
    assert.equal(page.hasMore, true);
    const filtered = (await client.callTool({ name: 'skill_list', arguments: { query: 'python' } })).structuredContent;
    assert.equal(filtered.catalogSize, page.catalogSize);
    assert.ok(filtered.total >= 1 && filtered.total <= filtered.catalogSize);
  } finally {
    await client.close().catch(() => {});
    await host.close();
    await fs.rm(workspace, { recursive: true, force: true });
  }
});
