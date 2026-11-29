import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { artifactSigner, resolveArtifact, publishArtifact, attachDownloads } from '../src/artifacts/links.ts';
import { registerArtifactRoute } from '../src/artifacts/route.ts';

const secret = new Uint8Array(32).fill(7);
async function workspace() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-art-'));
  await fs.mkdir(path.join(root, 'output', 'docs'), { recursive: true });
  await fs.writeFile(path.join(root, 'output', 'docs', 'memo.pdf'), '%PDF-1.7 test body 0123456789');
  await fs.writeFile(path.join(root, 'output', 'page.html'), '<script>alert(1)</script>');
  await fs.writeFile(path.join(root, 'secret.txt'), 'nope');
  await fs.writeFile(path.join(root, 'output', 'run.exe'), 'MZ');
  return root;
}

test('signer: compact token bound to workspace + path; tamper and wrong secret are rejected', () => {
  const signer = artifactSigner(secret);
  const claim = { w: 'ws1', p: 'output/docs/memo.pdf' };
  const { token, expiresAt } = signer.sign(claim);
  assert.equal(token.length, 27);
  assert.equal(signer.verify(claim, token), expiresAt);
  assert.equal(signer.verify({ w: 'ws2', p: claim.p }, token), undefined);
  assert.equal(signer.verify({ w: 'ws1', p: 'output/docs/other.pdf' }, token), undefined);
  const raw = Buffer.from(token, 'base64url'); raw.writeUInt32BE(raw.readUInt32BE(0) + 1000, 0);
  assert.equal(signer.verify(claim, raw.toString('base64url')), undefined, 'extending expiry breaks the MAC');
  assert.equal(artifactSigner(new Uint8Array(32).fill(8)).verify(claim, token), undefined);
  assert.equal(signer.verify(claim, 'short'), undefined);
  assert.throws(() => artifactSigner(new Uint8Array(4)));
});

test('resolveArtifact: only allowed files inside output/', async () => {
  const root = await workspace();
  assert.equal((await resolveArtifact(root, 'output/docs/memo.pdf')).mime, 'application/pdf');
  assert.equal((await resolveArtifact(root, 'output\\docs\\memo.pdf')).name, 'memo.pdf');
  for (const bad of ['secret.txt', '../secret.txt', 'output/../secret.txt', 'output/run.exe', 'output', path.join(root, 'output/docs/memo.pdf'), 'output/docs/missing.pdf']) {
    await assert.rejects(() => resolveArtifact(root, bad), undefined, bad);
  }
});

test('publish + attachDownloads add downloadUrl and keep failures visible', async () => {
  const root = await workspace();
  const signer = artifactSigner(secret);
  const publish = rel => publishArtifact(signer, { workspaceId: 'ws1', actorId: 'actor-a', root }, rel);
  const { result, downloads } = await attachDownloads({ status: 'success', artifacts: [{ format: 'pdf', path: 'output/docs/memo.pdf' }, { path: 'secret.txt' }] }, publish);
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].downloadUrl, /^\/files\/ws1\/[A-Za-z0-9_-]{27}\/docs\/memo\.pdf$/);
  assert.ok(result.artifacts[0].downloadUrl);
  assert.ok(result.artifacts[1].downloadError);
});

test('route: login required, membership enforced, expiry, headers, range, html as attachment', async () => {
  const root = await workspace();
  let clock = Date.now();
  const signer = artifactSigner(secret, 60_000, () => clock);
  await fs.mkdir(path.join(root, 'output', 'other'), { recursive: true });
  await fs.writeFile(path.join(root, 'output', 'other', 'memo.pdf'), 'other');
  const identities = { 'tok-a': { actorId: 'actor-a', appId: 'app' }, 'tok-b': { actorId: 'actor-b', appId: 'app' } };
  const app = Fastify();
  registerArtifactRoute(app, { signer, authenticate: async t => identities[t],
    rootFor: async (scope, id) => { if (scope.actorId !== 'actor-a' || id !== 'ws1') throw new Error('denied'); return root; } });
  const url = (await publishArtifact(signer, { workspaceId: 'ws1', actorId: 'actor-a', root }, 'output/docs/memo.pdf')).downloadUrl;
  const html = (await publishArtifact(signer, { workspaceId: 'ws1', actorId: 'actor-a', root }, 'output/page.html')).downloadUrl;
  const get = (u, token, headers = {}) => app.inject({ method: 'GET', url: u, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });

  assert.equal((await get(url)).statusCode, 401);
  assert.equal((await get(url, 'bad')).statusCode, 401);
  assert.equal((await get(url, 'tok-b')).statusCode, 404);
  assert.equal((await get(url.replace('/docs/memo.pdf', '/other/memo.pdf'), 'tok-a')).statusCode, 404, 'token is bound to the path');
  assert.equal((await get(url.replace('/docs/memo.pdf', '/docs/../../secret.txt'), 'tok-a')).statusCode, 404);
  assert.equal((await get(url.replace('/files/ws1/', '/files/ws2/'), 'tok-a')).statusCode, 404, 'token is bound to the workspace');
  assert.equal((await get('/files/ws1/garbage/docs/memo.pdf', 'tok-a')).statusCode, 404);

  const ok = await get(url, 'tok-a');
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.body, '%PDF-1.7 test body 0123456789');
  assert.match(ok.headers['content-disposition'], /^attachment; filename="memo\.pdf"/);
  assert.equal(ok.headers['x-content-type-options'], 'nosniff');
  assert.equal(ok.headers['cache-control'], 'private, no-store');
  assert.match((await get(url + '?inline=1', 'tok-a')).headers['content-disposition'], /^inline/);
  assert.match((await get(html + '?inline=1', 'tok-a')).headers['content-disposition'], /^attachment/);

  const part = await get(url, 'tok-a', { range: 'bytes=0-7' });
  assert.equal(part.statusCode, 206);
  assert.equal(part.body, '%PDF-1.7');

  clock += 120_000;
  assert.equal((await get(url, 'tok-a')).statusCode, 410);
  await app.close();
});

test('resolveArtifact: a workspace reached through a symlinked folder works, but links inside output/ that leave it are refused', async () => {
  const real = await workspace();
  const alias = path.join(os.tmpdir(), `viper-art-alias-${Date.now()}`);
  try {
    await fs.symlink(real, alias); // the configured root is a symlink to the real workspace
    const file = await resolveArtifact(alias, 'output/docs/memo.pdf');
    assert.equal(file.relPath, 'output/docs/memo.pdf');
    assert.equal(file.absolute, path.join(await fs.realpath(real), 'output', 'docs', 'memo.pdf'));

    await fs.symlink(path.join(real, 'secret.txt'), path.join(real, 'output', 'leak.pdf'));
    await assert.rejects(resolveArtifact(alias, 'output/leak.pdf'), /Linked artifact paths are not supported/);
    await assert.rejects(resolveArtifact(real, 'output/leak.pdf'), /Linked artifact paths are not supported/);
    await fs.symlink(os.tmpdir(), path.join(real, 'output', 'tmpdir'));
    await assert.rejects(resolveArtifact(real, 'output/tmpdir/anything.pdf'), /Linked artifact paths are not supported|outside/);
  } finally {
    await fs.rm(alias, { force: true });
    await fs.rm(real, { recursive: true, force: true });
  }
});
