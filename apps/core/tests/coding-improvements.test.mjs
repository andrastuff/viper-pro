import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import net from 'node:net';import {createHash}from'node:crypto';
import {codeOutline}from'../src/tools/os/files/outline.ts';import {editFilePrecision}from'../src/tools/os/files/write.ts';import {shellHint}from'../src/tools/os/shell-hints.ts';
import {getNetStat}from'../src/tools/os/diagnostics.ts';import {dispatchOsTool}from'../src/tools/os/registry/index.ts';import {workspaceTarget}from'../src/workspace/mcp.ts';import {permittedOsTool}from'../src/workspace/access.ts';
test('outline reports real syntax locations, digest, filtering and parsing errors without leaking outside workspace',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'viper-outline-'));try{
  const file=path.join(root,'a.ts'),text='export class Demo {\n  run() { return 1; }\n}\nexport function sample() {}\n';await fs.writeFile(file,text);
  const out=await codeOutline({path:file});assert.equal(out.sha256,createHash('sha256').update(text).digest('hex'));assert.equal(out.symbols.find(x=>x.name==='run').startLine,2);assert.equal(out.symbols.find(x=>x.name==='sample').exported,true);
  assert.deepEqual((await codeOutline({path:file,query:'sample'})).symbols.map(x=>x.name),['sample']);
  await fs.writeFile(file,'function broken( {');assert.ok((await codeOutline({path:file})).syntaxErrors>0);
  await assert.rejects(dispatchOsTool('os_code_outline',{path:'../outside.ts'},{workspaceRoot:root}),/outside/);
  assert.equal(workspaceTarget('os_code_outline'),true);assert.equal(permittedOsTool('os_code_outline',false),true);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('fuzzy hint never applies edits; batch failure remains atomic and hash guard remains effective',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'viper-hints-'));try{
  const file=path.join(root,'a.ts'),text='const value = 42;\nconst result = await run();\n';await fs.writeFile(file,text);
  await assert.rejects(editFilePrecision({path:file,edits:[{target:'const value = 42;',replacement:'changed'},{target:'const result = await  rn();',replacement:'x'}]}),e=>/line 2/.test(e.detail)&&/No changes/.test(e.detail));
  assert.equal(await fs.readFile(file,'utf8'),text);await assert.rejects(editFilePrecision({path:file,target:'const value = 42;',replacement:'x',expectedSha256:'0'.repeat(64)}),/File changed/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('shell hints are conditional and never turn failures into success',()=>{
 assert.match(shellHint('win32',1,"grep : The term 'grep' is not recognized as the name of a cmdlet"),/os_grep/);
 assert.equal(shellHint('win32',0,'grep is not recognized'),undefined);assert.equal(shellHint('linux',1,'permission denied'),undefined);
});
test('port filter returns only requested listener or explicitly truncated evidence',{timeout:30000},async()=>{
 const server=net.createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));try{
  const port=server.address().port,result=await getNetStat('listening',port);
  assert.ok(result.sockets.every(s=>s.localPort===port));assert.ok(result.truncated||result.sockets.length>0,'listener is found unless source was truncated');
  await assert.rejects(getNetStat('listening',65536),/Invalid port/);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
