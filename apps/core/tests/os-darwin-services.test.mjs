import assert from 'node:assert/strict';
import test from 'node:test';
import { matchLaunchdLabel, parseBrewServices } from '../src/tools/os/diagnostic-parsers.ts';
import { classifyError } from '../src/server/error-taxonomy.ts';

// Real-format `launchctl list` output (PID, last exit status, label; tab separated).
const launchctlList = [
  'PID\tStatus\tLabel',
  '612\t0\thomebrew.mxcl.nginx',
  '-\t0\thomebrew.mxcl.postgresql@16',
  '388\t0\tcom.apple.Finder',
  '-\t0\tcom.docker.helper',
  '-\t0\tcom.example.helper',
  '-\t78\tcom.apple.backupd',
].join('\n');

test('matchLaunchdLabel resolves short names, prefers Homebrew, never guesses on ambiguity', () => {
  assert.equal(matchLaunchdLabel(launchctlList, 'nginx'), 'homebrew.mxcl.nginx');
  assert.equal(matchLaunchdLabel(launchctlList, 'postgresql@16'), 'homebrew.mxcl.postgresql@16');
  assert.equal(matchLaunchdLabel(launchctlList, 'Finder'), 'com.apple.Finder');
  assert.equal(matchLaunchdLabel(launchctlList, 'backupd'), 'com.apple.backupd');
  assert.equal(matchLaunchdLabel(launchctlList, 'helper'), undefined, 'two labels end in .helper');
  assert.equal(matchLaunchdLabel(launchctlList, 'redis'), undefined);
  assert.equal(matchLaunchdLabel('', 'nginx'), undefined);
});

// Real-format `brew services list` output.
const brewList = [
  'Name          Status  User  File',
  'nginx         started ardia ~/Library/LaunchAgents/homebrew.mxcl.nginx.plist',
  'postgresql@16 none',
  'redis         error   256   ardia ~/Library/LaunchAgents/homebrew.mxcl.redis.plist',
  'mysql         stopped',
].join('\n');

test('parseBrewServices maps Homebrew states and ignores unknown formulas', () => {
  assert.equal(parseBrewServices(brewList, 'nginx').status, 'active');
  assert.equal(parseBrewServices(brewList, 'postgresql@16').status, 'inactive');
  assert.equal(parseBrewServices(brewList, 'redis').status, 'failed');
  assert.equal(parseBrewServices(brewList, 'mysql').status, 'inactive');
  assert.equal(parseBrewServices(brewList, 'NGINX').status, 'active');
  assert.equal(parseBrewServices(brewList, 'mongodb'), undefined);
  assert.equal(parseBrewServices(brewList, 'Name'), undefined, 'header row is not a service');
});

test('OS permission errors (incl. macOS TCC) get an actionable code before generic rules', () => {
  for (const message of [
    "EPERM: operation not permitted, scandir '/Users/ardia/Desktop'",
    "EACCES: permission denied, open '/Users/ardia/Documents/report.pdf'",
    'ls: Downloads: Operation not permitted',
    'Invalid request: permission denied by OS',
  ]) {
    const failure = classifyError(message);
    assert.equal(failure.code, 'OS_PERMISSION_DENIED', message);
    assert.match(failure.fix, /Full Disk Access/);
    assert.equal(failure.retryable, false);
  }
  assert.equal(classifyError('Invalid service name').code, 'INVALID_ARGUMENTS', 'generic rules still apply');
  assert.equal(classifyError('workspace access denied').code, 'ACCESS_DENIED');
});
