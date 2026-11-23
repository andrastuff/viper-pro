import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { SkillEngine } from '../src/skills/index.ts';
import { DockerSandboxEngine } from '../src/sandbox/docker-engine.ts';
import { dockerOptions } from '../src/sandbox/docker-options.ts';
import { internalAccess } from '../src/server/internal-access.ts';
import { dispatchOsTool } from '../src/tools/os/registry/index.ts';
import { grepFiles } from '../src/tools/os/files/grep.ts';
import { byteRange } from '../src/server/media-files.ts';

test('internal capability rejects unauthenticated calls, wrong tokens and browser origins',()=>{
 const access=internalAccess();assert.equal(access.accepts({headers:{}}),false);
 assert.equal(access.accepts({headers:{authorization:'Bearer '+access.token}}),true);
 assert.equal(access.accepts({headers:{authorization:'Bearer '+'a'.repeat(64)}}),false);
 assert.equal(access.accepts({headers:{authorization:'Bearer '+access.token,origin:'http://evil.invalid'}}),false);
});
test('skill approval pins assets as well as executable scripts, including binary resources',async()=>{
 const root=await fs.mkdtemp(path.resolve('artifacts/skill-audit-'));const skill=path.join(root,'fixture');
 try {
  await fs.mkdir(path.join(skill,'scripts'),{recursive:true});await fs.mkdir(path.join(skill,'assets'));
  await fs.writeFile(path.join(skill,'SKILL.md'),'---\nname: fixture\ndescription: fixture\n---\nFixture');
  await fs.writeFile(path.join(skill,'scripts/run.mjs'),'console.log(JSON.stringify({ok:true}))');
  await fs.writeFile(path.join(skill,'assets/input.bin'),Buffer.from([0,255,1]));
  const engine=new SkillEngine(root,{workspaceRoot:root});await engine.init();const original=await engine.getSkill('fixture');
  assert.equal((await engine.execute({skill:'fixture',revision:original.revision})).exitCode,0);
  await fs.writeFile(path.join(skill,'assets/input.bin'),Buffer.from([0,255,2]));
  await assert.rejects(engine.execute({skill:'fixture',revision:original.revision}),/changed/);
  await engine.refresh();const current=await engine.getSkill('fixture');assert.notEqual(current.revision,original.revision);
  await fs.writeFile(path.join(skill,'requirements.txt'),'new-dependency==1.0');await engine.refresh();
  assert.notEqual((await engine.getSkill('fixture')).revision,current.revision);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
const result=(exitCode=0,stdout='')=>({command:'fixture',exitCode,stdout,stderr:'',durationMs:1,timedOut:false});
test('Docker client does not inherit container cwd/env, and cleanup cannot silently fail',async()=>{
 const calls=[];const root=process.cwd();
 const run=async(binary,args,options)=>{calls.push({binary,args,options});return result();};
 const success=await new DockerSandboxEngine(root,run).execute({command:'echo fixture',cwd:'src',env:{ONLY_CONTAINER:'value'}});
 assert.equal(success.cleanupConfirmed,true);assert.equal(calls[0].options.cwd,undefined);assert.equal(calls[0].options.env,undefined);
 assert.ok(calls[0].args.includes('ONLY_CONTAINER=value'));assert.match(calls[0].args[calls[0].args.indexOf('-w')+1],/^\/workspace\/src$/);
 assert.deepEqual(calls[1].args,['rm','-f',success.containerId]);assert.match(success.containerId,/^viper-sandbox-/);
 const uncertain=await new DockerSandboxEngine(root,async(binary,args)=>args[0]==='run'?result():result(1)).execute({command:'echo fixture'});
 assert.equal(uncertain.exitCode,125);assert.equal(uncertain.cleanupConfirmed,false);assert.match(uncertain.warning,/unconfirmed/);
 const absent=await new DockerSandboxEngine(root,async(binary,args)=>args[0]==='rm'?result(1):result()).execute({command:'echo fixture'});
 assert.equal(absent.cleanupConfirmed,true);
});
test('Docker cannot be configured with unlimited zero resource values',async()=>{
 for(const dockerConfig of [{memoryLimit:'0g'},{cpuLimit:'0'},{cpuLimit:'NaN'}])await assert.rejects(dockerOptions(process.cwd(),'fixture',{command:'x',dockerConfig}));
});
test('mandatory Docker cannot be bypassed via native-capable MCP tools or sandbox preference',async()=>{
 for(const name of ['os_shell_exec','os_docker_exec','os_docker_compose'])await assert.rejects(dispatchOsTool(name,{}, {requireDocker:true}),/disabled by operator policy/);
 await assert.rejects(dispatchOsTool('sandbox_exec',{command:'echo must-not-run',preferEngine:'native'},{requireDocker:true}),/disabled by operator policy/);
});
test('media ranges implement suffix, clamp oversized end and reject invalid/multi ranges',()=>{
 assert.deepEqual(byteRange('bytes=-2',10),{start:8,end:9});assert.deepEqual(byteRange('bytes=2-999',10),{start:2,end:9});
 for(const range of ['bytes=-0','bytes=-','bytes=10-','bytes=5-2','bytes=0-1,3-4','bytes=NaN-'])assert.equal(byteRange(range,10),null);
});
test('cancelled regex work is terminated instead of continuing after run cancellation',async()=>{
 const root=await fs.mkdtemp(path.resolve('artifacts/grep-audit-'));const controller=new AbortController();
 try{
  await fs.writeFile(path.join(root,'fixture.txt'),'a'.repeat(100000)+'!');
  const pending=grepFiles({path:root,pattern:'^(a+)+$',isRegex:true},controller.signal);
  setTimeout(()=>controller.abort(),25);await assert.rejects(pending,/cancelled|abort/i);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
