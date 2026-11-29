import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import path from 'node:path'; import os from 'node:os';
import { parsePythonConfig } from '../src/config/python.ts'; import { PythonRuntime } from '../src/python/runtime.ts'; import { PythonWorkspace } from '../src/python/workspace.ts';

// PLAN 12.7: the agent must never guess where relative paths in Python code resolve.
test('python info and every execute result report the real kernel cwd and workspace root', { timeout: 180000 }, async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'viper-cwd-'))); // the kernel reports real paths (macOS tmp is a symlink)
  const ws = new PythonWorkspace(new PythonRuntime(parsePythonConfig({}, false), root));
  try {
    const listing = await ws.info();
    assert.equal(listing.workspaceRoot, root); assert.equal(listing.cwd, null); assert.match(listing.pathHint, /projects\/<project>/);
    const env = await ws.prepare('cwdcheck', []);
    const same = (a, b) => assert.equal(path.resolve(a).toLowerCase(), path.resolve(b).toLowerCase());
    same((await ws.info('cwdcheck')).cwd, path.join(root, 'projects', 'cwdcheck'));
    const result = await ws.execute({ project: 'cwdcheck', revision: env.revision, code: 'import os\nprint(os.getcwd())', keepKernel: false });
    same(result.stdout.trim(), result.cwd); // the reported cwd is the one Python actually sees
    assert.equal(result.workspaceRoot, root);
  } finally { await ws.close(); await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined); } // Windows may still lock python.exe
});
