import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs/promises'; import path from 'node:path';
import { dispatchOsTool } from '../src/tools/os/registry/index.ts';
import { JobManager } from '../src/jobs/manager.ts';

test('owner runs sandbox_exec and jobs in any host folder; other users stay in their workspace', async () => {
  const root = await fs.mkdtemp(path.resolve('artifacts/owner-exec-root-'));
  const outside = await fs.mkdtemp(path.resolve('artifacts/owner-exec-out-'));
  try {
    await fs.writeFile(path.join(outside, 'marker.txt'), 'x');
    const listing = process.platform === 'win32' ? 'Get-ChildItem -Name' : 'ls';
    const ran = await dispatchOsTool('sandbox_exec', { command: listing, cwd: outside }, { workspaceRoot: root, requireDocker: false, unrestricted: true });
    assert.equal(ran.engine, 'native'); assert.match(ran.stdout, /marker\.txt/);
    await assert.rejects(dispatchOsTool('sandbox_exec', { command: listing, cwd: outside }, { workspaceRoot: root, requireDocker: false }), /outside the configured workspace/);
    const owner = new JobManager(root, { unrestricted: true });
    const job = await owner.start({ kind: 'shell', command: listing, cwd: outside, timeoutMs: 30000 });
    const done = await owner.status(job.jobId, { waitMs: 20000 });
    assert.equal(done.state, 'succeeded', JSON.stringify(done)); assert.match(JSON.stringify(done), /marker\.txt/);
    await owner.close();
    const user = new JobManager(root);
    await assert.rejects(user.start({ kind: 'shell', command: listing, cwd: outside, timeoutMs: 30000 }), /outside the configured workspace/);
    await user.close();
  } finally { for (const dir of [root, outside]) await fs.rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); }
});
