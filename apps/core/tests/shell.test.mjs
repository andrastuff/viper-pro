import assert from 'node:assert/strict';
import test from 'node:test';
import { executeShell,executeProgram } from '../src/tools/os/shell.ts';
test('native shell reports failures, UTF8, output bounds and owns cancellation',async()=>{
 const windows=process.platform==='win32';
 const good=await executeShell(windows?"Write-Output 'halo Ω'":"printf 'halo Ω'");assert.equal(good.exitCode,0,good.stderr);assert.match(good.stdout,/Ω/);
 const bad=await executeShell(windows?"Get-Item -LiteralPath 'Z:\\viper-missing-fixture'":"cat /viper-missing-fixture");assert.notEqual(bad.exitCode,0);
 const timeout=await executeProgram(process.execPath,['-e','setInterval(()=>{},1000)'],{timeoutMs:150});assert.equal(timeout.timedOut,true);assert.equal(timeout.exitCode,124);
 const capped=await executeProgram(process.execPath,['-e','process.stdout.write("Ω".repeat(10000))'],{maxBufferBytes:129});assert.equal(capped.truncated,true);assert.ok(Buffer.byteLength(capped.stdout)<=129);assert.ok(!capped.stdout.includes('\ufffd'));
 const controller=new AbortController();controller.abort();const cancelled=await executeShell('this must never run',{signal:controller.signal});assert.equal(cancelled.cancelled,true);
});
