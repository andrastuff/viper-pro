import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {ResourceGate}from'../src/runtime/resource-gate.ts';import {JobManager}from'../src/jobs/manager.ts';import {PythonKernels}from'../src/python/kernels.ts';
test('aggregate resource admission is bounded and releasing twice cannot steal another slot',()=>{
 const gate=new ResourceGate('fixture',2),a=gate.reserve(),b=gate.reserve();assert.throws(()=>gate.reserve(),/limit/);a();a();assert.equal(gate.active,1);const c=gate.reserve();assert.equal(gate.active,2);b();c();assert.equal(gate.active,0);
});
test('kernel startup failure releases aggregate admission after confirmed cleanup',async()=>{
 const gate=new ResourceGate('Python kernel',1),kernels=new PythonKernels({config:{idleMs:60000,maxKernels:1},paths:{python:async()=>{throw new Error('fixture unavailable');}}},gate);
 try{await assert.rejects(kernels.execute({project:'a',revision:'r'},{code:'pass',filename:'x',params:{},timeoutMs:1000}),/unavailable/);assert.equal(gate.active,0);}finally{await kernels.shutdown();}
});
test('aggregate job limit spans managers and is released on cancellation and failed preparation',{timeout:60000},async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'viper-global-jobs-'));await fs.mkdir(path.join(root,'a'));await fs.mkdir(path.join(root,'b'));
 const gate=new ResourceGate('Job',1),a=new JobManager(path.join(root,'a'),{admission:gate}),b=new JobManager(path.join(root,'b'),{admission:gate});
 try{
  const first=await a.start({kind:'shell',command:process.platform==='win32'?'Start-Sleep -Seconds 30':'sleep 30'});
  await assert.rejects(b.start({kind:'shell',command:'echo denied'}),/limit reached/);assert.equal(gate.active,1);
  await a.cancel(first.jobId);assert.equal(gate.active,0);await assert.rejects(b.start({kind:'shell'}));assert.equal(gate.active,0);
  const next=await b.start({kind:'shell',command:'echo complete'});assert.equal((await b.status(next.jobId,{waitMs:30000})).state,'succeeded');assert.equal(gate.active,0);
 }finally{await a.close();await b.close();await fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:150});}
});
