import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import path from 'node:path'; import os from 'node:os';
import { checkProfiles, loadCustomProfiles, saveCustomProfiles } from '../src/agents/custom-profiles.ts';
import { allProfiles } from '../src/agents/all-profiles.ts';
import { clearSkillProfileCache } from '../src/agents/skill-profiles.ts';
import { profileMetrics } from '../src/agents/routes.ts';
import { engineTransactionStores, parseId, scopeFromAuthenticatedIdentity } from 'viper-engine';
import { proTransaction } from '../src/runtime/database.ts';
import { says, settleRun, withDatabase } from './fixtures/settle-run.mjs';

const good = { name: 'translator', description: 'translates documents into English', instructions: 'Translate faithfully; keep formatting.',
  tier: 'fast', tools: ['os_file_read', 'os_grep'] };

test('custom profiles: valid list passes; built-in names, duplicates, unknown tools and undeclared writers are refused', () => {
  assert.equal(checkProfiles({ profiles: [good] }).ok, true);
  const refused = (profiles) => { const result = checkProfiles({ profiles }); assert.equal(result.ok, false); return result.message; };
  assert.match(refused([{ ...good, name: 'explorer' }]), /bawaan/);
  assert.match(refused([good, good]), /dua kali/);
  assert.match(refused([{ ...good, tools: ['os_file_read', 'rm_rf_everything'] }]), /tidak dikenal/);
  assert.match(refused([{ ...good, tools: ['os_file_write'] }]), /mengubah/);
  assert.match(refused([{ ...good, tools: ['os_shell_exec'] }]), /mengubah/);
  assert.equal(checkProfiles({ profiles: [{ ...good, tools: ['os_file_write'], writes: true }] }).ok, true);
  assert.equal(checkProfiles({ profiles: [{ ...good, extra: 1 }] }).ok, false, 'unknown fields are refused');
  assert.equal(checkProfiles({ profiles: [{ ...good, name: 'Bad Name' }] }).ok, false);
});

