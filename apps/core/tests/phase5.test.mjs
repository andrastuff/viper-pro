import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import path from 'node:path';import{createHash}from'node:crypto';
import {parsePythonConfig}from'../src/config/python.ts';import{PythonRuntime}from'../src/python/runtime.ts';import{PythonWorkspace}from'../src/python/workspace.ts';
import {requirements}from'../src/python/requirements.ts';import{SkillEngine}from'../src/skills/index.ts';
import{Client}from'@modelcontextprotocol/sdk/client/index.js';import{StreamableHTTPClientTransport}from'@modelcontextprotocol/sdk/client/streamableHttp.js';
import{startOsMcpHttpServer}from'../src/server/os-mcp-server.ts';
import{executeProgram}from'../src/tools/os/shell.ts';

test('managed configuration and requirement parser reject unsafe overrides without global pip',()=>{
 assert.equal(parsePythonConfig({},true).backend,'docker');assert.equal(parsePythonConfig({},false).backend,'native');
 for(const env of [{VIPER_PYTHON_BACKEND:'wrong'},{VIPER_PYTHON_INSTALL_POLICY:'wrong'},{VIPER_PYTHON_MAX_KERNELS:'0'}])assert.throws(()=>parsePythonConfig(env,false));
 assert.throws(()=>parsePythonConfig({VIPER_PYTHON_BACKEND:'native'},true));
 for(const value of ['--user','-r file.txt','https://evil.invalid/a.whl','git+https://x','./local','pkg;python_version>"3"'])assert.throws(()=>requirements([value]));
 assert.deepEqual(requirements(['pillow==13.0.0','numpy>=2,<3']),['pillow==13.0.0','numpy>=2,<3']);
});

