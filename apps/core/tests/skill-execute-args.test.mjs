import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SkillEngine } from '../src/skills/index.ts';
import { registerSkillTools } from '../src/skills/mcp.ts';

/**
 * Regression guard for the CLI-flag skill dead end: skill_execute must expose an `args` channel (the runner already
 * appends options.args to argv) and skill_read must return the absolute skillDir/script paths so an agent can locate
 * scripts without guessing. A node fixture echoes process.argv so no Python/SSH dependency is needed.
 */
async function fixture(t, sql = false) {
  await fs.mkdir(path.resolve('artifacts'), { recursive: true });
  const skillsRoot = await fs.mkdtemp(path.resolve('artifacts/skill-args-'));
  const workspace = await fs.mkdtemp(path.resolve('artifacts/skill-args-ws-'));
  const skillDir = path.join(skillsRoot, 'args-fixture');
  await fs.mkdir(path.join(skillDir, 'scripts'), { recursive: true });
  await fs.writeFile(path.join(skillDir, 'SKILL.md'),
    '---\nname: args-fixture\ndescription: Echo CLI args for the skill_execute args-channel test.\n---\n# SOP\nRun with args.\n');
  await fs.writeFile(path.join(skillDir, 'scripts', 'echo.mjs'),
    'console.log(JSON.stringify({ argv: process.argv.slice(2) }));\n');
  if (sql) await fs.writeFile(path.join(skillDir, 'scripts', 'report.sql'), 'SELECT 1;\n');
  const engine = new SkillEngine(skillsRoot, { workspaceRoot: workspace });
  await engine.init();
  const skill = await engine.getSkill('args-fixture');
  assert.ok(skill, 'fixture skill loaded');
  const server = new McpServer({ name: 'skill-args-test', version: '1.0.0' });
  registerSkillTools(server, engine);
  const client = new Client({ name: 'skill-args-client', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => {
    await client.close(); await server.close();
    await fs.rm(skillsRoot, { recursive: true, force: true });
    await fs.rm(workspace, { recursive: true, force: true });
  });
  return { client, revision: skill.revision, skillDir };
}

test('skill_read returns the absolute skillDir and script paths (no guessing)', async t => {
  const { client, skillDir } = await fixture(t);
  const read = await client.callTool({ name: 'skill_read', arguments: { skill: 'args-fixture' } });
  assert.equal(read.isError, false, JSON.stringify(read.structuredContent ?? read.content));
  const sc = read.structuredContent;
  assert.ok(path.isAbsolute(sc.skillDir), 'skillDir must be absolute');
  assert.equal(sc.skillDir, skillDir);
  assert.ok(sc.scripts[0].absolutePath && path.isAbsolute(sc.scripts[0].absolutePath), 'script absolutePath exposed');
  assert.match(sc.scripts[0].absolutePath, /echo\.mjs$/);
});

test('skill_execute forwards CLI args to a flag-based skill script', async t => {
  const { client, revision } = await fixture(t);
  const args = ['--host', '10.0.0.9', '--user', 'root', '--cmd', 'uptime'];
  const res = await client.callTool({ name: 'skill_execute', arguments: { skill: 'args-fixture', revision, args } });
  assert.equal(res.isError, false, JSON.stringify(res.structuredContent ?? res.content));
  assert.equal(res.structuredContent.exitCode, 0, res.structuredContent.stderr);
  assert.deepEqual(res.structuredContent.parsedOutput.argv, args, 'the script received the CLI args');
});

test('skill_execute refuses CLI arguments for SQL before launching the interpreter', async t => {
  const { client, revision } = await fixture(t, true);
  const res = await client.callTool({ name: 'skill_execute', arguments: {
    skill: 'args-fixture', revision, script: 'scripts/report.sql', args: ['fixture'] } });
  assert.equal(res.isError, true);
  assert.match(JSON.stringify(res.content), /SQL skills do not accept CLI args/);
});
