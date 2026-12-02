import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadSkill } from '../src/skills/catalog.ts';

const python = ['python', 'python3'].find(cmd => spawnSync(cmd, ['--version'], { encoding: 'utf8' }).status === 0);
const hasReportlab = Boolean(python) && spawnSync(python, ['-c', 'import reportlab'], { encoding: 'utf8' }).status === 0;
const hasFitZ = Boolean(python) && spawnSync(python, ['-c', 'import pymupdf'], { encoding: 'utf8' }).status === 0 || Boolean(python) && spawnSync(python, ['-c', 'import fitz'], { encoding: 'utf8' }).status === 0;
const sshDir = path.resolve('skills/ssh-remote-exec');
const auditDir = path.resolve('skills/server-security-audit');
const pdfDir = path.resolve('skills/security-report-pdf');

test('ssh-remote-exec: one script, host keys verified, uses sys.executable guidance, load gate only for heavy scripts', async () => {
  const skill = await loadSkill(sshDir, 'ssh-remote-exec');
  assert.equal(skill.metadata.name, 'ssh-remote-exec');
  assert.ok(!fs.existsSync(path.join(sshDir, 'ssh_exec.py')), 'no duplicate copy next to scripts/');
  assert.match(skill.instructions, /RejectPolicy/);
  assert.match(skill.instructions, /sys\.executable/);
  assert.match(skill.instructions, /`--cmd` \*\*tidak\*\* dicegat/, 'diagnosing a busy host is not blocked');
  const source = fs.readFileSync(path.join(sshDir, 'scripts/ssh_exec.py'), 'utf8');
  assert.match(source, /a\.max_load = 0\.8 if a\.script else 0\.0/);
  assert.match(source, /save_host_keys/, '--accept-new keeps the key (trust on first use only)');
  assert.match(source, /allow_agent=target\["agent"\], look_for_keys=False/, 'agent for login, only listed key files');
  assert.doesNotMatch(source, /AgentRequestHandler|forward_agent/, 'the agent is never forwarded to the server');
});

test('server-security-audit: distinguishes unique IPs from failed log lines, uses a simulated apt-get dist-upgrade, and records findings json', async () => {
  const skill = await loadSkill(auditDir, 'server-security-audit');
  assert.match(skill.instructions, /findings-<host>\.json/);
  assert.match(skill.instructions, /unique_source_ips_24h/);
  const script = fs.readFileSync(path.join(auditDir, 'references/audit-linux-light.sh'), 'utf8');
  assert.match(script, /unique_source_ips_24h/);
  assert.match(script, /apt-get -s dist-upgrade/);
  assert.match(script, /DOCKER-USER/);
  assert.match(script, /sshd_config\.d/);
});