test('real persistent venv installs/reuses packages, runs creative code without skills, versions environments and cleans kernels',{timeout:180000},async()=>{
 const root=await fs.mkdtemp(path.resolve('artifacts/p05-runtime-'));const config=parsePythonConfig({},false);
 let workspace=new PythonWorkspace(new PythonRuntime(config,root));let server,client;
 try{
  const first=await workspace.prepare('creative-demo',['pillow==13.0.0']);assert.equal(first.reused,false);
  assert.ok(first.resolved.some(row=>row.toLowerCase()==='pillow==13.0.0'));
  const again=await workspace.prepare('creative-demo',['Pillow']);assert.equal(again.reused,true);assert.equal(again.revision,first.revision);
  const request={project:'creative-demo',revision:first.revision};process.env.VIPER_PHASE5_SECRET='never-forward';
  const state=await workspace.execute({...request,code:'import sys,site,os,json,PIL\nvalue=40\nprint(json.dumps({"prefix":sys.prefix,"base":sys.base_prefix,"userSite":site.ENABLE_USER_SITE,"secret":os.environ.get("VIPER_PHASE5_SECRET")}))'});
  delete process.env.VIPER_PHASE5_SECRET;assert.equal(state.ok,true);const info=JSON.parse(state.stdout);
  assert.notEqual(info.prefix,info.base);const fold=value=>process.platform==='win32'?value.toLowerCase():value;assert.ok(fold(info.prefix).startsWith(fold(root)),'venv inside the workspace (Windows paths are case-insensitive: d:\ vs D:\)');assert.equal(info.userSite,false);assert.equal(info.secret,null);
  assert.equal((await workspace.execute({...request,kernelId:state.kernelId,code:'print(value+2)'})).stdout.trim(),'42');
  const script=`from PIL import Image,ImageDraw\nfrom pathlib import Path\nimport json,os\nframes=[]\nfor x in range(12):\n im=Image.new('RGB',(160,100),'#0f172a');ImageDraw.Draw(im).ellipse((x*10,35,x*10+25,60),fill='#8b5cf6');frames.append(im)\nfile=Path('motion.gif');frames[0].save(file,save_all=True,append_images=frames[1:],duration=60,loop=0)\nprint(json.dumps({'frames':len(frames),'artifact':str(file.resolve().relative_to(Path(os.environ['VIPER_PRO_WORKSPACE_ROOT'])))}))`;
  const file=path.join(root,'projects/creative-demo/animate.py');await fs.writeFile(file,script);
  const sha=createHash('sha256').update(script).digest('hex');
  await assert.rejects(workspace.execute({...request,file:'projects/creative-demo/animate.py',expectedSha256:'0'.repeat(64)}),/File changed/);
  const animation=await workspace.execute({...request,kernelId:state.kernelId,file:'projects/creative-demo/animate.py',expectedSha256:sha});
  assert.equal(animation.ok,true,animation.stderr);assert.equal(JSON.parse(animation.stdout).frames,12);
  const gif=await fs.readFile(path.join(root,'projects/creative-demo/motion.gif'));assert.match(gif.subarray(0,6).toString(),/^GIF8/);
  const failure=await workspace.execute({...request,kernelId:state.kernelId,code:'raise ValueError("repair fixture")'});assert.equal(failure.ok,false);assert.match(failure.stderr,/repair fixture/);
  assert.equal((await workspace.execute({...request,kernelId:state.kernelId,code:'print(value+2)'})).stdout.trim(),'42');
  const clipped=await workspace.execute({...request,kernelId:state.kernelId,code:'print("x"*100000)'});assert.equal(clipped.truncated,true);assert.ok(Buffer.byteLength(clipped.stdout)<=config.maxOutputBytes);
  const next=await workspace.prepare('creative-demo',['colorama==0.4.6']);assert.notEqual(next.revision,first.revision);assert.notEqual(next.generation,first.generation);
  await assert.rejects(workspace.execute({...request,code:'print(1)'}),/revision changed/);
  const current={project:'creative-demo',revision:next.revision};await assert.rejects(workspace.execute({...current,kernelId:state.kernelId,code:'print(1)'}),/revision changed/);
  assert.equal((await fs.readFile(path.join(root,'.viper/python/native/creative-demo',first.generation,'requirements.lock'),'utf8')).includes('colorama'),false);
  await workspace.kernels.close(state.kernelId);
  await assert.rejects(workspace.execute({...current,code:'while True: pass',timeoutMs:1000}),error=>error.code==='PYTHON_TIMEOUT');
  assert.equal((await workspace.info('creative-demo')).kernels.length,0);
  const controller=new AbortController();const pending=workspace.execute({...current,code:'import time; time.sleep(30)'},controller.signal);setTimeout(()=>controller.abort(),500);
  await assert.rejects(pending);assert.equal((await workspace.info('creative-demo')).kernels.length,0);
  await workspace.close();workspace=new PythonWorkspace(new PythonRuntime(config,root));
  assert.equal((await workspace.prepare('creative-demo',['colorama'])).reused,true);assert.ok((await fs.stat(file)).isFile());
  const broken=new PythonWorkspace(new PythonRuntime(config,root,undefined,async(binary,args,options)=>args.includes('install')?{command:'fixture',exitCode:1,stdout:'',stderr:'No matching distribution found for fixture',timedOut:false,durationMs:1}:executeProgram(binary,args,options)));
  try{await assert.rejects(broken.prepare('creative-demo',['missing-fixture==1.0']),error=>error.code==='PYTHON_COMMAND_FAILED');assert.equal((await workspace.info('creative-demo')).environment.revision,next.revision);}finally{await broken.close();}
  const skills=new SkillEngine('skills',{workspaceRoot:root});await skills.init();assert.equal(await skills.getSkill('video-maker'),undefined);assert.ok(await skills.getSkill('narrated-slideshow'));
  server=await startOsMcpHttpServer(0,'127.0.0.1',{workspaceRoot:root,python:workspace,skills});client=new Client({name:'phase5-fixture',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL(server.url),{requestInit:{headers:{authorization:'Bearer '+server.accessToken}}}));
  const catalog=await client.listTools();assert.ok(catalog.tools.some(tool=>tool.name==='python_execute'));
  const result=await client.callTool({name:'python_execute',arguments:{...current,code:'print(6*7)'}});assert.equal(result.isError,false);assert.equal(result.structuredContent.stdout.trim(),'42');
  const metadata=await client.callTool({name:'python_environment_info',arguments:{project:'creative-demo'}});assert.equal(metadata.structuredContent.environment.revision,next.revision);
  await workspace.kernels.close(result.structuredContent.kernelId);
  const tight=new PythonWorkspace(new PythonRuntime({...config,maxKernels:1},root));
  try{
   const a=await tight.execute({...current,code:'x=1'});const b=await tight.execute({...current,code:'print(2)'});
   assert.equal(b.evictedKernel.id,a.kernelId,'idle kernel is evicted and reported instead of failing');
   const busy=tight.execute({...current,kernelId:b.kernelId,code:'import time; time.sleep(3)'});await new Promise(resolve=>setTimeout(resolve,700));
   await assert.rejects(tight.execute({...current,code:'print(3)'}),error=>/kernel limit/.test(error.message)&&/busy/.test(error.detail));await busy;
  }finally{await tight.close();}
  const manifestPath=path.join(root,'.viper/python/native/creative-demo/current.json'),original=await fs.readFile(manifestPath,'utf8');
  try{const corrupt=JSON.parse(original);corrupt.resolved.push('--user');await fs.writeFile(manifestPath,JSON.stringify(corrupt));await assert.rejects(workspace.info('creative-demo'),/Invalid resolved|manifest changed/);}finally{await fs.writeFile(manifestPath,original);}
  const idle=new PythonWorkspace(new PythonRuntime({...config,idleMs:100},root));
  try{await idle.execute({...current,code:'print("temporary")'});const deadline=Date.now()+5000;while((await idle.info('creative-demo')).kernels.length&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,100));assert.equal((await idle.info('creative-demo')).kernels.length,0);}finally{await idle.close();}
 }finally{delete process.env.VIPER_PHASE5_SECRET;await client?.close();await server?.close();await workspace.close();await fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:150});}
});
