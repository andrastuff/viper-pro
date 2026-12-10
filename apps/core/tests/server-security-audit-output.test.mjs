import assert from 'node:assert/strict';
import test from 'node:test';
import { bash, fixture } from './fixtures/server-security-audit.mjs';

test('--show-secrets prints the real values only when asked; --no-discover reads only the given files', { skip: !bash }, t => {
  const shown = fixture(t, ['--show-secrets', '$BIN/.env'], { sections: ['f_creds', 'f_docker'] });
  assert.equal(shown.status, 0, shown.stdout);
  assert.match(shown.stdout, /mask_secrets=0/);
  assert.match(shown.stdout, /API_TOKEN=synthetic_plain_value/);
  assert.match(shown.stdout, /DB_PASSWORD=discovered_plain_value/);
  assert.match(shown.stdout, /synthetic_key_body/, 'credential file contents');
  assert.match(shown.stdout, /DB_PASSWORD=docker_plain_value/, 'container environment values');
  const given = fixture(t, ['--no-discover', '--show-secrets', '$BIN/.env'], { sections: ['f_creds'] });
  assert.match(given.stdout, /API_TOKEN=synthetic_plain_value/);
  assert.doesNotMatch(given.stdout, /discovered_plain_value/);
});

test('a given .env that cannot be read is reported and the run is incomplete', { skip: !bash }, t => {
  const result = fixture(t, ['--no-discover', '/missing/.env'], { sections: ['f_creds'] });
  assert.equal(result.status, 3, result.stdout);
  assert.match(result.stdout, /FAILED OR TIMED OUT reading .env: \/missing\/.env/);
  assert.match(result.stdout, /PARTIAL:/);
});

test('commands cannot consume the remaining SSH stdin script', { skip: !bash }, t => {
  const result = fixture(t, ['--no-discover'], { overrides: { TEST_CONSUME: '1' }, stdin: true, sections: ['f_listen', 'f_pkgs'] });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PACKAGES/);
  assert.match(result.stdout, /upgradable_pkgs: 2/);
  assert.match(result.stdout, /DONE:/);
});
