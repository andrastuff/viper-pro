import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { editFilePrecision } from '../src/tools/os/files/write.ts';
import { dispatchOsTool } from '../src/tools/os/registry/index.ts';
import { projectCheck } from '../src/tools/os/project-check.ts';
import { PythonKernels } from '../src/python/kernels.ts';
import { PythonWorkspace } from '../src/python/workspace.ts';
import { PythonRuntime } from '../src/python/runtime.ts';
import { parsePythonConfig } from '../src/config/python.ts';
import { JobManager } from '../src/jobs/manager.ts';
import { RunningJob } from '../src/jobs/process.ts';

test('precision edit rejects binary text and fractional line ranges without changing bytes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-edit-audit-'));
  try {
    const file = path.join(root, 'data'); const bytes = Buffer.from([65, 255, 0, 66]); await fs.writeFile(file, bytes);
    await assert.rejects(editFilePrecision({path:file,target:'A',replacement:'B'}), /UTF-8/);
    assert.deepEqual(await fs.readFile(file), bytes);
    await fs.writeFile(file, 'a\nb\n');
    await assert.rejects(editFilePrecision({path:file,startLine:1,endLine:1.5,replacement:'z'}), /Invalid edit parameters/);
    assert.equal(await fs.readFile(file,'utf8'), 'a\nb\n');
  } finally { await fs.rm(root,{recursive:true,force:true}); }
});

test('Git tools reject repositories whose root is outside the configured workspace', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-git-audit-'));
  try {
    execFileSync('git',['init','--quiet',root]); const child=path.join(root,'child'); await fs.mkdir(child);
    for (const name of ['os_git_status','os_git_checkpoint','os_git_rollback']) {
      await assert.rejects(dispatchOsTool(name,{checkpoint:'HEAD'},{workspaceRoot:child}), /outside/);
    }
  } finally { await fs.rm(root,{recursive:true,force:true}); }
});

test('project checks cannot report success for an empty script check or clipped test output', async () => {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'viper-check-audit-'));
  try {
    assert.equal((await projectCheck({cwd:root,checks:['script']})).ok,false);
    await assert.rejects(projectCheck({cwd:root,checks:[]}), /Invalid/);
    await fs.writeFile(path.join(root,'large.test.mjs'), "import test from 'node:test'; test('verbose',()=>console.log('x'.repeat(70000)));\n");
    const result=await projectCheck({cwd:root,checks:['test'],tests:['large.test.mjs']});
    assert.equal(result.ok,true); assert.equal(result.checks[0].truncated,false); assert.equal(result.checks[0].summary.pass,1);
    await fs.writeFile(path.join(root,'failing.test.mjs'), "import test from 'node:test'; test('verbose',()=>console.log('x'.repeat(70000))); test('boom',()=>{throw new Error('boom')});\n");
    const failing=await projectCheck({cwd:root,checks:['test'],tests:['failing.test.mjs']});
    assert.equal(failing.ok,false); assert.equal(failing.checks[0].failures.length,1);
  } finally { await fs.rm(root,{recursive:true,force:true}); }
});

test('unconfirmed kernel cleanup retains its slot and can be retried', async () => {
  const kernels=new PythonKernels({config:{maxKernels:1,idleMs:60000}}); let fail=true;
  kernels.sessions.set('owned',{id:'owned',project:'a',revision:'r',lastUsed:Date.now(),busy:false,memoryLimitEnforced:false,
    process:{close:async()=>{if(fail)throw new Error('cleanup unconfirmed');}}});
  try {
    await assert.rejects(kernels.close('owned'),/unconfirmed/); assert.equal(kernels.list('a').length,1);
    await assert.rejects(kernels.execute({project:'a',revision:'r'},{code:'pass',filename:'x',params:{},timeoutMs:100}),/unconfirmed/);
    fail=false; await kernels.close('owned'); assert.equal(kernels.list('a').length,0);
  } finally {fail=false; await kernels.shutdown();}
});

test('progress discovery bounds paths without initializing Python', async () => {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'viper-progress-audit-'));
  const ws=new PythonWorkspace(new PythonRuntime(parsePythonConfig({},false),root));
  try {
    await fs.mkdir(path.join(root,'projects/demo'),{recursive:true});
    await fs.writeFile(path.join(root,'projects/demo/PROGRESS.md'),'Next: continue render');
    assert.match((await ws.info('demo')).progress.text,/continue render/);
    await assert.rejects(ws.info('../../outside'), /Invalid/);
    assert.equal((await ws.info()).recentProgress.length,1);
  } finally {await ws.close();await fs.rm(root,{recursive:true,force:true});}
});

test('concurrent job starts reserve slots before launching processes', {timeout:60000}, async () => {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'viper-jobs-audit-'));const jobs=new JobManager(root);
  try {
    const command=process.platform==='win32'?'Start-Sleep -Seconds 30':'sleep 30';
    const results=await Promise.allSettled(Array.from({length:8},()=>jobs.start({kind:'shell',command})));
    assert.equal(results.filter(r=>r.status==='fulfilled').length,4);
    assert.equal(results.filter(r=>r.status==='rejected').length,4);
    assert.equal((await jobs.list()).running,4);
  } finally {await jobs.close();await fs.rm(root,{recursive:true,force:true});}
});

test('background completion with uncertain cleanup stays lost until reconciliation succeeds',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'viper-job-cleanup-'));let confirmed=false,released=0;
  const meta={id:'20261122-120000-abcdef',kind:'python',label:'fixture',summary:'fixture',cwd:'.',state:'running',startedAt:Date.now(),timeoutMs:5000,stdoutBytes:0,stderrBytes:0,logTruncated:false};
  const job=new RunningJob(meta,{binary:process.execPath,args:['-e','console.log("complete")'],env:{},summary:'fixture',cleanup:async()=>confirmed},root,root,async()=>{},()=>released++);
  try{
    await job.done;assert.equal(meta.state,'lost');assert.equal(released,0);
    confirmed=true;assert.equal(await job.cancel(),true);assert.equal(meta.state,'cancelled');assert.equal(released,1);
  }finally{confirmed=true;await job.cancel();await fs.rm(root,{recursive:true,force:true});}
});
