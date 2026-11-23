// Live smoke test of platform-specific OS tools on the machine it runs on (CI: Linux, macOS, Windows).
// Fails with a non-zero exit when a tool throws or returns an implausible result for this OS.
import assert from 'node:assert/strict';
import { detectOs } from '../src/tools/os/detector.ts';
import { listProcesses } from '../src/tools/os/processes.ts';
import { getNetStat, getServiceStatus, getSystemStats } from '../src/tools/os/diagnostics.ts';
import { executeShell } from '../src/tools/os/shell.ts';

const checks = [];
async function check(name, run) {
  try { const detail = await run(); checks.push({ name, ok: true, detail }); }
  catch (error) { checks.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) }); }
}

const expectedService = { darwin: 'com.apple.Finder', linux: 'cron', win32: 'EventLog' }[process.platform];

await check('os_info', async () => {
  const info = await detectOs();
  assert.equal(info.platform, process.platform);
  assert.ok(info.defaultShell, 'default shell detected');
  return `${info.platform} ${info.release} shell=${info.defaultShell}`;
});
await check('shell', async () => {
  const result = await executeShell('echo viper-smoke', { timeoutMs: 15000 });
  assert.equal(result.exitCode, 0, result.stderr);
  assert.match(result.stdout, /viper-smoke/);
  return 'echo ok';
});
await check('os_process_list', async () => {
  const result = await listProcesses({ pid: process.pid, limit: 1 });
  assert.equal(result.items[0]?.pid, process.pid, 'finds its own process');
  return `own pid ${process.pid} found`;
});
await check('os_system_stats', async () => {
  const stats = await getSystemStats();
  assert.ok(stats.cpuCores > 0 && stats.totalMemoryBytes > 0);
  assert.ok(Array.isArray(stats.diskStats) && stats.diskStats.length > 0, 'disk stats parsed');
  return `${stats.cpuCores} cores, ${stats.diskStats.length} disks`;
});
await check('os_net_stat', async () => {
  const result = await getNetStat('listening');
  assert.ok(Array.isArray(result.sockets));
  return `${result.sockets.length} listening sockets`;
});
await check('os_service_status', async () => {
  const result = await getServiceStatus(expectedService);
  assert.notEqual(result.status, 'unknown', JSON.stringify(result));
  return `${expectedService}: ${result.status}`;
});

for (const row of checks) console.log(`${row.ok ? 'PASS' : 'FAIL'} ${row.name}: ${row.detail}`);
if (checks.some(row => !row.ok)) process.exit(1);
