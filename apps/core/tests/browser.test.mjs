import test from 'node:test';
import assert from 'node:assert/strict';
import { checkUrl } from '../src/browser/guard.ts';
import { extractPageContent } from '../src/browser/extract.ts';
import { OS_REGISTRY, dispatchOsTool } from '../src/tools/os/registry/index.ts';

test('SSRF Guard: blocks loopback, private RFC1918, link-local, and bad protocols', async () => {
  await assert.rejects(() => checkUrl('http://127.0.0.1/admin'), /blocked/i);
  await assert.rejects(() => checkUrl('http://localhost:8080'), /blocked/i);
  await assert.rejects(() => checkUrl('http://169.254.169.254/metadata'), /blocked/i);
  await assert.rejects(() => checkUrl('http://10.0.0.5/secret'), /blocked/i);
  await assert.rejects(() => checkUrl('http://192.168.1.1/router'), /blocked/i);
  await assert.rejects(() => checkUrl('http://[::1]/status'), /blocked/i);
  await assert.rejects(() => checkUrl('file:///etc/passwd'), /protocol/i);
  await assert.rejects(() => checkUrl('ftp://example.com/file'), /protocol/i);
  await assert.rejects(() => checkUrl('javascript:alert(1)'), /protocol/i);

  // Allowed with allowPrivateForTesting
  const parsed = await checkUrl('http://127.0.0.1:4400/test', { allowPrivateForTesting: true });
  assert.equal(parsed, 'http://127.0.0.1:4400/test');
});

test('Content extraction: cleans scripts, wraps prompt-injection guard, and supports token chunking', () => {
  const longParagraph = 'Repeat content to exceed five hundred characters limit. '.repeat(20);
  const sampleHtml = `
    <!DOCTYPE html>
    <html>
      <head><title>Test Article</title></head>
      <body>
        <nav><a href="/home">Home</a></nav>
        <article>
          <h1>Sample Headline</h1>
          <p>${longParagraph}</p>
          <script>console.log("malicious script");</script>
          <style>body { color: red; }</style>
        </article>
        <footer>Copyright 2026</footer>
      </body>
    </html>
  `;

  const full = extractPageContent(sampleHtml, 'https://example.com/test', {
    format: 'markdown',
    maxChars: 8000,
  });

  assert.equal(full.kind, 'untrusted_web_content');
  assert.ok(full.warning.toLowerCase().includes('data only'));
  assert.ok(full.text.includes('Sample Headline'));
  assert.ok(full.text.includes('Repeat content'));
  assert.ok(!full.text.includes('malicious script'));
  assert.equal(full.truncated, false);

  // Pagination / Chunking with maxChars = 500
  const chunked = extractPageContent(sampleHtml, 'https://example.com/test', {
    format: 'text',
    maxChars: 500,
    offset: 0,
  });
  assert.equal(chunked.truncated, true);
  assert.equal(chunked.text.length, 500);
  assert.equal(chunked.nextOffset, 500);

  const nextChunk = extractPageContent(sampleHtml, 'https://example.com/test', {
    format: 'text',
    maxChars: 500,
    offset: 500,
  });
  assert.equal(nextChunk.offset, 500);
});

test('Browser Tools Registry: all Phase 10 tools are registered and readOnly', () => {
  const browserNames = ['web_search', 'browser_fetch', 'browser_extract', 'web_read_document', 'browser_screenshot'];
  for (const name of browserNames) {
    const tool = OS_REGISTRY.find(t => t.name === name);
    assert.ok(tool, `Expected ${name} to be registered in OS_REGISTRY`);
    assert.equal(tool.readOnly, true, `${name} should have readOnly: true`);
  }
});

test('Tool dispatch: web_read_document blocks private URL through dispatchOsTool', async () => {
  await assert.rejects(
    () => dispatchOsTool('web_read_document', { url: 'http://127.0.0.1:8080/secret.json' }),
    /blocked/i,
  );
});

test('Query-focused extraction retrieves matching sections beyond initial maxChars offset', () => {
  const filler = 'General documentation introduction filler text. '.repeat(40);
  const html = `
    <!DOCTYPE html>
    <html><head><title>Docs</title></head><body><article>
      <h1>Introduction</h1>
      <p>${filler}</p>
      <h2>Authentication</h2>
      <p>Use bearer tokens in the Authorization header for every request.</p>
      <h2>Rate Limits</h2>
      <p>Requests are capped at 60 per minute per workspace.</p>
    </article></body></html>
  `;
  const focused = extractPageContent(html, 'https://example.com/docs', { maxChars: 500, query: 'bearer authorization token' });
  assert.ok(focused.text.includes('Authentication'));
  assert.ok(focused.text.includes('Authorization header'));
  assert.equal(focused.truncated, true);

  const fallback = extractPageContent(html, 'https://example.com/docs', { maxChars: 500, query: 'nonexistentkeywordxyz' });
  assert.ok(fallback.text.includes('Introduction'), 'falls back to leading slice when query has no match');

  const singleLineTextHtml = `<html><body><article><p>${Array.from({ length: 60 }, (_, i) => `Line ${i} filler content.`).join('\n')}\nCRITICAL_SECRET_FLAG_99</p></article></body></html>`;
  const plainFocused = extractPageContent(singleLineTextHtml, 'https://example.com/plain', { format: 'text', maxChars: 500, query: 'CRITICAL_SECRET_FLAG_99' });
  assert.ok(plainFocused.text.includes('CRITICAL_SECRET_FLAG_99'), 'finds query match even in single-newline plain text');
});
