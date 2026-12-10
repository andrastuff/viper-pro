import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import test from 'node:test';
import { loadSkill } from '../src/skills/catalog.ts';
import { CORE_PROMPT } from '../src/runtime/instructions-v2.ts';
import { bash, dir, fixture, script } from './fixtures/server-security-audit.mjs';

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

for (const invalid of ['relative/.env', '/tmp/not-env.txt', '--unknown']) {
  test(`rejects an invalid argument: ${JSON.stringify(invalid)}`, { skip: !bash }, t => {
    const result = fixture(t, [invalid]);
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stdout, /STOP:/);
    assert.doesNotMatch(result.stdout, /LISTENING_SOCKETS/);
  });
}

for (const overrides of [{ TEST_MEMORY: '900' }, { TEST_LOAD: '2.01' }, { TEST_CPUS: 'invalid' }]) {
  test(`load gate stops before any reading for ${JSON.stringify(overrides)}`, { skip: !bash }, t => {
    const result = fixture(t, ['$BIN/.env'], { overrides });
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stdout, /STOP:/);
    assert.doesNotMatch(result.stdout, /LISTENING_SOCKETS|synthetic_plain_value/);
  });
}