test('ssh-remote-exec: the script parses its options without a connection', { skip: !python }, () => {
  const help = spawnSync(python, [path.join(sshDir, 'scripts/ssh_exec.py'), '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /--max-load/);
  assert.match(help.stdout, /--accept-new/);
});

function buildReport(t, data) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'viper-report-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'data.json'), output = path.join(dir, 'out.pdf');
  fs.writeFileSync(input, JSON.stringify(data));
  const run = spawnSync(python, [path.join(pdfDir, 'scripts/build_report.py'), '--data', input, '--out', output], { encoding: 'utf8', timeout: 60000 });
  return { ...run, output };
}

test('security-report-pdf: builds the fixed-format PDF from the example data and verifies layout with check_report.py', { skip: !hasReportlab }, async t => {
  const skill = await loadSkill(pdfDir, 'security-report-pdf');
  assert.match(skill.instructions, /Cakupan dan Keterbatasan/);
  assert.match(skill.instructions, /check_report\.py/);
  const example = JSON.parse(fs.readFileSync(path.join(pdfDir, 'references/example.json'), 'utf8'));
  const run = buildReport(t, example);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(fs.readFileSync(run.output).subarray(0, 5).toString(), '%PDF-');
  if (hasFitZ) {
    const check = spawnSync(python, [path.join(pdfDir, 'scripts/check_report.py'), '--pdf', run.output, '--data', path.join(pdfDir, 'references/example.json')], { encoding: 'utf8' });
    assert.equal(check.status, 0, check.stdout + check.stderr);
    assert.equal(JSON.parse(check.stdout).ok, true);
    const wrapped = {
      ...example,
      title: 'Laporan Audit Keamanan Infrastruktur Produksi & Pemulihan Bencana Terpadu',
      subtitle2: 'Audit ulang lengkap dan pemeriksaan indikator insiden keamanan pada seluruh layanan kontainer',
      meta: [['Sistem', 'fixture-compute-instance-001, Ubuntu 26.04 LTS, kernel 7.0.0-22, 4 CPU, RAM 15 GB, Docker 29.6.2'], ...example.meta.slice(1)],
    };
    const wrappedRun = buildReport(t, wrapped);
    assert.equal(wrappedRun.status, 0, wrappedRun.stdout + wrappedRun.stderr);
    const wrappedCheck = spawnSync(python, [path.join(pdfDir, 'scripts/check_report.py'), '--pdf', wrappedRun.output], { encoding: 'utf8' });
    assert.equal(wrappedCheck.status, 0, wrappedCheck.stdout + wrappedCheck.stderr);
    assert.deepEqual(JSON.parse(wrappedCheck.stdout).errors, []);
  }
});

test('security-report-pdf: refuses secrets without echoing them, and a report without its limits chapter', { skip: !hasReportlab }, t => {
  const example = JSON.parse(fs.readFileSync(path.join(pdfDir, 'references/example.json'), 'utf8'));
  const leaked = buildReport(t, { ...example, sections: [...example.sections, { title: 'X', blocks: [{ type: 'p', text: 'password=SuperSecret123' }] }] });
  assert.equal(leaked.status, 2);
  assert.match(leaked.stdout, /REFUSED: .*secret \(password\)/);
  assert.doesNotMatch(leaked.stdout, /Super/, 'the refusal names the kind, never the value');
  assert.match(leaked.stdout, / at data\.sections\[6\]\.blocks\[0\]\.text\./, 'and where it is');
  const leaks = [
    ['URL credentials', 'DATABASE_URL=postgres://app:Pw0rdValue@db/app'], ['JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.Pw0rdValue'],
    ['GitHub token', `ghp_${'Pw0rdValue'.repeat(4)}`], ['API key sk-', 'sk-ant-api03-Pw0rdValuePw0rdValue'], ['Slack token', 'xoxb-1234-Pw0rdValue'],
    ['AWS key', 'AKIAPW0RDVALUEXXXXXX'], ['password', '{"password": "Pw0rdValue"}'], ['PEM block', '-----BEGIN OPENSSH PRIVATE KEY-----'],
    ['bearer token', 'Authorization: Bearer Pw0rdValuePw0rd'],
  ];
  for (const [kind, text] of leaks) {
    const run = buildReport(t, { ...example, sections: [...example.sections, { title: 'X', blocks: [{ type: 'code', text }] }] });
    assert.equal(run.status, 2, `${kind}: ${run.stdout}`);
    assert.ok(run.stdout.includes(`secret (${kind}) at data.sections[6].blocks[0].text`), run.stdout);
    assert.doesNotMatch(run.stdout, /Pw0rd|PW0RD/, 'never echoes the value');
  }
  const masked = buildReport(t, { ...example, sections: [{ title: '0. Bukti', blocks: [{ type: 'p', text: 'DB_PASSWORD=***MASKED***, postgres://app:***MASKED***@db/app, token=${API_TOKEN}' }] }, ...example.sections] });
  assert.equal(masked.status, 0, `masked values are allowed: ${masked.stdout}${masked.stderr}`);
  const noLimits = buildReport(t, { ...example, sections: example.sections.filter(section => !/keterbatasan|limitations/i.test(section.title)) });
  assert.equal(noLimits.status, 2);
  assert.match(noLimits.stdout, /Keterbatasan/);
});

test('security-report-pdf: check_report.py uses the same page margin as build_report.py', () => {
  const build = fs.readFileSync(path.join(pdfDir, 'scripts/build_report.py'), 'utf8');
  const check = fs.readFileSync(path.join(pdfDir, 'scripts/check_report.py'), 'utf8');
  const cm = Number(build.match(/^MARGIN = ([\d.]+) \* cm/m)[1]);
  assert.match(build, /leftMargin=MARGIN, rightMargin=MARGIN, topMargin=MARGIN, bottomMargin=MARGIN/);
  assert.ok(Math.abs(Number(check.match(/^PAGE_MARGIN_PT = ([\d.]+)/m)[1]) - cm * 72 / 2.54) < 0.01);
});

test('security-report-pdf: check_report.py flags overlapping, margin, off-page text and TOC mismatches', { skip: !hasReportlab || !hasFitZ }, t => {
  const example = path.join(pdfDir, 'references/example.json');
  const run = buildReport(t, JSON.parse(fs.readFileSync(example, 'utf8')));
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const damage = {
    overlap: "b = [s['bbox'] for bl in p.get_text('dict')['blocks'] if bl['type'] == 0 for l in bl['lines'] for s in l['spans'] if s['text'].strip() and 100 < s['bbox'][1] < 700][0]; p.insert_text((b[0] + 4, b[3] - 2), 'OVERLAPPING TEXT', fontsize=10)",
    margin: "p.insert_text((20, 300), 'IN LEFT MARGIN', fontsize=10)",
    bottom: "p.insert_text((100, p.rect.height - 48), 'IN BOTTOM MARGIN', fontsize=10)",
    offPage: "p.insert_text((p.rect.width + 30, 300), 'OFF PAGE TEXT', fontsize=10)",
    toc: "d.set_toc([[1, '', 3]] + [e for e in d.get_toc() if not e[1].startswith('2.')] + [[1, '2. Ruang Lingkup dan Metode Lain', 3]])",
    tocPage: "d.new_page(); d.set_toc([[e[0], e[1], 4 if e[1].startswith('6.') else e[2]] for e in d.get_toc()])",
  };
  const expected = {
    overlap: /text_overlap: p\.3 'OVERLAPPING TEXT' overlaps/, margin: /horizontal_overflow: p\.3 .*IN LEFT MARGIN/,
    bottom: /vertical_overflow: p\.3 .*IN BOTTOM MARGIN/, offPage: /off_page: p\.3 .*OFF PAGE TEXT/,
    toc: /toc_mismatch: section '2\. ruang lingkup dan metode' missing from PDF bookmarks/,
    tocPage: /toc_page_mismatch: section '6\. cakupan dan keterbatasan' printed on p\.3, bookmark p\.4/,
  };
  for (const [name, code] of Object.entries(damage)) {
    const out = `${run.output}.${name}.pdf`;
    const edit = spawnSync(python, ['-c', `import sys\ntry:\n import pymupdf as f\nexcept ImportError:\n import fitz as f\nd = f.open(sys.argv[1]); p = d[2]\n${code}\nd.save(sys.argv[2])`, run.output, out], { encoding: 'utf8' });
    assert.equal(edit.status, 0, edit.stderr);
    const check = spawnSync(python, [path.join(pdfDir, 'scripts/check_report.py'), '--pdf', out, '--data', example], { encoding: 'utf8' });
    assert.equal(check.status, 1, `${name}: ${check.stdout}${check.stderr}`);
    const errors = JSON.parse(check.stdout).errors.join('\n');
    assert.match(errors, expected[name], `${name}: ${errors}`);
  }
});

/** Runs a Python snippet with scripts/ on sys.path; prints JSON results. */
function pyJson(code) {
  const run = spawnSync(python, ['-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(path.join(sshDir, 'scripts'))})\n${code}`], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

test('ssh-remote-exec: aliases from ~/.ssh/config, explicit options win, Match and ProxyJump handled', { skip: !python }, () => {
  // OpenSSH: the first value obtained wins, so the catch-all Host * block goes last.
  const config = 'Host prod-web web-*\n  HostName 10.0.0.5\n  User deploy\n  Port 2222\n  IdentityFile ~/.ssh/prod_key\nHost !nope other\n  HostName other.example\nMatch host x\n  User matched\nHost jump\n  ProxyJump bastion\nHost *\n  User fallback';
  const out = pyJson(`from ssh_target import resolve
c = ${JSON.stringify(config)}
print(json.dumps({
  'alias': resolve('prod-web', config_text=c, home_keys=['d']),
  'wild': resolve('web-2', config_text=c, home_keys=['d'])['hostname'],
  'explicit': resolve('prod-web', user='root', port=22, key='/k', config_text=c, home_keys=['d']),
  'plain': resolve('1.2.3.4', config_text='', home_keys=['~/.ssh/id_ed25519']),
  'other': resolve('other', config_text=c, home_keys=['d']),
  'jump': resolve('jump', config_text=c, home_keys=['d'])['proxyjump'],
}))`);
  assert.equal(out.alias.hostname, '10.0.0.5');
  assert.equal(out.alias.user, 'deploy', 'the specific block wins over the later Host * block');
  assert.equal(out.alias.port, 2222);
  assert.match(out.alias.keys[0], /prod_key$/);
  assert.equal(out.alias.from_config, true);
  assert.equal(out.wild, '10.0.0.5', 'wildcard host patterns');
  assert.deepEqual([out.explicit.user, out.explicit.port, out.explicit.keys], ['root', 22, ['/k']], 'CLI options win');
  assert.deepEqual([out.plain.hostname, out.plain.user, out.plain.port, out.plain.from_config], ['1.2.3.4', 'root', 22, false]);
  assert.equal(out.other.hostname, 'other.example');
  assert.equal(out.other.user, 'fallback', 'Match blocks are skipped, not misapplied');
  assert.equal(out.jump, 'bastion', 'ProxyJump is detected (the script then stops with a clear message)');
});

test('ssh-remote-exec: connection failures get a specific reason and next step', { skip: !python }, () => {
  const out = pyJson(`from ssh_target import explain
t = {'user': 'deploy', 'hostname': 'h', 'port': 22, 'keys': ['/home/u/.ssh/id_ed25519']}
def err(name, text=''): return type(name, (Exception,), {})(text)
print(json.dumps([explain(e, t) for e in [
  err('SSHException', "Server 'h' not found in known_hosts"), err('BadHostKeyException', 'x'), err('AuthenticationException', 'Authentication failed.'),
  err('PasswordRequiredException', 'Private key file is encrypted'), err('NoValidConnectionsError', 'Unable to connect to port 22'), err('OSError', 'odd')]]))`);
  assert.match(out[0], /^HOST KEY UNKNOWN .*--accept-new/);
  assert.match(out[1], /^HOST KEY CHANGED .*Stop/);
  assert.match(out[2], /^AUTH FAILED for deploy@h:22: .*id_ed25519/);
  assert.match(out[3], /^KEY NEEDS A PASSPHRASE: set SSH_KEY_PASSPHRASE/);
  assert.match(out[4], /^UNREACHABLE/);
  assert.match(out[5], /^CONNECT ERROR .*OSError: odd/);
});

test('ssh-remote-exec: Include files (relative, globs, nested) resolve aliases, first value still wins', { skip: !python }, t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'viper-sshcfg-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'config.d'));
  fs.writeFileSync(path.join(dir, 'config.d', '10-prod'), 'Host prod-db\n  HostName 10.0.0.9\n  User dba\n  Include nested\n');
  fs.writeFileSync(path.join(dir, 'nested'), 'Port 2200\n');
  fs.writeFileSync(path.join(dir, 'orb'), 'Host orb\n  HostName 127.0.0.1\n  Port 32222\n  Include orb\n'); // includes itself: depth limit
  const main = 'Include config.d/*\nInclude orb\nHost prod-db\n  User ignored-later\nHost *\n  User fallback\n';
  const out = pyJson(`from ssh_target import resolve
print(json.dumps({'db': resolve('prod-db', config_text=${JSON.stringify(main)}, home_keys=[], base_dir=${JSON.stringify(dir)}),
  'orb': resolve('orb', config_text=${JSON.stringify(main)}, home_keys=[], base_dir=${JSON.stringify(dir)})}))`);
  assert.deepEqual([out.db.hostname, out.db.user, out.db.port], ['10.0.0.9', 'dba', 2200], 'included values come first; nested include read');
  assert.deepEqual([out.orb.hostname, out.orb.port, out.orb.user], ['127.0.0.1', 32222, 'fallback'], 'a self-including file stops at the depth limit');
});
