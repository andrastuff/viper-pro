import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs/promises'; import path from 'node:path';
import { dispatchOsTool } from '../src/tools/os/registry/index.ts';

test('owner may read and list any host path; other users stay confined to their workspace', async () => {
  const root = await fs.mkdtemp(path.resolve('artifacts/owner-root-'));
  const outside = await fs.mkdtemp(path.resolve('artifacts/owner-outside-'));
  try {
    await fs.writeFile(path.join(outside, 'note.txt'), 'outside the workspace\n');
    const target = path.join(outside, 'note.txt');
    const read = await dispatchOsTool('os_file_read', { path: target }, { workspaceRoot: root, unrestricted: true });
    assert.match(JSON.stringify(read), /outside the workspace/);
    const listed = await dispatchOsTool('os_directory_list', { path: outside }, { workspaceRoot: root, unrestricted: true });
    assert.match(JSON.stringify(listed), /note\.txt/);
    await assert.rejects(dispatchOsTool('os_file_read', { path: target }, { workspaceRoot: root }), /outside the configured workspace/);
    await fs.writeFile(path.join(root, 'inside.txt'), 'relative still starts at the root\n');
    const relative = await dispatchOsTool('os_file_read', { path: 'inside.txt' }, { workspaceRoot: root, unrestricted: true });
    assert.match(JSON.stringify(relative), /relative still starts/);
  } finally { await fs.rm(root, { recursive: true, force: true }); await fs.rm(outside, { recursive: true, force: true }); }
});
