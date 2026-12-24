import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { readFileChunk,writeFileAtomic,editFilePrecision,grepFiles } from '../src/tools/os/filesystem.ts';
import { workspacePath } from '../src/tools/os/workspace.ts';
import { createOsMcpServerInstance } from '../src/server/os-mcp-server.ts';
test('atomic writes, literal edits, hash guards, ambiguous targets and bounded search',async()=>{
  const root=await fs.mkdtemp(path.resolve('artifacts/files-')); const file=path.join(root,'one.txt');
  try{
    await writeFileAtomic({path:file,content:'same\r\nsame\r\nlast'});
    await assert.rejects(editFilePrecision({path:file,target:'same',replacement:'x'}));
    const before=await readFileChunk({path:file});
    await editFilePrecision({path:file,target:'same',replacement:'$& literal',replaceAll:true,expectedSha256:before.sha256});
    assert.equal(await fs.readFile(file,'utf8'),'$& literal\r\n$& literal\r\nlast');
    await assert.rejects(writeFileAtomic({path:file,content:'stale',overwrite:true,expectedSha256:before.sha256}));
    const search=await grepFiles({path:file,pattern:'literal',isRegex:true}); assert.equal(search.totalMatches,2);
    assert.equal(await workspacePath(root,'one.txt'),file);
    await assert.rejects(workspacePath(root,'../escape'));
    assert.equal((await fs.readdir(root)).some(name=>name.endsWith('.tmp')),false);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('simultaneous exclusive creates never overwrite the winner; reads respect UTF8 caps',async()=>{
  const root=await fs.mkdtemp(path.resolve('artifacts/files-race-')); const file=path.join(root,'race');
  try{
    const results=await Promise.allSettled(['one','two'].map(content=>writeFileAtomic({path:file,content})));
    assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
    await writeFileAtomic({path:file,content:'😀'.repeat(1000),overwrite:true});
    const result=await readFileChunk({path:file,maxBytes:129}); assert.ok(Buffer.byteLength(result.content)<=129);
    assert.ok(!result.content.includes('\ufffd')); assert.equal(result.truncated,true);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('readFileChunk formats line numbers by default and grepFiles skips heavy dirs and supports globs',async()=>{
  const root=await fs.mkdtemp(path.resolve('artifacts/files-smart-'));
  try{
    const src=path.join(root,'src.ts');
    await writeFileAtomic({path:src,content:'alpha\nbeta\ngamma'});
    const numbered=await readFileChunk({path:src,startLine:2,endLine:3});
    assert.equal(numbered.content,'2|beta\n3|gamma');
    assert.equal(numbered.startLine,2); assert.equal(numbered.endLine,3);
    const raw=await readFileChunk({path:src,startLine:2,endLine:3,lineNumbers:false});
    assert.equal(raw.content,'beta\ngamma');

    await fs.mkdir(path.join(root,'node_modules','pkg'),{recursive:true});
    await fs.mkdir(path.join(root,'.git'),{recursive:true});
    await fs.writeFile(path.join(root,'node_modules','pkg','ignored.ts'),'NEEDLE_TOKEN');
    await fs.writeFile(path.join(root,'.git','config'),'NEEDLE_TOKEN');
    await fs.writeFile(path.join(root,'notes.md'),'NEEDLE_TOKEN');
    await fs.writeFile(path.join(root,'match.ts'),'const x = "NEEDLE_TOKEN";');

    const tsOnly=await grepFiles({path:root,pattern:'NEEDLE_TOKEN',filePattern:'*.ts'});
    assert.equal(tsOnly.totalMatches,1);
    assert.equal(path.basename(tsOnly.matches[0].file),'match.ts');

    const regexMulti=await grepFiles({path:root,pattern:'NEEDLE_[A-Z]+',isRegex:true});
    assert.equal(regexMulti.totalMatches,2);

    await fs.writeFile(path.join(root,'tsconfig.tsbuildinfo'),'NEEDLE_TOKEN');
    await fs.writeFile(path.join(root,'app.min.js'),'NEEDLE_TOKEN');
    const generated=await grepFiles({path:root,pattern:'NEEDLE_[A-Z]+',isRegex:true});
    assert.equal(generated.totalMatches,2,'generated files are skipped in directory scans');
    const direct=await grepFiles({path:path.join(root,'tsconfig.tsbuildinfo'),pattern:'NEEDLE_TOKEN'});
    assert.equal(direct.totalMatches,1,'a generated file given by path is still searched');
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('file reads resume on the same long UTF-8 line and reject a changed revision', async (t) => {
  const root = await fs.mkdtemp(path.resolve('artifacts/files-pagination-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'source.txt');
  const line = '🙂'.repeat(91) + 'MARKER_AT_END';
  await fs.writeFile(file, `before\r\n${line}\r\nafter`);

  const first = await readFileChunk({ path: file, startLine: 2, endLine: 2, maxBytes: 129, lineNumbers: false });
  assert.deepEqual(first.nextRead, { startLine: 2, endLine: 2, startColumn: 65, lineNumbers: false, expectedSha256: first.sha256 });
  let combined = first.content;
  let page = first;
  for (let remaining = 4; page.nextRead && remaining > 0; remaining--) {
    page = await readFileChunk({ path: file, maxBytes: 129, ...page.nextRead });
    assert.doesNotMatch(page.content, /\ufffd/);
    assert.equal(page.sha256, first.sha256);
    combined += page.content;
  }
  assert.equal(page.truncated, false);
  assert.equal(combined, line);

  await fs.writeFile(file, `edited\r\n${line}\r\nafter`);
  await assert.rejects(readFileChunk({ path: file, ...first.nextRead }), /expectedSha256/);
});

test('MCP os_file_read finds exact symbols and pages long JSON-escaped lines within the requested window', async (t) => {
  const root = await fs.mkdtemp(path.resolve('artifacts/files-mcp-pagination-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const longLine = '“🙂"\\'.repeat(8_000) + 'MARKER';
  const source = [
    'export function wantedCopy() { return 0; }',
    'export function wanted() {',
    `  return ${JSON.stringify(longLine)};`,
    '}',
    'export const unrelated = 1;',
    'namespace A { export const duplicate = 0; }',
    'namespace B { export const duplicate = 1; }',
  ];
  await fs.writeFile(path.join(root, 'source.ts'), source.join('\n'));
  const server = createOsMcpServerInstance({ workspaceRoot: root });
  const client = new Client({ name: 'file-read-test', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });
  const read = (args) => client.callTool({ name: 'os_file_read', arguments: { path: 'source.ts', ...args } });

  const symbol = await read({ symbol: 'wantedCopy' });
  assert.equal(symbol.isError, false);
  assert.equal(symbol.structuredContent.content, `1|${source[0]}`);
  assert.match(symbol.structuredContent.sha256, /^[a-f0-9]{64}$/);
  const ambiguous = await read({ symbol: 'duplicate' });
  assert.equal(ambiguous.isError, true);
  assert.match(JSON.stringify(ambiguous), /Candidate ranges: 6\.\.6, 7\.\.7/);

  const first = (await read({ symbol: 'wanted', maxBytes: 65536, lineNumbers: false })).structuredContent;
  assert.equal(first.content, source[1]);
  assert.equal(first.nextRead.startLine, 3);
  assert.equal(first.nextRead.endLine, 4);
  assert.equal(first.nextRead.expectedSha256, symbol.structuredContent.sha256);

  const second = (await read({ ...first.nextRead, maxBytes: 65536 })).structuredContent;
  assert.equal(second.nextRead.startLine, 3);
  assert.ok(second.nextRead.startColumn > 1);
  assert.ok(Buffer.byteLength(JSON.stringify(second)) <= 32_768);
  const fragments = [second.content];
  let page = second;
  for (let remaining = 10; page.nextRead && remaining > 0; remaining--) {
    const previousEnd = page.endLine;
    page = (await read({ ...page.nextRead, maxBytes: 65536 })).structuredContent;
    if (page.startLine > previousEnd) fragments.push('\n');
    fragments.push(page.content);
  }
  assert.equal(page.truncated, undefined);
  assert.equal(fragments.join(''), source.slice(2, 4).join('\n'));
});
