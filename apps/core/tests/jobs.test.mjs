import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import path from 'node:path'; import os from 'node:os'; import { createHash } from 'node:crypto';
import { JobManager } from '../src/jobs/manager.ts';
import { JOB_WAIT_MAX_MS } from '../src/config/limits.ts';
import { parsePythonConfig } from '../src/config/python.ts'; import { PythonRuntime } from '../src/python/runtime.ts'; import { PythonWorkspace } from '../src/python/workspace.ts';
import { toolFailure } from '../src/server/tool-errors.ts';

const win = process.platform === 'win32';
const sh = { hello: win ? "Write-Output 'hello'; Write-Output 'PROGRESS 50%'" : "echo hello; echo 'PROGRESS 50%'",
  fail: win ? "Write-Output 'boom'; exit 3" : 'echo boom; exit 3', sleep: win ? 'Start-Sleep -Seconds 60' : 'sleep 60' };

test('shell jobs: success, failure, timeout, cancel, wait, limits and restart recovery', { timeout: 120000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-jobs-')); let jobs = new JobManager(root);
  try {
    const ok = await jobs.start({ kind: 'shell', command: sh.hello, label: 'greet' }); assert.equal(ok.state, 'running'); assert.match(ok.jobId, /^\d{8}-\d{6}-[a-f0-9]{6}$/);
    const done = await jobs.status(ok.jobId, { waitMs: 30000 });
    assert.equal(done.state, 'succeeded'); assert.equal(done.exitCode, 0); assert.match(done.stdoutTail, /hello/); assert.equal(done.progress, 'PROGRESS 50%');
    const bad = await jobs.start({ kind: 'shell', command: sh.fail }); const failed = await jobs.status(bad.jobId, { waitMs: 30000 });
    assert.equal(failed.state, 'failed'); assert.equal(failed.exitCode, 3); assert.match(failed.stdoutTail, /boom/);
    const slow = await jobs.start({ kind: 'shell', command: sh.sleep, timeoutMs: 1500 }); const timedOut = await jobs.status(slow.jobId, { waitMs: 30000 });
    assert.equal(timedOut.state, 'timed_out');
    const long = await jobs.start({ kind: 'shell', command: sh.sleep }); const quick = await jobs.status(long.jobId, { waitMs: 300 });
    assert.equal(quick.running, true, 'short wait returns while still running');
    const cancelled = await jobs.cancel(long.jobId); assert.equal(cancelled.state, 'cancelled');
    const started = []; for (let i = 0; i < 4; i++) started.push(await jobs.start({ kind: 'shell', command: sh.sleep }));
    let limit; try { await jobs.start({ kind: 'shell', command: sh.hello }); } catch (error) { limit = toolFailure(error); }
    assert.equal(limit.structuredContent.error.code, 'JOB_LIMIT_REACHED'); assert.match(limit.structuredContent.error.detail, /max 4/);
    for (const job of started) await jobs.cancel(job.jobId);
    await assert.rejects(jobs.status('../../etc'), /Unknown job/);
    await assert.rejects(jobs.start({ kind: 'shell' }), /Invalid job parameters/);
    await assert.rejects(jobs.start({ kind: 'shell', command: sh.hello, cwd: '../outside' }));
    const listed = await jobs.list(); assert.ok(listed.jobs.length >= 8); assert.equal(listed.running, 0);
    // restart: a job left "running" by a dead host is reported as lost, finished jobs keep their logs
    const orphan = await jobs.start({ kind: 'shell', command: sh.sleep }); const metaFile = path.join(root, '.viper/jobs', orphan.jobId, 'meta.json');
    await jobs.cancel(orphan.jobId); const meta = JSON.parse(await fs.readFile(metaFile, 'utf8')); meta.state = 'running'; await fs.writeFile(metaFile, JSON.stringify(meta));
    await jobs.close(); jobs = new JobManager(root);
    assert.equal((await jobs.status(orphan.jobId)).state, 'lost'); assert.match((await jobs.status(ok.jobId)).stdoutTail, /hello/);
  } finally { await jobs.close(); await fs.rm(root, { recursive: true, force: true }); }
});

test('python jobs run a hashed workspace script in the managed venv with args, progress and sibling imports', { timeout: 180000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-pyjobs-')); const python = new PythonWorkspace(new PythonRuntime(parsePythonConfig({}, false), root));
  const jobs = new JobManager(root, { python });
  try {
    const env = await python.prepare('job-demo', []);
    await fs.mkdir(path.join(root, 'projects/job-demo'), { recursive: true });
    await fs.writeFile(path.join(root, 'projects/job-demo/helper.py'), 'def twice(x):\n    return 2 * x\n');
    const script = 'import sys, os\nfrom helper import twice\nfor i in range(1, 4):\n    print(f"PROGRESS {i}/3", flush=True)\nprint("result", twice(int(sys.argv[1])), os.environ["VIPER_JOB_ID"][:8])\n';
    await fs.writeFile(path.join(root, 'projects/job-demo/work.py'), script);
    const sha = createHash('sha256').update(script).digest('hex'); const base = { kind: 'python', project: 'job-demo', revision: env.revision, file: 'projects/job-demo/work.py' };
    await assert.rejects(jobs.start({ ...base, expectedSha256: '0'.repeat(64) }), /File changed/);
    const job = await jobs.start({ ...base, expectedSha256: sha, args: ['21'] }); const status = await jobs.status(job.jobId, { waitMs: 60000 });
    assert.equal(status.state, 'succeeded', status.stderrTail); assert.match(status.stdoutTail, /result 42 \d{8}/); assert.equal(status.progress, 'PROGRESS 3/3');
    assert.equal(status.project, 'job-demo'); assert.equal(status.file, 'projects/job-demo/work.py');
  } finally { await jobs.close(); await python.close(); await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }); }
});

test('script mode runs a 0-token check: triggered when it prints something, skipped when silent, and needs a command', { timeout: 60000 }, async () => {
  if (win) return;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-jobs-script-')); const jobs = new JobManager(root);
  try {
    const hit = await jobs.start({ kind: 'shell', mode: 'script', command: 'echo anomaly' });
    assert.deepEqual([hit.jobId, hit.state, hit.triggered, hit.next], ['script', 'triggered', true, 'Trigger condition met.']);
    assert.match(hit.stdout, /anomaly/);
    const quiet = await jobs.start({ kind: 'shell', mode: 'script', command: 'true' });
    assert.deepEqual([quiet.state, quiet.triggered, quiet.next], ['skipped', false, 'No change.']);
    await assert.rejects(jobs.start({ kind: 'shell', mode: 'script' }), /Invalid job parameters|script mode requires a command/);
  } finally { await jobs.close?.(); await fs.rm(root, { recursive: true, force: true }); }
});

test('JOB_WAIT_MAX_MS stays below HTTP transport timeout and jobs.status clamps oversized waitMs', async () => {
  assert.ok(JOB_WAIT_MAX_MS <= 120_000, `expected <= 120000, got ${JOB_WAIT_MAX_MS}`);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-jobwait-'));
  const jobs = new JobManager(root);
  try {
    const cmd = process.platform === 'win32' ? 'node -e "process.exit(0)"' : 'true';
    const job = await jobs.start({ kind: 'shell', command: cmd });
    const status = await jobs.status(job.jobId, { waitMs: 600_000 });
    assert.equal(status.state, 'succeeded');
  } finally { await jobs.close(); await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }); }
});
