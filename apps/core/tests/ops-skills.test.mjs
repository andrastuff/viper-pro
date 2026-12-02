import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadSkill } from '../src/skills/catalog.ts';

const python = ['python', 'python3'].find(cmd => spawnSync(cmd, ['--version'], { encoding: 'utf8' }).status === 0);
const hasReportlab = Boolean(python) && spawnSync(python, ['-c', 'import reportlab'], { encoding: 'utf8' }).status === 0;
const sshDir = path.resolve('skills/ssh-remote-exec');
const pdfDir = path.resolve('skills/security-report-pdf');

test('ssh-remote-exec: one script, host keys verified, the load gate only for heavy scripts', async () => {
  const skill = await loadSkill(sshDir, 'ssh-remote-exec');
  assert.equal(skill.metadata.name, 'ssh-remote-exec');
  assert.ok(!fs.existsSync(path.join(sshDir, 'ssh_exec.py')), 'no duplicate copy next to scripts/');
  assert.match(skill.instructions, /RejectPolicy/);
  assert.match(skill.instructions, /`--cmd` \*\*tidak\*\* dicegat/, 'diagnosing a busy host is not blocked');
  const source = fs.readFileSync(path.join(sshDir, 'scripts/ssh_exec.py'), 'utf8');
  assert.match(source, /a\.max_load = 0\.8 if a\.script else 0\.0/);
  assert.match(source, /save_host_keys/, '--accept-new keeps the key (trust on first use only)');
  assert.match(source, /allow_agent=False, look_for_keys=False/);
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

test('security-report-pdf: builds the fixed-format PDF from the example data', { skip: !hasReportlab }, async t => {
  const skill = await loadSkill(pdfDir, 'security-report-pdf');
  assert.match(skill.instructions, /Cakupan dan Keterbatasan/);
  const example = JSON.parse(fs.readFileSync(path.join(pdfDir, 'references/example.json'), 'utf8'));
  const run = buildReport(t, example);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(fs.readFileSync(run.output).subarray(0, 5).toString(), '%PDF-');
});

test('security-report-pdf: refuses secrets without echoing them, and a report without its limits chapter', { skip: !hasReportlab }, t => {
  const example = JSON.parse(fs.readFileSync(path.join(pdfDir, 'references/example.json'), 'utf8'));
  const leaked = buildReport(t, { ...example, sections: [...example.sections, { title: 'X', blocks: [{ type: 'p', text: 'password=SuperSecret123' }] }] });
  assert.equal(leaked.status, 2);
  assert.match(leaked.stdout, /REFUSED: .*secret \(password\)/);
  assert.doesNotMatch(leaked.stdout, /Super/, 'the refusal names the kind, never the value');
  const noLimits = buildReport(t, { ...example, sections: example.sections.filter(section => !/keterbatasan|limitations/i.test(section.title)) });
  assert.equal(noLimits.status, 2);
  assert.match(noLimits.stdout, /Keterbatasan/);
});
