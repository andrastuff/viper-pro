import test from 'node:test';import assert from'node:assert/strict';import fs from'node:fs/promises';import path from'node:path';
import{PythonRuntime}from'../src/python/runtime.ts';import{parsePythonConfig}from'../src/config/python.ts';
test('Docker Python uses stable workspace paths, explicit network policy, resource limits and task-owned cleanup',async()=>{
 const root=await fs.mkdtemp(path.resolve('artifacts/p05-docker-'));const calls=[];
 const run=async(binary,args,options)=>{calls.push({binary,args,options});return{command:binary,exitCode:0,stdout:args[0]==='image'?'sha256:'+'a'.repeat(64)+'\n':args[0]==='run'?'{}':'',stderr:'',timedOut:false,durationMs:1};};
 const runtime=new PythonRuntime(parsePythonConfig({VIPER_PYTHON_BACKEND:'docker'},true),root,undefined,run);
 try{
  const command=await runtime.command('/workspace/.viper/python/docker/p/g/bin/python',['-I','-c','print(1)']);
  assert.ok(command.args.includes('--network=none'));assert.ok(command.args.includes('--read-only'));assert.ok(command.args.includes('--memory=2048m'));
  assert.ok(command.args.includes(root.replaceAll('\\','/')+':/workspace'));assert.equal(command.args.includes('--privileged'),false);
  const install=await runtime.command('/workspace/venv/bin/python',['-m','pip','install','pillow'],true);assert.ok(install.args.includes('--network=bridge'));
  await runtime.execute('/workspace/venv/bin/python',['-c','print(1)'],Date.now()+10000);
  const launch=calls.find(call=>call.args[0]==='run');const name=launch.args[launch.args.indexOf('--name')+1];assert.match(name,/^viper-python-/);
  assert.ok(calls.some(call=>call.args.join(' ')==='rm -f '+name));
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
