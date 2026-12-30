import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import dns from 'node:dns/promises';
import {checkUrl,isPrivateIp}from'../src/browser/guard.ts';import{readHttp}from'../src/browser/http.ts';import{browserExtract,webReadDocument}from'../src/browser/structured.ts';
import {browserFetch}from'../src/browser/fetch.ts';import{takeScreenshot}from'../src/browser/screenshot.ts';import{BrowserPool,getSharedBrowserPool,closeSharedBrowserPool}from'../src/browser/pool.ts';
import {gzipSync}from'node:zlib';
async function fixture(){
 const sockets=new Set();let hits=0;const html='<html><head><title>Fixture page</title><meta name="description" content="original metadata"></head><body><h1>Original heading</h1><p>Readable article content for the fixture.</p><a href="https://example.com/item">Item link</a><pre>const value = 42;</pre></body></html>';
 const server=http.createServer((req,res)=>{hits++;if(req.url==='/redirect'){res.writeHead(302,{location:'/page'}).end();return;}if(req.url==='/file'){res.writeHead(302,{location:'file:///not-allowed'}).end();return;}if(req.url==='/wait')return;if(req.url==='/large'){res.end('x'.repeat(3000));return;}if(req.url==='/gzip'){res.writeHead(200,{'content-encoding':'gzip'}).end(gzipSync('x'.repeat(3000)));return;}res.writeHead(200,{'content-type':'text/html'}).end(html);});
 server.on('connection',s=>{sockets.add(s);s.once('close',()=>sockets.delete(s));});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 return {url:`http://127.0.0.1:${server.address().port}`,port:server.address().port,hits:()=>hits,close:async()=>{for(const s of sockets)s.destroy();await new Promise(r=>server.close(r));}};
}
test('public URL guard blocks special IPs, URL credentials and non-HTTP protocols',async()=>{
 for(const ip of ['127.0.0.1','169.254.169.254','192.168.1.1','198.18.0.1','::1','::ffff:7f00:1','2001:db8::1','2002:7f00:1::'])assert.equal(isPrivateIp(ip),true,ip);
 assert.equal(isPrivateIp('8.8.8.8'),false);assert.equal(isPrivateIp('2606:4700:4700::1111'),false);
 for(const url of ['file:///etc/passwd','http://username:secret@example.com','http://[::1]/','http://2130706433/'])await assert.rejects(checkUrl(url));
});
test('HTTP pins the checked address, checks redirects before following, bounds bodies and honors cancellation',async()=>{
 const f=await fixture(),lookup=dns.lookup;let resolutions=0;
 try{
  await assert.rejects(readHttp(f.url));assert.equal(f.hits(),0,'private target never contacted');
  dns.lookup=async()=>{resolutions++;return [{address:'127.0.0.1',family:4}];};
  const pinned=await readHttp(`http://rebind.invalid:${f.port}/page`,{allowPrivateForTesting:true});assert.match(pinned.text,/Original heading/);assert.equal(resolutions,1,'request uses pinned IP without a second DNS lookup');dns.lookup=lookup;
  const redirected=await readHttp(f.url+'/redirect',{allowPrivateForTesting:true});assert.equal(redirected.url,f.url+'/page');
  await assert.rejects(readHttp(f.url+'/file',{allowPrivateForTesting:true}),/HTTP/);
  await assert.rejects(readHttp(f.url+'/large',{allowPrivateForTesting:true,maxBytes:1024}),/size limit/);
  await assert.rejects(readHttp(f.url+'/gzip',{allowPrivateForTesting:true,maxBytes:1024}),/size limit/);assert.equal((await readHttp(f.url+'/gzip',{allowPrivateForTesting:true})).text.length,3000);
  await assert.rejects(readHttp(f.url+'/wait',{allowPrivateForTesting:true,timeoutMs:30}));
  const abort=new AbortController();abort.abort();await assert.rejects(readHttp(f.url,{allowPrivateForTesting:true,signal:abort.signal}));
 }finally{dns.lookup=lookup;await f.close();}
});
test('structured extraction uses original HTML and token bounds preserve partial-result metadata',async()=>{
 const f=await fixture();try{
  const options={url:f.url+'/page',allowPrivateForTesting:true};
  const headings=await browserExtract({...options,what:'headings'});assert.ok(headings.data.some(h=>h.text==='Original heading'));
  const metadata=await browserExtract({...options,what:'metadata'});assert.equal(metadata.data.description,'original metadata');
  const links=await browserExtract({...options,what:'links'});assert.equal(links.data[0].url,'https://example.com/item');
  const article=await browserFetch({...options,format:'text',maxChars:500});assert.equal(article.content.kind,'untrusted_web_content');assert.match(article.content.text,/Readable article/);
  const doc=await webReadDocument({...options,maxChars:30});assert.equal(doc.content.length,30);assert.equal(doc.truncated,true);
 }finally{await f.close();}
});
test('uncertain browser context cleanup is bounded and retains admission until browser closure is confirmed',async()=>{
 const context={route:async()=>{},routeWebSocket:async()=>{},newPage:async()=>({}),close:()=>new Promise(()=>{})};
 const browser={isConnected:()=>true,newContext:async()=>context,close:async()=>{}};
 const pool=new BrowserPool({cleanupTimeoutMs:20});pool.browser=browser;
 await assert.rejects(pool.withPage(async()=>42),/cleanup unconfirmed/);assert.equal(pool.gate.active,1);
 await pool.close();assert.equal(pool.gate.active,0);
});
test('browser close waits for Playwright fallback and still rejects an unconfirmed shutdown',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const pool=new BrowserPool();
 const tick=async ms=>{await new Promise(resolve=>setImmediate(resolve));t.mock.timers.tick(ms);};
 // Playwright falls back to killing the process at 30s. The exit notification may arrive later.
 pool.browser={close:()=>new Promise(resolve=>setTimeout(resolve,31_000))};
 const confirmed=pool.close();
 await tick(31_000);
 await confirmed;
 pool.browser={close:()=>new Promise(()=>{})};
 const stuck=assert.rejects(pool.close(),/Browser process cleanup unconfirmed/);
 await tick(36_000);
 await stuck;
});
test('native operator browser uses fresh contexts and screenshots stay inside the selected workspace',{timeout:90000},async t=>{
 const executable=process.env.VIPER_BROWSER_EXECUTABLE||(process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':'');
 if(!executable||!await fs.access(executable).then(()=>true,()=>false)){t.skip('native browser executable unavailable; requires target browser smoke');return;}
 const f=await fixture();
 // A failed browser close must not leave the HTTP listener alive until the file timeout.
 t.after(()=>f.close());
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'viper-browser-root-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:5}));
 const prior=process.env.VIPER_BROWSER_EXECUTABLE;
 process.env.VIPER_BROWSER_EXECUTABLE=executable;
 try{
  const pool=getSharedBrowserPool();
  await pool.withPage(async page=>{await page.goto(f.url);await page.evaluate(()=>{document.cookie='private=alpha';});},{allowPrivateForTesting:true});
  const cookie=await pool.withPage(async page=>{await page.goto(f.url);return page.evaluate(()=>document.cookie);},{allowPrivateForTesting:true});assert.equal(cookie,'');
  for(let i=0;i<4;i++){const abort=new AbortController();const pending=pool.withPage(page=>page.goto(f.url+'/wait'),{allowPrivateForTesting:true,signal:abort.signal});setTimeout(()=>abort.abort(),40);await assert.rejects(pending);}
  const result=await takeScreenshot({url:f.url,name:'fixture.png',workspaceRoot:root,allowPrivateForTesting:true});assert.equal(result.path,'output/browser/fixture.png');
  assert.equal((await fs.readFile(path.join(root,result.path))).subarray(1,4).toString(),'PNG');
  await assert.rejects(takeScreenshot({url:f.url,workspaceRoot:root,outputDir:'../escape',allowPrivateForTesting:true}),/outside/);
 }finally{
  if(prior===undefined)delete process.env.VIPER_BROWSER_EXECUTABLE;else process.env.VIPER_BROWSER_EXECUTABLE=prior;
  await closeSharedBrowserPool();
 }
});
