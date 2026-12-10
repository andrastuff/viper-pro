import assert from 'node:assert/strict';
import test from 'node:test';
import { bash, fixture } from './fixtures/server-security-audit.mjs';

for (const [overrides, section, marker] of [
  [{ TEST_APT_TIMEOUT: '1' }, 'f_pkgs', /upgradable_pkgs: UNKNOWN \(timeout\)\nsecurity_pkgs: UNKNOWN \(timeout\)/],
  [{ TEST_JOURNAL_TIMEOUT: '1' }, 'f_logins', /PARTIAL: accepted logins 7d not verified \(timeout\)[\s\S]*PARTIAL: failed logins 24h not verified \(timeout\)/],
]) {
  test(`a probe that times out inside a check is UNKNOWN/PARTIAL, never zero: ${JSON.stringify(overrides)}`, { skip: !bash }, t => {
    const result = fixture(t, ['--no-discover'], { overrides, sections: [section] });
    assert.equal(result.status, 3, result.stdout);
    assert.match(result.stdout, marker);
    assert.doesNotMatch(result.stdout, /upgradable_pkgs: 0|security_pkgs: none/);
    assert.match(result.stdout, /FAILED, TIMED OUT OR TRUNCATED: \w+ has UNKNOWN\/PARTIAL values/);
    assert.match(result.stdout, /PARTIAL: one or more checks/);
  });
}

for (const [overrides, section] of [
  [{ TEST_FAIL: '1' }, 'f_listen'],
  [{ TEST_TIMEOUT: '1' }, 'f_listen'],
  [{ TEST_OVERFLOW: '1' }, 'f_listen'],
  [{ TEST_SCAN_TIMEOUT: '1' }, 'f_creds'],
]) {
  test(`failed, timed out, truncated or partial scans remain incomplete: ${JSON.stringify(overrides)}`, { skip: !bash }, t => {
    const result = fixture(t, [], { overrides, sections: [section] });
    assert.equal(result.status, 3, result.stdout);
    assert.match(result.stdout, /FAILED, TIMED OUT OR TRUNCATED/);
    assert.match(result.stdout, /PARTIAL:/);
    assert.doesNotMatch(result.stdout, /DONE:/);
  });
}
