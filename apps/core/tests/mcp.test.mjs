import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startOsMcpHttpServer } from '../src/server/os-mcp-server.ts';
import { SkillEngine } from '../src/skills/index.ts';
test('real HTTP MCP supports two independent clients, one registry and schema/revision boundaries',async()=>{
 const workspace=await fs.mkdtemp(path.resolve('artifacts/mcp-')); const skills=new SkillEngine('skills',{workspaceRoot:workspace});
 const host=await startOsMcpHttpServer(0,'127.0.0.1',{workspaceRoot:workspace,skills}); const clients=[];
 try{
   assert.equal((await fetch(host.url,{method:'POST',body:'{}'})).status,401);
   const headers={authorization:'Bearer '+host.accessToken};
   await fs.mkdir(path.join(workspace,'output/videos'),{recursive:true});await fs.writeFile(path.join(workspace,'output/videos/fixture.mp4'),'0123456789');
   const mediaUrl=new URL('/videos/fixture.mp4',host.url);
   assert.equal((await fetch(mediaUrl)).status,401);
   const media=await fetch(mediaUrl,{headers:{...headers,range:'bytes=-2'}});
   assert.equal(media.status,206);assert.equal(await media.text(),'89');assert.equal(media.headers.get('access-control-allow-origin'),null);
   assert.equal(media.headers.get('cache-control'),'private, no-store');
   assert.equal((await fetch(mediaUrl,{headers:{...headers,range:'bytes=99-'}})).status,416);
   assert.equal((await fetch(host.url,{method:'POST',headers:{authorization:'Bearer '+host.accessToken,origin:'http://evil.invalid'},body:'{}'})).status,401);
   for(let i=0;i<2;i++){const client=new Client({name:'p0-fixture-'+i,version:'1'});clients.push(client);await client.connect(new StreamableHTTPClientTransport(new URL(host.url),{requestInit:{headers:{authorization:'Bearer '+host.accessToken}}}));}
   const catalog=await clients[0].listTools(); assert.equal(new Set(catalog.tools.map(t=>t.name)).size,catalog.tools.length);
   assert.equal(catalog.tools.find(t=>t.name==='os_process_list').annotations.readOnlyHint,true);
   assert.equal(catalog.tools.find(t=>t.name==='skill_execute').annotations.readOnlyHint,false);
   const listings=await Promise.all(clients.map(client=>client.callTool({name:'os_directory_list',arguments:{path:'.'}})));
   assert.ok(listings.every(result=>result.isError===false));
   const denied=await clients[0].callTool({name:'os_file_read',arguments:{path:'../outside'}}); assert.equal(denied.isError,true);
   const list=await clients[1].callTool({name:'skill_list',arguments:{query:'python'}}); assert.ok(list.structuredContent.items.length>0);
   const bad=await clients[0].callTool({name:'skill_execute',arguments:{skill:'python-data-plotter',revision:'0'.repeat(64),params:{}}});assert.equal(bad.isError,true);
 }finally{await Promise.allSettled(clients.map(client=>client.close()));await host.close();await fs.rm(workspace,{recursive:true,force:true});}
});

test('large JSON Python output is bounded without duplicating the full parsed payload',async()=>{
 const python={runtime:{config:{enabled:true,backend:'native'}},execute:async()=>({ok:true,stdout:JSON.stringify({data:'x'.repeat(65000)}),stderr:''})};
 const host=await startOsMcpHttpServer(0,'127.0.0.1',{python});const client=new Client({name:'bounds-fixture',version:'1'});
 try{
   await client.connect(new StreamableHTTPClientTransport(new URL(host.url),{requestInit:{headers:{authorization:'Bearer '+host.accessToken}}}));
   const response=await client.callTool({name:'python_execute',arguments:{project:'demo',revision:'a'.repeat(64),code:'pass'}});
   assert.equal(response.structuredContent.truncated,true);assert.equal(response.structuredContent.parsedOutput,undefined);
   assert.ok(Buffer.byteLength(JSON.stringify(response.structuredContent))<12000);
 }finally{await client.close();await host.close();}
});
