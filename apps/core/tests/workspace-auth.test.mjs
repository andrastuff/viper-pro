import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {parseAccessConfig} from '../src/config/access.ts';import {authentication} from '../src/runtime/authentication.ts';
import {parseAppConfig} from '../src/config/env.ts';import {evaluator} from '../src/evolution/evaluation.ts';import {decideProTool} from '../src/runtime/tool-policy.ts';
import {assertWorkspaceExecution} from '../src/workspace/security.ts';
const env={VIPER_DB_HOST:'127.0.0.1',VIPER_DB_USER:'fixture',VIPER_DB_NAME:'fixture',VIPER_CURSOR_SECRET:'a'.repeat(64),VIPER_MODEL_PROVIDER:'anthropic',ANTHROPIC_API_KEY:'offline-fixture'};
test('multi-user requires verified auth and opaque tokens cannot select arbitrary actor/tenant/role',async()=>{
 assert.throws(()=>authentication(parseAccessConfig({VIPER_PRO_ACCESS_MODE:'multiuser'})),/requires verified authentication/);
 const token='offline-account-token';const access=parseAccessConfig({VIPER_PRO_ACCESS_MODE:'multiuser',VIPER_PRO_IDENTITIES_JSON:JSON.stringify([{tokenSha256:createHash('sha256').update(token).digest('hex'),actorId:'alice',tenantId:'team',role:'user'}])});
 const auth=authentication(access);assert.equal(auth.verified,true);assert.equal((await auth.authenticate(token)).actorId,'alice');
 assert.equal(await auth.authenticate('team:operator'),undefined);assert.equal(await auth.authenticate(token+'wrong'),undefined);assert.equal(access.operators.length,0);
 assert.throws(()=>parseAccessConfig({VIPER_PRO_ACCESS_MODE:'other'}));assert.throws(()=>parseAccessConfig({VIPER_PRO_IDENTITIES_JSON:'[{"token":"plaintext"}]'}));
 const external=authentication(parseAccessConfig({VIPER_PRO_ACCESS_MODE:'multiuser'}),async()=>({actorId:'alice',appId:'different-app'}));assert.equal(await external.authenticate('x'),undefined);
});
test('scope-aware policy keeps execution, sharing and evolution review behind approval',()=>{
 assert.throws(()=>assertWorkspaceExecution({operator:false,workspace:{kind:'private'},requireDocker:false}),/requires containers/);
 assert.throws(()=>assertWorkspaceExecution({operator:true,workspace:{kind:'shared'},requireDocker:false}),/requires containers/);
 const config=parseAppConfig({...env,VIPER_SAFE_MODE:'false'}),read=new Set(['workspace_list','progress_read','evolution_list']);
 for(const name of ['evolution_propose','evolution_prepare','evolution_evaluate','evolution_review','workspace_member_set','python_execute','sandbox_exec','job_start','email_send'])assert.equal(decideProTool(config,read,name),'requires_approval');
 assert.equal(decideProTool(config,read,'workspace_tool','os_file_read'),'execute');assert.equal(decideProTool(config,read,'workspace_tool','python_execute'),'requires_approval');
 assert.equal(decideProTool(config,read,'workspace_tool','unknown_tool'),'reject');assert.equal(decideProTool(config,read,'workspace_tool',undefined),'reject');
 assert.equal(decideProTool({...config,requireDocker:true},read,'workspace_tool','skill_execute'),'reject');
 assert.equal(decideProTool(config,read,'evolution_list'),'execute');assert.equal(decideProTool(config,read,'python_environment_prepare'),'execute');
});
test('evolution evaluation fails closed without an external pinned harness',async()=>{
 const config=parseAppConfig(env),root=await fs.mkdtemp(path.join(os.tmpdir(),'viper-harness-'));
 try{await assert.rejects(evaluator(config)(root),/pinned external harness/);
  const file=path.join(root,'harness.mjs');await fs.writeFile(file,'console.log("not trusted")');
  const nested=parseAppConfig({...env,VIPER_EVOLUTION_HARNESS:file,VIPER_EVOLUTION_HARNESS_SHA256:'a'.repeat(64)});
  await assert.rejects(evaluator(nested)(root),/outside the candidate/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
