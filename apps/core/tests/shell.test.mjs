import assert from 'node:assert/strict';
import test from 'node:test';
import { executeShell, executeProgram, compressShellOutput } from '../src/tools/os/shell.ts';
test('native shell reports failures, UTF8, output bounds and owns cancellation',async()=>{
 const windows=process.platform==='win32';
 const good=await executeShell(windows?"Write-Output 'halo Ω'":"printf 'halo Ω'");assert.equal(good.exitCode,0,good.stderr);assert.match(good.stdout,/Ω/);
 const bad=await executeShell(windows?"Get-Item -LiteralPath 'Z:\\viper-missing-fixture'":"cat /viper-missing-fixture");assert.notEqual(bad.exitCode,0);
 const timeout=await executeProgram(process.execPath,['-e','setInterval(()=>{},1000)'],{timeoutMs:150});assert.equal(timeout.timedOut,true);assert.equal(timeout.exitCode,124);
 const capped=await executeProgram(process.execPath,['-e','process.stdout.write("Ω".repeat(10000))'],{maxBufferBytes:129});assert.equal(capped.truncated,true);assert.ok(Buffer.byteLength(capped.stdout)<=129);assert.ok(!capped.stdout.includes('\ufffd'));
 const controller=new AbortController();controller.abort();const cancelled=await executeShell('this must never run',{signal:controller.signal});assert.equal(cancelled.cancelled,true);
});

test('native shell handles variables, quoting, and script blocks cleanly', async () => {
 const windows = process.platform === 'win32';
 const script = windows
   ? '$msg = "viper-scope"; Write-Output "hello $msg"; Write-Output \'$literal $dollars\'; if ($true) { Write-Output "nested-block" }'
   : 'msg="viper-scope"; echo "hello $msg"; echo \'$literal $dollars\'; if true; then echo "nested-block"; fi';
 const result = await executeShell(script);
 assert.equal(result.exitCode, 0, result.stderr);
 assert.match(result.stdout, /hello viper-scope/);
 assert.match(result.stdout, /\$literal \$dollars/);
 assert.match(result.stdout, /nested-block/);
});

test('PowerShell exit code reflects the whole command, not only the last statement', { skip: process.platform !== 'win32' && 'PowerShell only' }, async () => {
 const missing = "'Z:\\\\viper-missing-fixture'";
 // [command, expected exit code, stdout must contain]
 const cases = [
  [`Remove-Item ${missing}; Write-Output ok`, 1, 'ok'],             // earlier cmdlet error is not hidden by a later success
  [`Remove-Item ${missing}`, 1, ''],
  ['cmd /c exit 3; Write-Output ok', 3, 'ok'],                      // non-zero native exit code is kept
  ['Write-Output before; throw "boom"', 1, 'before'],              // uncaught terminating error
  ['Write-Output x; exit 7', 7, 'x'],                               // explicit exit code
  [`Get-Item ${missing} -ErrorAction SilentlyContinue; Write-Output ok`, 0, 'ok'], // deliberately silenced
  [`Get-Item ${missing} -ErrorAction Ignore; Write-Output ok`, 0, 'ok'],
  [`try { Get-Item ${missing} -ErrorAction Stop } catch { Write-Output handled }`, 0, 'handled'],
  ['cmd /c "echo warn 1>&2 & exit 0"', 0, ''],                      // native stderr text alone is not a failure
  ['function Add2($n) { $n + 2 }; $r = Add2 5; Write-Output $r', 0, '7'], // script scope: functions and variables persist
 ];
 for (const [command, exit, out] of cases) {
  const result = await executeShell(command, { timeoutMs: 30000 });
  assert.equal(result.exitCode, exit, `${command}\n${result.stderr}`);
  if (out) assert.match(result.stdout, new RegExp(out));
 }
});

test('Select-Object -First keeps the exit code of the native program it cuts short', { skip: process.platform !== 'win32' && 'PowerShell only' }, async () => {
 // Still running when the third line arrives: without -Wait PowerShell 5.1 kills it and reports -1 (4294967295).
 const program = exit => `node -e "for(let i=1;i<=50;i++)console.log('n'+i); setTimeout(()=>process.exit(${exit}),700)"`;
 const cases = [
  [`${program(0)} | Select-Object -First 3`, 0, 'n1,n2,n3'],
  [`${program(7)} | Select-Object -First 3`, 7, 'n1,n2,n3'],
  [`${program(0)} 2>&1 | select -First 3`, 0, 'n1,n2,n3'],
  // The default must not break the other parameter sets of Select-Object.
  ['1..5 | Select-Object -SkipLast 3', 0, '1,2'],
  ['1..5 | Select-Object -Index 1,3', 0, '2,4'],
  ['1..5 | Select-Object -Last 2', 0, '4,5'],
  ['1,1,2 | Select-Object -Unique', 0, '1,2'],
  ["[pscustomobject]@{a='x'} | Select-Object -ExpandProperty a", 0, 'x'],
 ];
 for (const [command, exit, out] of cases) {
  const result = await executeShell(command, { timeoutMs: 30000 });
  assert.equal(result.exitCode, exit, `${command}\n${result.stderr}`);
  assert.equal(result.stdout.trim().split(/\r?\n/).join(','), out, command);
 }
});

test('shell-runner keeps head+tail on truncation and strips ANSI/progress overwrites', async () => {
 const script = 'process.stdout.write("HEAD_START\\n" + "x".repeat(4000) + "\\nTAIL_ERROR_FOUND\\n")';
 const capped = await executeProgram(process.execPath, ['-e', script], { maxBufferBytes: 512 });
 assert.equal(capped.truncated, true);
 assert.ok(Buffer.byteLength(capped.stdout) <= 512);
 assert.match(capped.stdout, /HEAD_START/);
 assert.match(capped.stdout, /TAIL_ERROR_FOUND/);
 assert.match(capped.stdout, /bytes omitted/);

 const ansiScript = 'process.stdout.write("\\x1b[31mRED_ERR\\x1b[0m\\nspin 10%\\rspin 100%\\n")';
 const clean = await executeProgram(process.execPath, ['-e', ansiScript]);
 assert.equal(clean.exitCode, 0);
 assert.equal(clean.stdout.replace(/\r\n/g, '\n'), 'RED_ERR\nspin 100%\n');
});

test('compressShellOutput collapses repeated/progress lines while preserving JSON, small output, and errors', () => {
  const small = 'line1\nline1\nline1\nline1';
  assert.equal(compressShellOutput(small), small);

  const json = JSON.stringify({ items: Array.from({ length: 60 }, (_, i) => ({ id: i, same: 'x'.repeat(40) })) }, null, 2);
  assert.equal(compressShellOutput(json), json);

  const noisy = [
    ...Array.from({ length: 10 }, (_, i) => `Downloading package-${i} ${'x'.repeat(120)}`),
    'ERROR: build failed at step 3',
    ...Array.from({ length: 35 }, () => `WARN: duplicate warning ${'y'.repeat(60)}`),
  ].join('\n');
  const compressed = compressShellOutput(noisy);
  assert.ok(compressed.length < noisy.length);
  assert.match(compressed, /\[\.\.\. 10 progress lines collapsed \.\.\.\]/);
  assert.match(compressed, /ERROR: build failed at step 3/);
  assert.match(compressed, /\(x35\)/);
});