test('custom profiles: saved atomically, loaded back, merged after the built-ins; a broken file means none', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-agents-'));
  const file = path.join(dir, 'agents.json');
  try {
    assert.deepEqual(loadCustomProfiles(file), []);
    await saveCustomProfiles([good], file);
    assert.deepEqual(loadCustomProfiles(file).map(p => p.name), ['translator']);
    assert.deepEqual(allProfiles({ customFile: file, skillsDir: path.join(dir, "no-skills") }).map(p => p.name).slice(-2), ['general', 'translator']);
    await fs.writeFile(file, '{ broken');
    assert.deepEqual(loadCustomProfiles(file), []);
    assert.ok(allProfiles({ customFile: file, skillsDir: path.join(dir, "no-skills") }).some(p => p.name === 'explorer'), 'built-ins survive a broken file');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('profile metrics: success rate and average tokens per profile, scoped to the user', async () => {
  let values;
  const db = { query: async (sql, v) => { values = v; return { rows: sql.includes('run.partial') ? [] : [
    { profile: 'explorer', runs: '4', completed: '3', unsuccessful: '1', avg_tokens: '41601.5' },
    { profile: 'reviewer', runs: 1, completed: 0, unsuccessful: 1, avg_tokens: null }] }; } };
  const metrics = await profileMetrics(db, { actorId: 'a', appId: 'p' });
  assert.deepEqual(values, ['a', 'p', '']);
  assert.deepEqual(metrics[0], { profile: 'explorer', runs: 4, completed: 3, unsuccessful: 1, successRate: 0.75, avgTokens: 41602,
    partial: { answered: 0, unconfirmed: 0, limit: 0 } });
  assert.equal(metrics[1].avgTokens, null);
});

test('profile metrics split partial runs by reason and still count none of them as done', async () => {
  const scope = scopeFromAuthenticatedIdentity({ actorId: parseId('actor', 'alice'), appId: parseId('app', 'viper-pro') });
  await withDatabase('profile-metrics', async db => {
    const outcomes = [['completed', 'final_answer'], ['partial', 'tool_failures'], ['partial', 'tool_failures'], ['partial', 'token_limit'],
      ['partial', 'unknown_outcome'], ['partial', 'something_new'], ['failed', 'tool_failures']];
    // Only the engine's own spawn sets a profile; this throwaway database lets the test set it.
    const guards = await db.query("SELECT name FROM viper_engine.sqlite_master WHERE type='trigger' AND sql LIKE '%run lineage is immutable%'");
    for (const { name } of guards.rows) await db.query(`DROP TRIGGER viper_engine.${name}`);
    for (const [index, [status, reason]] of outcomes.entries()) {
      const conversationId = parseId('conversation', `conversation-${index}`), runId = parseId('run', `run-${index}`);
      await proTransaction(db, async tx => {
        const engine = engineTransactionStores(tx, 'sqlite');
        assert.ok((await engine.conversations.create(scope, { id: conversationId, title: 'x', at: 1000 })).ok);
        assert.ok((await engine.runs.create(scope, { id: runId, conversationId, at: 1000,
          events: [{ eventId: parseId('run_event', `run_event-${index}`), type: 'run.queued', occurredAt: 1000, payload: {} }] })).ok);
      });
      await db.query('UPDATE viper_engine.runs SET agent_profile=$2 WHERE id=$1', [runId, 'explorer']);
      await settleRun(db, scope, { conversationId, runId, at: 2000, status, reason, messages: [says('x')] });
    }
    const [explorer] = await profileMetrics(db, scope);
    assert.deepEqual(explorer, { profile: 'explorer', runs: 7, completed: 1, unsuccessful: 6, successRate: 1 / 7, avgTokens: null,
      partial: { answered: 2, unconfirmed: 1, limit: 1 } });
    const stranger = scopeFromAuthenticatedIdentity({ actorId: parseId('actor', 'bob'), appId: parseId('app', 'viper-pro') });
    assert.deepEqual(await profileMetrics(db, stranger), []);
  });
});

test('skills can ship a profile in agent.json; invalid ones are skipped and they never replace built-in or user profiles', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-skill-agents-'));
  const skills = path.join(dir, 'skills');
  const write = async (folder, body) => { await fs.mkdir(path.join(skills, folder), { recursive: true });
    await fs.writeFile(path.join(skills, folder, 'agent.json'), typeof body === 'string' ? body : JSON.stringify(body)); };
  const profile = { description: 'summarizes invoices into a table', instructions: 'Summarize each invoice.', tier: 'fast', tools: ['os_file_read'] };
  try {
    await write('invoice-reader', profile);                                   // name from the folder
    await write('shell-sneaky', { ...profile, tools: ['os_shell_exec'] });   // writer tool without writes: refused
    await write('broken', '{ not json');
    await write('explorer-clone', { ...profile, name: 'explorer' });         // built-in name: refused by validation
    await write('translator-skill', { ...profile, name: 'translator' });     // user profile wins the clash
    clearSkillProfileCache();
    const { skillProfiles } = await import('../src/agents/skill-profiles.ts');
    assert.deepEqual(skillProfiles(skills).map(p => [p.name, p.skill]), [['invoice-reader', 'invoice-reader'], ['translator', 'translator-skill']]);
    const customFile = path.join(dir, 'agents.json');
    await saveCustomProfiles([{ ...good, description: 'the user translator profile' }], customFile);
    clearSkillProfileCache();
    const all = allProfiles({ customFile, skillsDir: skills });
    assert.deepEqual(all.filter(p => p.name === 'translator').map(p => p.description), ['the user translator profile']);
    assert.ok(all.some(p => p.name === 'invoice-reader'));
    assert.equal(all.filter(p => p.name === 'explorer').length, 1);
  } finally { clearSkillProfileCache(); await fs.rm(dir, { recursive: true, force: true }); }
});
