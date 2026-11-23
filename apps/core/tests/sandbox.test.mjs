import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { NativeSandboxEngine } from '../src/sandbox/native-engine.ts';
import { AdaptiveSandboxRunner } from '../src/sandbox/adaptive-runner.ts';
import { dockerOptions } from '../src/sandbox/docker-options.ts';
import { dispatchOsTool } from '../src/tools/os/registry/index.ts';
import { listProcesses } from '../src/tools/os/processes.ts';

test('native sandbox uses configured workspace and never claims OS isolation; forced Docker fails closed',async()=>{
 const root=await fs.mkdtemp(path.resolve('artifacts/sandbox-'));
 try {
  const engine=new NativeSandboxEngine(root);
  const result=await engine.execute({command:process.platform==='win32'?'(Get-Location).Path':'pwd'});
  assert.equal(result.exitCode,0);assert.equal(result.sandboxed,false);assert.equal(result.stdout.trim().toLowerCase(),root.toLowerCase());
  await assert.rejects(engine.execute({command:'echo impossible',cwd:'../'}),/workspace/i);
  const runner=new AdaptiveSandboxRunner(root);runner.getDockerState=async()=>({available:false,daemonRunning:false});
  await assert.rejects(runner.execute({command:'echo must-not-run',preferEngine:'docker'}),/Docker sandbox requested/);
  const viaTool=await dispatchOsTool('sandbox_exec',{command:process.platform==='win32'?'(Get-Location).Path':'pwd',preferEngine:'native'},{workspaceRoot:root});
  assert.equal(viaTool.stdout.trim().toLowerCase(),root.toLowerCase());
 }finally{await fs.rmdir(root);}
});
test('Docker argv defaults are bounded and keep shell metacharacters in the container command',async()=>{
 const args=await dockerOptions(process.cwd(),'viper-fixture',{command:'echo "one; two"'});
 for(const flag of ['--memory=2g','--cpus=2.0','--pids-limit=100','--network=none','--read-only','--cap-drop=ALL'])assert.ok(args.includes(flag));
 assert.equal(args.at(-1),'echo "one; two"');
 await assert.rejects(dockerOptions(process.cwd(),'viper-fixture',{command:'x',dockerConfig:{pidsLimit:0}}));
});
test('real OS process inspection returns this test process without exposing command lines',async()=>{
 const result=await listProcesses({pid:process.pid,limit:1});
 assert.equal(result.items[0].pid,process.pid);assert.equal('commandLine' in result.items[0],false);
});
