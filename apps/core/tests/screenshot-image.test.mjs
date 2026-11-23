import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import path from 'node:path'; import os from 'node:os';
import { MAX_ATTACHED_IMAGE_BYTES, previewPath, screenshotImage } from '../src/server/image-result.ts';

// PLAN 12.4: the screenshot reaches a multimodal model as the small JPEG preview, never the PNG: the engine keeps a
// tool result in one row limited to 256 KB, and a page PNG broke that insert (run recovered as "unknown outcome").
test('screenshot tools attach the JPEG preview; no preview, other tools and oversized previews attach nothing', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-shot-'));
  try {
    await fs.mkdir(path.join(root, 'output/browser'), { recursive: true });
    await fs.writeFile(path.join(root, 'output/browser/a.png'), Buffer.alloc(400_000)); // a real-size PNG is never sent
    await fs.writeFile(path.join(root, previewPath('output/browser/a.png')), Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
    assert.equal(previewPath('output/browser/a.png'), 'output/browser/a.preview.jpg');
    const attached = await screenshotImage('browser_screenshot', { path: 'output/browser/a.png' }, root);
    assert.deepEqual(attached.blocks, [{ type: 'image', data: '/9j/4A==', mimeType: 'image/jpeg' }]);

    const absolute = await screenshotImage('browser_session_screenshot', { path: path.join(root, 'output/browser/a.png') }, '/elsewhere');
    assert.equal(absolute.blocks.length, 1, 'absolute session paths work regardless of root');

    assert.deepEqual(await screenshotImage('os_file_read', { path: 'output/browser/a.png' }, root), { blocks: [] });
    await fs.writeFile(path.join(root, 'output/browser/nopreview.png'), Buffer.from([0x89, 0x50]));
    const none = await screenshotImage('browser_screenshot', { path: 'output/browser/nopreview.png' }, root);
    assert.equal(none.blocks.length, 0); assert.match(none.note, /No image preview/);

    await fs.writeFile(path.join(root, 'output/browser/big.png'), Buffer.from([0x89]));
    await fs.writeFile(path.join(root, previewPath('output/browser/big.png')), Buffer.alloc(MAX_ATTACHED_IMAGE_BYTES + 1));
    const big = await screenshotImage('browser_screenshot', { path: 'output/browser/big.png' }, root);
    assert.equal(big.blocks.length, 0); assert.match(big.note, /too large/);
    assert.ok(MAX_ATTACHED_IMAGE_BYTES * 4 / 3 < 262_144 - 20_000, 'base64 of the largest preview fits the 256 KB row with room for text');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
