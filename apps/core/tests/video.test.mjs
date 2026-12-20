import assert from 'node:assert/strict';
import { localVenvPython } from '../src/config/app-root.ts';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { executeProgram } from '../src/tools/os/shell.ts';
test('video skill renders a real offline MP4 and rejects missing input/failed encoding',async(t)=>{
 const python=localVenvPython()??path.resolve('.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python'); // .venv lives at the app root (monorepo)
 if(!await fs.access(python).then(()=>true,()=>false))return t.skip('video Python runtime not installed (run npm run setup:python -- --video)');
 const deps=await executeProgram(python,['-I','-c','import edge_tts,imageio_ffmpeg,PIL'],{timeoutMs:30000}).catch(()=>undefined);
 if(!deps||deps.exitCode!==0)return t.skip('video Python dependencies not installed (run npm run setup:python -- --video)');
 const workspace=await fs.mkdtemp(path.resolve('artifacts/video-audit-'));
 const code=`import sys,json,wave
from pathlib import Path
sys.path.insert(0,sys.argv[1])
from maker import parameters,render
from frames import Scene
from encoder import encode
root=Path(sys.argv[2]);audio=root/'fixture.wav'
with wave.open(str(audio),'wb') as file:
 file.setnchannels(1);file.setsampwidth(2);file.setframerate(16000);file.writeframes(b'\\0'*16000)
params=parameters({'text':'Offline fixture, no TTS request','title':'Video audit','aspect_ratio':'1:1'})
result=render(params,audio,[])
assert result['durationSeconds']==0.5
assert 'videoUrl' not in result and 'markdownVideo' not in result
try: parameters({})
except ValueError: pass
else: raise AssertionError('Missing text must not synthesize fallback content')
bad=root/'bad.mp4'
try: encode(sys.executable,Scene(params,[],(720,720)),audio,bad,0.5)
except (ValueError,BrokenPipeError,OSError): pass
else: raise AssertionError('Failed encoder cannot report success')
assert not bad.exists()
print(json.dumps(result))`;
 try{
  const result=await executeProgram(python,['-I','-X','utf8','-c',code,path.resolve('skills/narrated-slideshow/scripts'),workspace],{timeoutMs:30000,env:{VIPER_PRO_WORKSPACE_ROOT:workspace}});
  assert.equal(result.exitCode,0,result.stderr+result.stdout);const data=JSON.parse(result.stdout);
  const output=await fs.readFile(path.join(workspace,data.artifact.path));assert.equal(output.subarray(4,8).toString(),'ftyp');assert.ok(output.length>1024);
 }finally{await fs.rm(workspace,{recursive:true,force:true});}
});
