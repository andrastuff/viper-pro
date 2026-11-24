import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import path from 'node:path'; import os from 'node:os';
import { allProfiles, checkProfiles, loadCustomProfiles, saveCustomProfiles } from '../src/agents/custom-profiles.ts';
import { profileMetrics } from '../src/agents/routes.ts';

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
    assert.deepEqual(allProfiles(file).map(p => p.name).slice(-2), ['general', 'translator']);
    await fs.writeFile(file, '{ broken');
    assert.deepEqual(loadCustomProfiles(file), []);
    assert.ok(allProfiles(file).some(p => p.name === 'explorer'), 'built-ins survive a broken file');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('profile metrics: success rate and average tokens per profile, scoped to the user', async () => {
  let values;
  const db = { query: async (_sql, v) => { values = v; return { rows: [
    { profile: 'explorer', runs: '4', completed: '3', unsuccessful: '1', avg_tokens: '41601.5' },
    { profile: 'reviewer', runs: 1, completed: 0, unsuccessful: 1, avg_tokens: null }] }; } };
  const metrics = await profileMetrics(db, { actorId: 'a', appId: 'p' });
  assert.deepEqual(values, ['a', 'p', '']);
  assert.deepEqual(metrics[0], { profile: 'explorer', runs: 4, completed: 3, unsuccessful: 1, successRate: 0.75, avgTokens: 41602 });
  assert.equal(metrics[1].avgTokens, null);
});
