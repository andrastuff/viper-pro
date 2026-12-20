import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const dir = path.resolve('skills/server-security-audit');
export const script = path.join(dir, 'references/audit-linux-light.sh');
export const bash = spawnSync('bash', ['--version'], { encoding: 'utf8' }).status === 0;
// Git Bash subprocesses can exceed 30 seconds under concurrent Windows test load.
const FIXTURE_TIMEOUT_MS = process.platform === 'win32' ? 60_000 : 30_000;

/** Run just the audit sections needed by the case, with system probes replaced by fixtures. */
export function fixture(t, args, { overrides = {}, stdin = false, sections = [] } = {}) {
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
  local section="$5"
  case "$section" in
    f_listen|f_docker|f_creds|f_pkgs|f_logins)
      if [[ -n $TEST_AUDIT_SECTIONS && " $TEST_AUDIT_SECTIONS " != *" $section "* ]]; then return 0; fi
      (set -o pipefail; "$section");;
    *) return 0;;
  esac
}\n`);
  fs.writeFileSync(path.join(bin, '.env'), 'API_TOKEN=synthetic_plain_value\nMODE=fixture\n');
  fs.mkdirSync(path.join(bin, 'app'));
  fs.writeFileSync(path.join(bin, 'app', '.env'), 'DB_PASSWORD=discovered_plain_value\n');
  fs.writeFileSync(path.join(bin, 'id_rsa'), '-----BEGIN OPENSSH PRIVATE KEY-----\nsynthetic_key_body\n-----END OPENSSH PRIVATE KEY-----\n');
  // BASH_ENV is not reliably sourced by every bash invocation (observed empty under `node --test`),
  // so the fixture is sourced explicitly and the guard then verifies it really loaded.
  const guard = 'declare -F timeout >/dev/null || exit 97';
  const load = `source ${JSON.stringify(process.platform === 'win32' ? unix(path.join(ub, 'fixture.sh')) : path.join(ub, 'fixture.sh'))}`;
  const invocation = stdin ? ['-s', '--'] : ['-c', `${load}; ${guard}; source "$TEST_SCRIPT" "$@"`, 'audit'];
  const result = spawnSync('bash', [...invocation, ...args.map(arg => arg.replace('$BIN', ub))], { encoding: 'utf8', timeout: FIXTURE_TIMEOUT_MS,
    ...(stdin ? { input: `${load}\n${guard}\n${fs.readFileSync(script, 'utf8')}` } : {}),
    env: { ...process.env, BASH_ENV: `${ub}/fixture.sh`, TEST_SCRIPT: script, TEST_DIR: ub, TEST_AUDIT_SECTIONS: sections.join(' '),
      TEST_FOUND: `${ub}/app/.env`, TEST_KEYS: `${ub}/id_rsa`, ...overrides } });
  assert.equal(result.error, undefined);
  return result;
}
