import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { withPublishedScreenshot } from '../src/browser/publish-screenshot.ts';

test('screenshots become downloadable from the workspace output/, also when written to the app root', async () => {
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-app-'));
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-ws-'));
  const saved = process.env.VIPER_PRO_WORKSPACE_ROOT;
  process.env.VIPER_PRO_WORKSPACE_ROOT = app;
  try {
    await fs.mkdir(path.join(app, 'output', 'browser'), { recursive: true });
    await fs.writeFile(path.join(app, 'output', 'browser', 'session-shot-1.png'), 'png');
    await fs.mkdir(path.join(workspace, 'output', 'browser'), { recursive: true });
    await fs.writeFile(path.join(workspace, 'output', 'browser', 'page.png'), 'png');
    const published = [];
    const publish = async (rel) => { published.push(rel); await fs.access(path.join(workspace, rel)); return { downloadUrl: `/files/w/t/${rel}` }; };

    // Session tool: path relative to the app root, outside the conversation's workspace -> copied into it.
    const session = await withPublishedScreenshot('browser_session_screenshot', { sessionId: 's1', path: 'output/browser/session-shot-1.png' }, publish, workspace);
    assert.equal(session.path, 'output/browser/session-shot-1.png');
    assert.equal(session.downloads[0].downloadUrl, '/files/w/t/output/browser/session-shot-1.png');
    assert.equal(await fs.readFile(path.join(workspace, 'output/browser/session-shot-1.png'), 'utf8'), 'png');

    // Plain screenshot: already in the workspace output/.
    const plain = await withPublishedScreenshot('browser_screenshot', { url: 'https://example.com', path: 'output/browser/page.png' }, publish, workspace);
    assert.equal(plain.downloads.length, 1);

    // A failure is reported to the UI, never swallowed.
    const missing = await withPublishedScreenshot('browser_screenshot', { path: 'output/browser/missing.png' }, async () => { throw new Error('not found'); }, workspace);
    assert.match(missing.downloadError, /could not be made viewable/);
    assert.equal(missing.downloads, undefined);

    // Other tools are untouched.
    const other = { path: 'src/x.ts' };
    assert.equal(await withPublishedScreenshot('os_file_write', other, publish, workspace), other);
  } finally {
    if (saved === undefined) delete process.env.VIPER_PRO_WORKSPACE_ROOT; else process.env.VIPER_PRO_WORKSPACE_ROOT = saved;
    await fs.rm(app, { recursive: true, force: true }); await fs.rm(workspace, { recursive: true, force: true });
  }
});
