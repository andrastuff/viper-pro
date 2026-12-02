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

test('security audit loads as instructions (no local entry point) and states the owner-approved full credential scope', async () => {
  const skill = await loadSkill(dir, 'server-security-audit');
  assert.equal(skill.metadata.name, 'server-security-audit');
  assert.equal(skill.entryScript, undefined);
  assert.deepEqual(skill.scripts, []);
  assert.ok(fs.readFileSync(script, 'utf8').length < 16000, 'skill_read must return the complete reference');
  assert.match(CORE_PROMPT, /Akses kredensial dan environment yang relevan sesuai ruang lingkup tugas pengguna/);
  assert.match(skill.instructions, /aca juga kredensial, private key, environment container, cron, sudoers/);
  assert.match(skill.instructions, /seluruh filesystem/);
  assert.match(skill.instructions, /--show-secrets/);
  assert.match(skill.instructions, /wajib sarankan rotasi/i, 'shown values come with a rotation advice');
  assert.match(skill.instructions, /renice 19/, 'the load gate stays documented');
});

/** Only the sections under assertion run, with their system probes replaced by fixtures. */
function fixture(t, args, overrides = {}, stdin = false) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'viper-audit-'));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  const unix = value => (process.platform === 'win32' ? value.replace(/\\/g, '/').replace(/^([a-z]):/i, '/$1') : value);
  const ub = unix(bin);
  const commands = {
    uname: 'if [ "$1" = -s ]; then echo Linux; else echo "Linux fixture"; fi',
    free: 'echo "Mem: 2000 0 0 0 0 ${TEST_MEMORY:-1500}"', uptime: 'echo "up 1 day, load average: ${TEST_LOAD:-0.50}, 0.20, 0.10"',
    getconf: 'echo "${TEST_CPUS:-2}"', renice: ':', ionice: ':',
    ss: 'if [ "${TEST_CONSUME:-0}" = 1 ]; then while read -r line; do :; done; fi; if [ "${TEST_FAIL:-0}" = 1 ]; then exit 1; fi; if [ "${TEST_OVERFLOW:-0}" = 1 ]; then i=0; while [ "$i" -lt 1001 ]; do echo "tcp LISTEN 0 1 0.0.0.0:$i x"; i=$((i+1)); done; else echo "tcp LISTEN 0 128 127.0.0.1:1234 0.0.0.0:*"; fi',
    ufw: 'echo "Status: inactive"', systemctl: ':', 'dpkg-query': 'echo "nginx 1.0"', crontab: 'echo "0 3 * * * /backup.sh"',
    find: 'case "$*" in *".env"*) printf "%s\\n" "$TEST_FOUND";; *id_rsa*) printf "%s\\n" "$TEST_KEYS";; esac',
    docker: 'case "$1" in ps) if [ "$2" = -q ]; then echo c1; else echo "web|nginx|Up|80"; fi;; inspect) case "$*" in *Config.Env*) echo "DB_PASSWORD=docker_plain_value";; *.Name*) echo "/web";; esac;; esac',
  };
  const stubs = Object.entries(commands).map(([name, body]) => `${name}() ( ${body}; )`).join('\n');
  fs.writeFileSync(path.join(bin, 'fixture.sh'), `${stubs}\n` + `timeout() {
  shift
  if [[ $TEST_TIMEOUT = 1 && $5 = f_listen ]]; then return 124; fi
  if [[ $TEST_SCAN_TIMEOUT = 1 && $1 = find ]]; then return 124; fi
  if [[ $1 = cat && $3 != "$TEST_DIR/"* ]]; then return 1; fi
  if [[ $1 != bash ]]; then "$@"; return $?; fi
  # Keep the pipeline and stdin isolation of the section in a subshell without starting another Git Bash.
  case "$5" in
    f_listen|f_docker|f_creds) (set -o pipefail; "$5");;
    *) return 0;;
  esac
}\n`);
  fs.writeFileSync(path.join(bin, '.env'), 'API_TOKEN=synthetic_plain_value\nMODE=fixture\n');
  fs.mkdirSync(path.join(bin, 'app'));
  fs.writeFileSync(path.join(bin, 'app', '.env'), 'DB_PASSWORD=discovered_plain_value\n');
  fs.writeFileSync(path.join(bin, 'id_rsa'), '-----BEGIN OPENSSH PRIVATE KEY-----\nsynthetic_key_body\n-----END OPENSSH PRIVATE KEY-----\n');
  const guard = 'declare -F timeout >/dev/null || exit 97';
  const invocation = stdin ? ['-s', '--'] : ['-c', `${guard}; source "$TEST_SCRIPT" "$@"`, 'audit'];
  const result = spawnSync('bash', [...invocation, ...args.map(arg => arg.replace('$BIN', ub))], { encoding: 'utf8', timeout: 30000,
    ...(stdin ? { input: `${guard}\n${fs.readFileSync(script, 'utf8')}` } : {}),
    env: { ...process.env, BASH_ENV: `${ub}/fixture.sh`, TEST_SCRIPT: script, TEST_DIR: ub,
      TEST_FOUND: `${ub}/app/.env`, TEST_KEYS: `${ub}/id_rsa`, ...overrides } });
  assert.equal(result.error, undefined);
  return result;
}

