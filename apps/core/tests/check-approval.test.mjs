import test from 'node:test'; import assert from 'node:assert/strict';
import { autoApprovedCheck } from '../src/runtime/tool-policy.ts';

const on = { VIPER_AUTO_APPROVE_CHECKS: 'on' };
const native = { requireDocker: false };

test('VIPER_AUTO_APPROVE_CHECKS: off by default; on = built-in checks run without approval, scripts and Docker-only hosts never', () => {
  assert.equal(autoApprovedCheck(native, 'os_project_check', { checks: ['typecheck'] }, {}), false, 'off by default');
  assert.equal(autoApprovedCheck(native, 'os_project_check', { checks: ['typecheck', 'vitest', 'lint'] }, on), true);
  assert.equal(autoApprovedCheck(native, 'os_project_check', {}, on), true, 'default checks are built-in ones');
  assert.equal(autoApprovedCheck(native, 'os_project_check', { checks: ['test', 'script'], scripts: ['deploy'] }, on), false, 'npm scripts always ask');
  assert.equal(autoApprovedCheck({ requireDocker: true }, 'os_project_check', { checks: ['test'] }, on), false, 'Docker-only hosts keep rejecting');
  assert.equal(autoApprovedCheck(native, 'os_shell_exec', { checks: ['test'] }, on), false, 'only os_project_check');
  assert.equal(autoApprovedCheck(native, 'os_project_check', { checks: [] }, on), false);
});
