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
    'apt-get': 'echo "Inst openssl [3.0.1] (3.0.2 Ubuntu:24.04/noble-security [amd64])"; echo "Inst kept-pkg [1] (2 Ubuntu:24.04/noble-updates [amd64])"',
    'apt-mark': ':', pro: `echo '{"summary": {"ua": {"attached": false}, "num_installed_packages": 512, "num_standard_security_updates": 3}, "packages": []}'`,
    journalctl: 'echo "Accepted publickey for root from 203.0.113.5 port 22 ssh2"; echo "Failed password for invalid user x from 198.51.100.7 port 22"',
    find: 'case "$*" in *".env"*) printf "%s\\n" "$TEST_FOUND";; *id_rsa*) printf "%s\\n" "$TEST_KEYS";; esac',
    docker: 'case "$1" in ps) if [ "$2" = -q ]; then echo c1; else echo "web|nginx|Up|80"; fi;; inspect) case "$*" in *Config.Env*) echo "DB_PASSWORD=docker_plain_value";; *.Name*) echo "/web";; esac;; esac',
  };
  const stubs = Object.entries(commands).map(([name, body]) => `${name}() ( ${body}; )`).join('\n');
  fs.writeFileSync(path.join(bin, 'fixture.sh'), `${stubs}\n` + `timeout() {
  while [[ $1 = -* ]]; do [[ $1 = -k ]] && shift; shift; done; shift
  if [[ $TEST_TIMEOUT = 1 && $5 = f_listen ]]; then return 124; fi
  if [[ $TEST_SCAN_TIMEOUT = 1 && $1 = find ]]; then return 124; fi
  if [[ $TEST_APT_TIMEOUT = 1 && $1 = apt-get ]]; then return 124; fi
  if [[ $TEST_JOURNAL_TIMEOUT = 1 && $1 = journalctl ]]; then return 124; fi
  if [[ $1 = cat && $3 != "$TEST_DIR/"* ]]; then return 1; fi
  if [[ $1 != bash ]]; then "$@"; return $?; fi
  # Keep the pipeline and stdin isolation of the section in a subshell without starting another Git Bash.
  case "$5" in
    f_listen|f_docker|f_creds|f_pkgs|f_logins) (set -o pipefail; "$5");;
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
  assert.match(result.stdout, /upgradable_pkgs: 2 \(simulated dist-upgrade, incl\. kept back\)/, 'kept-back packages count too');
  assert.match(result.stdout, /security_pkgs: openssl/);
  assert.match(result.stdout, /pro: .*num_standard_security_updates: 3/, 'pro JSON is parsed, not cut at 400 bytes');
  assert.match(result.stdout, /failed_log_lines_24h=1 unique_source_ips_24h=1/);
  assert.match(result.stdout, /NOT_SCANNED: .*\/mnt \/media/, 'skipped locations are stated');
  assert.match(result.stdout, /DONE: snapshot only/);
});

for (const [overrides, marker] of [
  [{ TEST_APT_TIMEOUT: '1' }, /upgradable_pkgs: UNKNOWN \(timeout\)\nsecurity_pkgs: UNKNOWN \(timeout\)/],
  [{ TEST_JOURNAL_TIMEOUT: '1' }, /PARTIAL: accepted logins 7d not verified \(timeout\)[\s\S]*PARTIAL: failed logins 24h not verified \(timeout\)/],
]) {
  test(`a probe that times out inside a check is UNKNOWN/PARTIAL, never zero: ${JSON.stringify(overrides)}`, { skip: !bash }, t => {
    const result = fixture(t, ['--no-discover'], overrides);
    assert.equal(result.status, 3, result.stdout);
    assert.match(result.stdout, marker);
    assert.doesNotMatch(result.stdout, /upgradable_pkgs: 0|security_pkgs: none/);
    assert.match(result.stdout, /FAILED, TIMED OUT OR TRUNCATED: \w+ has UNKNOWN\/PARTIAL values/);
    assert.match(result.stdout, /PARTIAL: one or more checks/);
  });
}

/** Runs only the mask() filter of the reference script over the given text. */
function mask(input, show = false) {
  const code = `eval "$(sed -n '/^mask()/,/^}/p' "$1")"; MASK=${show ? 0 : 1}; mask`;
  const run = spawnSync('bash', ['-c', code, 'mask', script], { encoding: 'utf8', input });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
}

test('mask hides secrets in export/indented/quoted/multi-line values, URLs, cron command lines and token shapes', { skip: !bash }, () => {
  const input = [
    'export DB_PASSWORD=leak01', '   API_KEY = "leak02"', 'MODE=fixture', 'DATABASE_URL=postgres://app:leak03@db:5432/app',
    'REDIS_URL=redis://:leak04@cache:6379/0', 'SENTRY_DSN=https://leak05@o1.ingest.sentry.io/1',
    'PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----', 'leak06', '-----END RSA PRIVATE KEY-----"', 'AFTER=visible_after',
    'TLS=-----BEGIN OPENSSH PRIVATE KEY-----', 'leak07', '-----END OPENSSH PRIVATE KEY-----',
    "AUTH_SALT='first", "leak08'", 'CLONE=https://ghp_leak09leak09leak09leak09leak09@github.com/o/r',
    'JWT_X=eyJhbGciOiJIUzI1NiJ9.eyJsZWFrMTAiOjF9.leak10', 'SLACK=xoxb-123456789012-leak11', 'NOTE=sk-ant-api03-leak12leak12leak12',
    '0 3 * * * mysqldump -uroot -pleak13 app > /backup/db.sql', '0 4 * * * pg_dump --password=leak14 app; PGPASSWORD=leak15 psql -c x',
    `*/5 * * * * curl -s -H 'Authorization: Bearer leak16' -H "X-Api-Key: leak17" 'https://x/api?token=leak18&a=1'`,
    '0 1 * * * curl -u admin:leak19 https://h/ --token leak20', '{"password": "leak21", "user": "bob"}', '  db_password: leak22',
    '0 0 * * * mkdir -p /var/log/x && /opt/disk-usage --mode fast',
  ].join('\n');
  const out = mask(input);
  assert.doesNotMatch(out, /leak\d\d/, out);
  for (const kept of ['export DB_PASSWORD=***MASKED***', 'MODE=fixture', 'postgres://app:***MASKED***@db:5432/app', 'redis://:***MASKED***@cache',
    'AFTER=visible_after', 'mysqldump -uroot -p***MASKED***', '"user": "bob"', 'mkdir -p /var/log/x && /opt/disk-usage --mode fast']) {
    assert.ok(out.includes(kept), `${kept}\n${out}`);
  }
  assert.match(out, /PRIVATE_KEY=\*\*\*MASKED\*\*\*\n\*\*\*MASKED\*\*\* \(2 more lines\)\nAFTER=/, 'multi-line values are summarised, not printed');
  assert.match(out, /AUTH_SALT=\*\*\*MASKED\*\*\*\n\*\*\*MASKED\*\*\* \(1 more lines\)/);
  assert.equal(mask(input, true), input, '--show-secrets passes the text through unchanged');
});

test('read-only scans skip network/FUSE mounts and removable media, kill hung probes and mask cron', () => {
  const source = fs.readFileSync(script, 'utf8');
  assert.match(source, /-path \/mnt -o -path \/media/);
  assert.match(source, /NETFS='nfs\|nfs4\|cifs[^']*sshfs\|fuse/);
  assert.match(source, /-fstype \$t/);
  assert.match(source, /timeout -k 5 240 find \//);
  assert.match(source, /timeout -k 5 "\$secs"/);
  for (const probe of ['redis-cli PING', 'rabbitmqctl list_users', 'vault status']) {
    assert.ok(new RegExp(`timeout -k \\d+ \\d+ docker exec "\\$c" ${probe}`).test(source), probe);
  }
  assert.match(source, /crontab -l -u "\$u"[^\n]*\| mask \|/);
  assert.match(source, /cron\.d\/\*[^\n]*\| mask;/);
  assert.doesNotMatch(source, /head -c 400/, 'JSON is never cut mid-document');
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
