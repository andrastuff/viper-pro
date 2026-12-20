import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { GeminiModelGateway } from '../src/models/gemini/gateway.ts';
import { parseGeminiModelConfig } from '../src/models/gemini/config.ts';
import { scopeFromAuthenticatedIdentity } from 'viper-engine';

const request={scope:scopeFromAuthenticatedIdentity({actorId:'fixture',appId:'viper-pro'}),conversationId:'conversation',runId:'run',stepId:'step',modelCallId:'model-call',
  model:'fixture-model',maxOutputTokens:77,messages:[{id:'message',role:'user',content:[{type:'text',text:'hello'}]}],
  tools:[{name:'calculate',inputSchema:{type:'object',properties:{value:{type:'number'}}}}]};

test('Gemini compatible gateway rejects malformed calls and honors output limits without paid provider calls',async()=>{
  let mode='text',seen; const sockets=new Set();
  const server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);seen=JSON.parse(Buffer.concat(chunks));
    if(mode==='wait')return;
    res.writeHead(200,{'content-type':'text/event-stream'});
    const base={id:'completion',object:'chat.completion.chunk',created:1,model:'fixture-model'};
    const tool=mode==='malformed';
    const delta=tool?{role:'assistant',tool_calls:[{index:0,id:'call-1',type:'function',function:{name:'calculate',arguments:'{"value":'}}]}:{role:'assistant',content:'Hello'};
    res.write('data: '+JSON.stringify({...base,choices:[{index:0,delta,finish_reason:null}]})+'\n\n');
    res.write('data: '+JSON.stringify({...base,choices:[{index:0,delta:{},finish_reason:tool?'tool_calls':mode==='length'?'length':'stop'}]})+'\n\n');
    if(mode!=='missing-usage')res.write('data: '+JSON.stringify({...base,choices:[],usage:{prompt_tokens:9,completion_tokens:3,total_tokens:12}})+'\n\n');
    res.end('data: [DONE]\n\n');
  });
  server.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const gateway=new GeminiModelGateway({provider:'gemini',apiKey:'offline-fixture',model:'fixture-model',baseUrl:`http://127.0.0.1:${server.address().port}/`,maxRetries:0});
  try{
    const events=[];const ok=await gateway.generate(request,{onEvent:event=>events.push(event)});
    assert.equal(ok.ok,true);assert.equal(ok.usage.totalTokens,12);assert.equal(seen.max_completion_tokens,77);
    assert.ok(events.some(event=>event.type==='text_delta'));
    mode='malformed';const malformed=await gateway.generate(request);assert.equal(malformed.ok,false);assert.equal(malformed.error.code,'invalid_response');
    mode='length';const clipped=await gateway.generate(request);assert.equal(clipped.ok,false);assert.equal(clipped.error.code,'output_limit');
    mode='missing-usage';const unknown=await gateway.generate(request);assert.equal(unknown.usage.source,'unavailable');assert.equal(unknown.usage.totalTokens,null);
    mode='wait';const abort=new AbortController();const pending=gateway.generate(request,{signal:abort.signal});setTimeout(()=>abort.abort(),50);
    const cancelled=await pending;assert.equal(cancelled.ok,false);assert.equal(cancelled.error.code,'cancelled');
    assert.throws(()=>parseGeminiModelConfig({GEMINI_API_KEY:'fixture',GEMINI_BASE_URL:'file:///private',VIPER_MODEL_MAX_RETRIES:'bad'}));
  }finally{for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));}
});

test('Gemini gateway injects skip_thought_signature_validator for generativelanguage.googleapis.com multi-turn tool calls', async () => {
  // viper-engine declares only "." in package.json exports, so its deep dist paths are not importable by specifier.
  // Import the installed (vendored) file by relative path, like tests/delegation-setting.test.mjs does.
  const { toOpenAIParams } = await import('../node_modules/viper-engine/dist/adapters/models/openai/to-request.js');
  const { parseGeminiModelConfig } = await import('../src/models/gemini/config.ts');
  const cfg = parseGeminiModelConfig({ GEMINI_API_KEY: 'fixture' });
  assert.match(cfg.baseUrl, /generativelanguage\.googleapis\.com/);
  const params = toOpenAIParams({
    scope: request.scope, conversationId: 'conversation', runId: 'run', stepId: 'step', modelCallId: 'model-call',
    model: 'gemini-3.5-flash', maxOutputTokens: 128,
    messages: [
      { id: 'm1', role: 'user', content: [{ type: 'text', text: 'hi' }] },
      { id: 'm2', role: 'assistant', content: [], toolCalls: [{ id: 'tc_1', name: 'calc', arguments: {} }] },
      { id: 'm3', role: 'tool', toolCallId: 'tc_1', outcome: 'success', content: [{ type: 'text', text: '42' }] },
    ],
    tools: [],
  }, { thoughtSignatureFallback: 'skip_thought_signature_validator' });
  const assistantMsg = params.messages.find(m => m.role === 'assistant');
  assert.equal(assistantMsg.tool_calls[0].extra_content?.google?.thought_signature, 'skip_thought_signature_validator');
});
