import test from 'node:test'; import assert from 'node:assert/strict';
import { detectContainer } from '../src/config/container.ts';
import { workspaceIsolation } from '../src/sandbox/isolation.ts';
import { parseAppConfig } from '../src/config/env.ts';

const none = () => false, docker = file => file === '/.dockerenv';

test('container tier: tier 1 = single user in a container, tier 2 = multiuser in a container, host = no tier', () => {
  assert.deepEqual(detectContainer({}, 'local', none), { inContainer: false, isolates: false, tier: null });
  assert.deepEqual(detectContainer({}, 'local', docker), { inContainer: true, isolates: true, tier: 1 });
  assert.deepEqual(detectContainer({}, 'multiuser', docker), { inContainer: true, isolates: false, tier: 2 });
  assert.deepEqual(detectContainer({}, 'local', file => file === '/run/.containerenv').tier, 1, 'podman');
  assert.equal(detectContainer({ VIPER_CONTAINER: 'false' }, 'local', docker).inContainer, false, 'override off');
  assert.equal(detectContainer({ VIPER_CONTAINER: 'true' }, 'local', none).tier, 1, 'override on');
  assert.throws(() => detectContainer({ VIPER_CONTAINER: 'yes' }, 'local', none), /VIPER_CONTAINER/);
});

test('tier 1 runs code directly in the Viper container even for users and docker-required; tier 2 keeps per-user Docker', () => {
  for (const operator of [true, false]) {
    const tier1 = workspaceIsolation({ mode: 'docker-required', operator, dockerRunning: false, containerized: true });
    assert.equal(tier1.engine, 'viper-container'); assert.equal(tier1.requireDocker, false);
  }
  const tier2 = workspaceIsolation({ mode: 'native', operator: false, dockerRunning: true, containerized: false });
  assert.equal(tier2.engine, 'docker'); assert.equal(tier2.requireDocker, true);
});

test('in tier 1, docker-required config does not force the Docker Python backend', () => {
  const base = { VIPER_CURSOR_SECRET: 'a'.repeat(64), VIPER_SANDBOX_MODE: 'docker-required', VIPER_PYTHON_BACKEND: 'auto' };
  const tier1 = parseAppConfig({ ...base, VIPER_CONTAINER: 'true' });
  assert.equal(tier1.requireDocker, false); assert.equal(tier1.workspacePython.backend, 'native'); assert.equal(tier1.container.tier, 1);
  const host = parseAppConfig({ ...base, VIPER_CONTAINER: 'false' });
  assert.equal(host.requireDocker, true); assert.equal(host.workspacePython.backend, 'docker');
});
