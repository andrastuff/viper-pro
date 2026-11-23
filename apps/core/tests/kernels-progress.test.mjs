import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import path from 'node:path'; import os from 'node:os'; import { createHash } from 'node:crypto';
import { parsePythonConfig } from '../src/config/python.ts'; import { PythonRuntime } from '../src/python/runtime.ts'; import { PythonWorkspace } from '../src/python/workspace.ts';
import { toolFailure } from '../src/server/tool-errors.ts';

const code = async promise => { try { await promise; } catch (error) { return toolFailure(error).structuredContent.error; } assert.fail('expected rejection'); };

test('kernel lifecycle: one-shot files, distinct lost/revision errors, same-project eviction, progress surfacing', { timeout: 180000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-kp-')); const config = parsePythonConfig({}, false);
  const ws = new PythonWorkspace(new PythonRuntime({ ...config, maxKernels: 2 }, root));
  try {
    const a = await ws.prepare('alpha', []); const b = await ws.prepare('beta', []);
    const A = { project: 'alpha', revision: a.revision }, B = { project: 'beta', revision: b.revision };
    const script = 'print("file-run")\n'; await fs.writeFile(path.join(root, 'projects/alpha/run.py'), script);
    const sha = createHash('sha256').update(script).digest('hex');

    // one-shot: a file run without kernelId closes its kernel; keepKernel=true keeps it
    const once = await ws.execute({ ...A, file: 'projects/alpha/run.py', expectedSha256: sha });
    assert.equal(once.kernelClosed, true); assert.equal(once.state, 'closed'); assert.equal((await ws.info('alpha')).kernels.length, 0);
    const kept = await ws.execute({ ...A, file: 'projects/alpha/run.py', expectedSha256: sha, keepKernel: true });
    assert.equal(kept.kernelClosed, false); assert.equal((await ws.info('alpha')).kernels.length, 1);
    await ws.kernels.close(kept.kernelId);

    // a lost kernel is KERNEL_UNAVAILABLE with an explicit "revision is still current" detail, never ENVIRONMENT_CHANGED
    const lost = await code(ws.execute({ ...A, kernelId: kept.kernelId, code: 'print(1)' }));
    assert.equal(lost.code, 'KERNEL_UNAVAILABLE'); assert.match(lost.detail, /still current/); assert.equal(lost.retryable, true);
    // kernel of another project
    const beta = await ws.execute({ ...B, code: 'y = 2' });
    const wrong = await code(ws.execute({ ...A, kernelId: beta.kernelId, code: 'print(1)' }));
    assert.equal(wrong.code, 'KERNEL_UNAVAILABLE'); assert.match(wrong.detail, /belongs to project beta/);

    // eviction prefers an idle kernel of the SAME project; another project's kernel survives
    const alpha1 = await ws.execute({ ...A, code: 'x = 1' }); // slots: beta, alpha1
    const alpha2 = await ws.execute({ ...A, code: 'x = 2' });
    assert.equal(alpha2.evictedKernel.id, alpha1.kernelId); assert.equal(alpha2.evictedKernel.project, 'alpha');
    assert.equal((await ws.execute({ ...B, kernelId: beta.kernelId, code: 'print(y)' })).stdout.trim(), '2', 'beta state preserved');

    // revision change for a live kernel is ENVIRONMENT_CHANGED with precise detail
    const next = await ws.prepare('alpha', ['colorama']).catch(() => undefined);
    if (next && next.revision !== a.revision) {
      const stale = await code(ws.execute({ project: 'alpha', revision: next.revision, kernelId: alpha2.kernelId, code: 'print(1)' }));
      assert.equal(stale.code, 'ENVIRONMENT_CHANGED'); assert.match(stale.detail, /opened on revision/);
    }

    // PROGRESS.md surfaces in project info and in recentProgress (newest first)
    await fs.writeFile(path.join(root, 'projects/beta/PROGRESS.md'), '# Beta task\nStatus: old\n');
    await new Promise(resolve => setTimeout(resolve, 50));
    await fs.writeFile(path.join(root, 'projects/alpha/PROGRESS.md'), '# Alpha render\nStatus: segment 3/5 done\nNext: mux audio\n');
    const info = await ws.info('alpha'); assert.match(info.progress.text, /Next: mux audio/); assert.equal(info.progress.file, 'projects/alpha/PROGRESS.md');
    const listed = await ws.info(); assert.deepEqual(listed.recentProgress.map(item => item.project), ['alpha', 'beta']);
    assert.match(listed.recentProgress[0].text, /Alpha render/); assert.equal((await ws.info('missing-project')).progress, null);
  } finally { await ws.close(); await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } // Windows: a stopped kernel can hold python.exe briefly
});
