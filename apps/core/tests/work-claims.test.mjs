import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import path from 'node:path'; import os from 'node:os';
import { WorkClaims, claimsFor } from '../src/coordination/claims.ts';

// PLAN 12.9: advisory claims so agents sharing a machine do not restart Pro or edit the same files under each other.
test('claims report conflicts across agents, refresh for the same agent, expire and release', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-claims-')); let now = Date.parse('2026-11-23T00:00:00Z');
  const claims = new WorkClaims(path.join(dir, 'state', 'claims.json'), () => now);
  const repo = path.join(dir, 'repo');
  try {
    const first = await claims.claim({ agent: 'claude', area: 'pro-restart', ttlMinutes: 30 });
    assert.deepEqual(first.conflicts, []);
    const clash = await claims.claim({ agent: 'gemini', area: 'PRO-RESTART' });
    assert.equal(clash.conflicts.length, 1, 'same area, case-insensitive'); assert.equal(clash.conflicts[0].agent, 'claude');

    const again = await claims.claim({ agent: 'claude', area: 'pro-restart', ttlMinutes: 30 });
    assert.equal(again.conflicts.length, 1, 'gemini still holds it');
    assert.equal((await claims.list()).filter(c => c.agent === 'claude').length, 1, 're-claim refreshes instead of duplicating');

    const files = await claims.claim({ agent: 'viper', area: 'payroll fix', files: [path.join(repo, 'src')] });
    assert.deepEqual(files.conflicts, []);
    const nested = await claims.claim({ agent: 'gpt', area: 'tax edit', files: [path.join(repo, 'src', 'tax.ts')] });
    assert.equal(nested.conflicts[0].agent, 'viper', 'a file inside a claimed folder overlaps');
    assert.deepEqual(claimsFor(await claims.list(), repo).map(c => c.agent).sort(), ['claude', 'gemini', 'gpt', 'viper'],
      'area-only claims are machine-wide; file claims show up in their repository');
    assert.deepEqual(claimsFor(await claims.list(), path.join(dir, 'other')).map(c => c.agent).sort(), ['claude', 'gemini']);

    assert.deepEqual(await claims.release({ agent: 'gemini' }), { released: 1 });
    now += 31 * 60_000;
    assert.deepEqual((await claims.list()).map(c => c.agent).sort(), ['gpt', 'viper'], "claude's 30 minute claim expired");
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('concurrent claims from separate processes do not lose updates', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-claims-')); const file = path.join(dir, 'claims.json');
  try {
    await Promise.all(Array.from({ length: 12 }, (_, i) => new WorkClaims(file).claim({ agent: `agent-${i}`, area: `area-${i}` })));
    assert.equal((await new WorkClaims(file).list()).length, 12);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