test('by default finds every .env, credential file and container env everywhere but masks the secret values', { skip: !bash }, t => {
  const result = fixture(t, ['$BIN/.env']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /LISTENING_SOCKETS/);
  assert.match(result.stdout, /mask_secrets=1 discover=1/);
  assert.match(result.stdout, /API_TOKEN=\*\*\*MASKED\*\*\*/, 'a given .env: name kept, value hidden');
  assert.match(result.stdout, /MODE=fixture/, 'non-secret values stay readable');
  assert.match(result.stdout, /DB_PASSWORD=\*\*\*MASKED\*\*\*/, 'a .env found by the whole-filesystem scan');
  assert.match(result.stdout, /\/app\/\.env/, 'its location is listed');
  assert.match(result.stdout, /BEGIN OPENSSH PRIVATE KEY[\s\S]*\*\*\*MASKED: \d+ lines/, 'a key file shows its kind, not its body');
  assert.doesNotMatch(result.stdout, /synthetic_plain_value|discovered_plain_value|docker_plain_value|synthetic_key_body/);
  assert.match(result.stdout, /DONE: snapshot only/);
});

test('--show-secrets prints the real values only when asked; --no-discover reads only the given files', { skip: !bash }, t => {
  const shown = fixture(t, ['--show-secrets', '$BIN/.env']);
  assert.equal(shown.status, 0, shown.stdout);
  assert.match(shown.stdout, /mask_secrets=0/);
  assert.match(shown.stdout, /API_TOKEN=synthetic_plain_value/);
  assert.match(shown.stdout, /DB_PASSWORD=discovered_plain_value/);
  assert.match(shown.stdout, /synthetic_key_body/, 'credential file contents');
  assert.match(shown.stdout, /DB_PASSWORD=docker_plain_value/, 'container environment values');
  const given = fixture(t, ['--no-discover', '--show-secrets', '$BIN/.env']);
  assert.match(given.stdout, /API_TOKEN=synthetic_plain_value/);
  assert.doesNotMatch(given.stdout, /discovered_plain_value/);
});

test('a given .env that cannot be read is reported and the run is incomplete', { skip: !bash }, t => {
  const result = fixture(t, ['--no-discover', '/missing/.env']);
  assert.equal(result.status, 3, result.stdout);
  assert.match(result.stdout, /FAILED OR TIMED OUT reading .env: \/missing\/.env/);
  assert.match(result.stdout, /PARTIAL:/);
});

for (const invalid of ['relative/.env', '/tmp/not-env.txt', '--unknown']) {
  test(`rejects an invalid argument: ${JSON.stringify(invalid)}`, { skip: !bash }, t => {
    const result = fixture(t, [invalid]);
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stdout, /STOP:/);
    assert.doesNotMatch(result.stdout, /LISTENING_SOCKETS/);
  });
}

test('commands cannot consume the remaining SSH stdin script', { skip: !bash }, t => {
  const result = fixture(t, ['--no-discover'], { TEST_CONSUME: '1' }, true);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PACKAGES/);
  assert.match(result.stdout, /DONE:/);
});

for (const overrides of [{ TEST_MEMORY: '900' }, { TEST_LOAD: '2.01' }, { TEST_CPUS: 'invalid' }]) {
  test(`load gate stops before any reading for ${JSON.stringify(overrides)}`, { skip: !bash }, t => {
    const result = fixture(t, ['$BIN/.env'], overrides);
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stdout, /STOP:/);
    assert.doesNotMatch(result.stdout, /LISTENING_SOCKETS|synthetic_plain_value/);
  });
}

for (const overrides of [{ TEST_FAIL: '1' }, { TEST_TIMEOUT: '1' }, { TEST_OVERFLOW: '1' }, { TEST_SCAN_TIMEOUT: '1' }]) {
  test(`failed, timed out, truncated or partial scans remain incomplete: ${JSON.stringify(overrides)}`, { skip: !bash }, t => {
    const result = fixture(t, [], overrides);
    assert.equal(result.status, 3, result.stdout);
    assert.match(result.stdout, /FAILED, TIMED OUT OR TRUNCATED/);
    assert.match(result.stdout, /PARTIAL:/);
    assert.doesNotMatch(result.stdout, /DONE:/);
  });
}
