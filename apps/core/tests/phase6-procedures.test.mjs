import test from 'node:test';import assert from 'node:assert/strict';
import {scopeFromAuthenticatedIdentity} from 'viper-engine';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {startOsMcpHttpServer} from '../src/server/os-mcp-server.ts';
import {recipeText,readRecipe} from '../src/procedures/recipe.ts';
import {ProcedureBank} from '../src/procedures/bank.ts';
import {parseAppConfig} from '../src/config/env.ts';import {createProEngineAdapters} from '../src/runtime/engine-options.ts';
import {osConnectionId} from '../src/runtime/connection-scope.ts';
const scope=id=>scopeFromAuthenticatedIdentity({actorId:id,appId:'viper-pro',tenantId:'tenant-a'});
const recipe={title:'Render animation',when:'Custom short animation',steps:['Prepare project environment','Render a preview'],verification:['Inspect frames and audio'],requirements:['pillow'],limitations:'Recheck runtime versions'};

test('recipes are bounded structured references and never silently saved',async()=>{
 const text=recipeText(recipe);assert.deepEqual(readRecipe(text),recipe);assert.equal(readRecipe('arbitrary memory'),undefined);
 assert.throws(()=>recipeText({...recipe,steps:[]}));assert.throws(()=>recipeText({...recipe,autorun:'unsafe'}));
 const calls=[];const bank=new ProcedureBank({notes:async(s,q)=>({items:[{noteId:'n1',revision:1,status:'active',text},{noteId:'n2',revision:1,status:'active',text:'other'}],hasMore:false})},
  {propose:async(s,input)=>{calls.push({s,input});return {proposalId:'proposal',status:'pending'};}},
  {accepted:async()=>new Map([['n1',{proposalId:'p1',runId:'run',noteRevision:1,feedbackRevision:1}]])});
 const alice=scope('alice'),proposed=await bank.propose(alice,{runId:'run',feedbackRevision:1,recipe});
 assert.equal(proposed.saved,false);assert.equal(proposed.confirmationText,text);assert.equal(calls[0].s,alice);
 assert.equal((await bank.search(alice,'animation')).items.length,1);
});

test('real MCP binds procedure scope to issued credentials and rejects root/forged actor arguments',async()=>{
 const seen=[];const procedures={search:async(s,q)=>{seen.push(s);return {items:[{owner:s.actorId}],query:q};}};
 const host=await startOsMcpHttpServer(0,'127.0.0.1',{procedures});const clients=[];
 async function connect(token){const c=new Client({name:'phase6-scope',version:'1'});clients.push(c);await c.connect(new StreamableHTTPClientTransport(new URL(host.url),{requestInit:{headers:{authorization:'Bearer '+token}}}));return c;}
 try{
  const alice=scope('alice'),bob=scope('bob');const at=host.credentialForScope(alice),bt=host.credentialForScope(bob);
  assert.notEqual(at,bt);assert.equal(host.credentialForScope(alice),at);
  const a=await connect(at),b=await connect(bt),root=await connect(host.accessToken);
  assert.equal((await a.callTool({name:'procedure_search',arguments:{query:'animation'}})).structuredContent.data.items[0].owner,'alice');
  assert.equal((await b.callTool({name:'procedure_search',arguments:{query:'animation'}})).structuredContent.data.items[0].owner,'bob');
  assert.equal((await root.callTool({name:'procedure_search',arguments:{query:''}})).isError,true);
  assert.equal((await a.callTool({name:'procedure_search',arguments:{query:'',actorId:'bob'}})).isError,true);
  assert.deepEqual(seen.map(s=>s.actorId),['alice','bob']);
  assert.equal((await fetch(host.url,{method:'POST',headers:{authorization:'Bearer '+at,origin:'http://evil.invalid'},body:'{}'})).status,401);
 }finally{await Promise.all(clients.map(c=>c.close()));await host.close();}
});

test('procedure feedback and review require approval even with safe mode disabled',()=>{
 const config=parseAppConfig({VIPER_DB_HOST:'127.0.0.1',VIPER_DB_NAME:'fixture',VIPER_DB_USER:'fixture',VIPER_CURSOR_SECRET:'a'.repeat(64),VIPER_MODEL_PROVIDER:'anthropic',ANTHROPIC_API_KEY:'fixture',VIPER_SAFE_MODE:'false'});
 const adapter=createProEngineAdapters({config,osMcpUrl:'http://127.0.0.1:1/mcp',osMcpToken:'a'.repeat(64)});
 const s=scope('alice'),own=name=>({definition:{ref:{name}},context:{scope:s,connection:{id:osConnectionId(s)}}});
 for(const name of ['procedure_feedback','procedure_review'])assert.equal(adapter.policy.decide(own(name)),'requires_approval');
 assert.equal(adapter.policy.decide(own('procedure_propose')),'execute');
 assert.equal(parseAppConfig({...process.env,VIPER_DB_HOST:'127.0.0.1',VIPER_DB_NAME:'fixture',VIPER_DB_USER:'fixture',VIPER_CURSOR_SECRET:'a'.repeat(64),VIPER_MODEL_PROVIDER:'anthropic',ANTHROPIC_API_KEY:'fixture',VIPER_PROCEDURES_ENABLED:'false'}).proceduresEnabled,false);
});
