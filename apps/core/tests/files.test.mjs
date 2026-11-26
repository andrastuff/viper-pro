import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readFileChunk,writeFileAtomic,editFilePrecision,grepFiles } from '../src/tools/os/filesystem.ts';
import { workspacePath } from '../src/tools/os/workspace.ts';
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
    assert.equal(numbered.content,'2| beta\n3| gamma');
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
