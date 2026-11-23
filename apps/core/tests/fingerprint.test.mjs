import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import path from 'node:path'; import os from 'node:os';
import { recordFingerprint, snapshot } from '../src/runtime/fingerprint.ts';
import { fingerprintReport } from '../src/server/status-tool.ts';

// PLAN 12.3: viper_status says what changed in the startup config and when, instead of the agent guessing.
test('config fingerprint: first start has no change, a changed start names the keys, a plain restart keeps the notice', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-fp-')); const file = path.join(dir, 'state', 'fp.json');
  try {
    const first = await recordFingerprint(file, snapshot({ sandboxMode: 'native', workspaceRoot: '/w', engineBuild: 'a' }, new Date(1000)));
    assert.equal(first.changedSince, null);
    assert.deepEqual(fingerprintReport(first).changedSince, null);

    const changed = await recordFingerprint(file, snapshot({ sandboxMode: 'docker-required', workspaceRoot: '/w', engineBuild: 'b' }, new Date(2000)));
    assert.deepEqual(changed.changedSince.changed, ['engineBuild', 'sandboxMode']);
    const report = fingerprintReport(changed);
    assert.equal(report.fingerprint.sandboxMode, 'docker-required');
    assert.deepEqual(report.changedSince.previous, { engineBuild: 'a', sandboxMode: 'native' });
    assert.equal(report.changedSince.at, new Date(2000).toISOString());

    const restart = await recordFingerprint(file, snapshot({ sandboxMode: 'docker-required', workspaceRoot: '/w', engineBuild: 'b' }, new Date(3000)));
    assert.equal(restart.current.at, new Date(2000).toISOString(), 'unchanged config keeps the time of the real change');
    assert.deepEqual(restart.changedSince.changed, ['engineBuild', 'sandboxMode']);
    assert.deepEqual(fingerprintReport(undefined), { fingerprint: null, changedSince: null });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
