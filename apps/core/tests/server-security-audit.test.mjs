import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadSkill } from '../src/skills/catalog.ts';
import { CORE_PROMPT } from '../src/runtime/instructions-v2.ts';

const dir = path.resolve('skills/server-security-audit');
const script = path.join(dir, 'references/audit-linux-light.sh');
const bash = spawnSync('bash', ['--version'], { encoding: 'utf8' }).status === 0;

test('security audit loads as instructions and cannot execute against the local host by default', async () => {
  const skill = await loadSkill(dir, 'server-security-audit');
  assert.equal(skill.metadata.name, 'server-security-audit');
  assert.equal(skill.entryScript, undefined);
  assert.deepEqual(skill.scripts, []);
  assert.ok(fs.readFileSync(script, 'utf8').length < 16000, 'skill_read must return the complete reference');
  assert.match(CORE_PROMPT, /Akses kredensial dan environment yang relevan sesuai ruang lingkup tugas pengguna/);
  assert.match(skill.instructions, /baca juga kredensial, private key, environment container, cron, sudoers/);
});

function fixture(t, overrides = {}, stdin = false) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'viper-audit-'));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  const commands = {
    uname: 'if [ "$1" = -s ]; then echo Linux; else echo "Linux fixture"; fi',
    timeout: 'shift; if [ "${TEST_TIMEOUT:-0}" = 1 ] && [ "$1" = ss ]; then exit 124; fi; exec "$@"', free: 'echo "Mem: 2000 0 0 0 0 ${TEST_MEMORY:-1500}"',
    uptime: 'echo "up 1 day, load average: ${TEST_LOAD:-0.50}, 0.20, 0.10"',
    getconf: 'echo "${TEST_CPUS:-2}"', renice: ':', ionice: ':',
    ss: 'if [ "${TEST_CONSUME:-0}" = 1 ]; then while read -r line; do :; done; fi; if [ "${TEST_OVERFLOW:-0}" = 1 ]; then i=0; while [ "$i" -lt 101 ]; do echo item; i=$((i+1)); done; else echo "tcp LISTEN 0 128 127.0.0.1:1234 0.0.0.0:*"; fi', ufw: 'echo "Status: inactive"',
    systemctl: 'echo "no failed units"', 'dpkg-query': 'if [ "${TEST_FAIL:-0}" = 1 ]; then exit 1; fi; echo "nginx 1.0"',
    crontab: 'echo secret-should-never-appear', docker: 'echo secret-should-never-appear',
    find: 'echo secret-should-never-appear', grep: 'echo secret-should-never-appear',
  };
  for (const [name, body] of Object.entries(commands)) {
    const file = path.join(bin, name);
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  }
  fs.writeFileSync(path.join(bin, '.env'), 'API_TOKEN=synthetic_plain_value\nMODE=fixture\n');
  const bashBin = process.platform === 'win32' ? bin.replace(/\\/g, '/').replace(/^([a-z]):/i, '/$1') : bin;
  const command = stdin ? 'export PATH="$TEST_BIN:$PATH"; exec bash -s -- "$TEST_ENV_FILE"' : 'export PATH="$TEST_BIN:$PATH"; exec bash "$TEST_SCRIPT" "$TEST_ENV_FILE"';
  const result = spawnSync('bash', ['-c', command], { encoding: 'utf8', timeout: 15000,
    ...(stdin ? { input: fs.readFileSync(script, 'utf8') } : {}),
    env: { ...process.env, TEST_BIN: bashBin, TEST_SCRIPT: script, TEST_ENV_FILE: `${bashBin}/.env`, ...overrides } });
  assert.equal(result.error, undefined);
  return result;
}

test('light audit reads the specified env values without redaction and avoids unrelated secret sources', { skip: !bash }, t => {
  const result = fixture(t);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /LISTENING_SOCKETS/);
  assert.match(result.stdout, /DONE: limited snapshot/);
  assert.match(result.stdout, /API_TOKEN=synthetic_plain_value/);
  assert.doesNotMatch(result.stdout, /secret-should-never-appear/);
});

test('missing env is reported as incomplete', { skip: !bash }, t => {
  const result = fixture(t, { TEST_ENV_FILE: '/missing/.env' });
  assert.equal(result.status, 3, result.stdout);
  assert.match(result.stdout, /FAILED OR TIMED OUT reading .env/);
  assert.match(result.stdout, /PARTIAL:/);
});

for (const invalidPath of ['', 'relative/.env', '/tmp/not-env.txt']) {
  test(`rejects an invalid env path: ${JSON.stringify(invalidPath)}`, { skip: !bash }, t => {
    const result = fixture(t, { TEST_ENV_FILE: invalidPath });
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stdout, /STOP:/);
    assert.doesNotMatch(result.stdout, /LISTENING_SOCKETS/);
  });
}

test('commands cannot consume the remaining SSH stdin script', { skip: !bash }, t => {
  const result = fixture(t, { TEST_CONSUME: '1' }, true);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PACKAGES/);
  assert.match(result.stdout, /DONE:/);
});

for (const overrides of [{ TEST_MEMORY: '900' }, { TEST_LOAD: '2.01' }, { TEST_CPUS: 'invalid' }]) {
  test(`health gate stops further checks for ${JSON.stringify(overrides)}`, { skip: !bash }, t => {
    const result = fixture(t, overrides);
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stdout, /STOP:/);
    assert.doesNotMatch(result.stdout, /LISTENING_SOCKETS|PACKAGES/);
  });
}

for (const overrides of [{ TEST_FAIL: '1' }, { TEST_TIMEOUT: '1' }, { TEST_OVERFLOW: '1' }]) {
  test(`failed, timed out and truncated checks remain incomplete: ${JSON.stringify(overrides)}`, { skip: !bash }, t => {
    const result = fixture(t, overrides);
    assert.equal(result.status, 3, result.stdout);
    assert.match(result.stdout, /FAILED, TIMED OUT OR TRUNCATED/);
    assert.match(result.stdout, /PARTIAL:/);
    assert.doesNotMatch(result.stdout, /DONE:/);
  });
}
