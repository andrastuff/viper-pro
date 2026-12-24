import test from 'node:test'; import assert from 'node:assert/strict';
import { ERROR_CODES, ERROR_RULES, classifyError, hostError } from '../src/server/error-taxonomy.ts';
import { toolFailure } from '../src/server/tool-errors.ts';

// PLAN 12.5: one row per stable code. Codes are API: this table must only ever grow.
const TABLE = [
  ['Workspace access denied for this identity', 'ACCESS_DENIED', false],
  ['Python kernel is busy', 'KERNEL_BUSY', true],
  ['Python kernel not found', 'KERNEL_UNAVAILABLE', true],
  ['Python kernel limit reached', 'KERNEL_LIMIT_REACHED', true],
  ['Job limit reached', 'JOB_LIMIT_REACHED', true],
  ['Unknown job 123', 'JOB_NOT_FOUND', false],
  ['Environment revision changed', 'ENVIRONMENT_CHANGED', false],
  ['Path is outside the configured workspace', 'WORKSPACE_DENIED', false],
  ['Skill changed since approval', 'SKILL_REVISION_CHANGED', false],
  ['File changed; read it again', 'FILE_CONFLICT', true],
  ['Progress revision conflict; read current progress before updating', 'REVISION_CONFLICT', true],
  ['Invalid path argument', 'INVALID_ARGUMENTS', true],
  ['Docker sandbox requested but unavailable', 'SANDBOX_UNAVAILABLE', false],
  ['Output too large', 'RESOURCE_LIMIT', true],
  ["Duplicate tool call blocked", 'DUPLICATE_CALL', false],
  ['something nobody anticipated', 'EXECUTION_FAILED', false],
  ["ENOENT: no such file or directory, scandir 'src'", 'PATH_NOT_FOUND', true],
  ["EPERM: operation not permitted, open '/Users/x/Desktop/a'", 'OS_PERMISSION_DENIED', false],
];

test('every host error text maps to its stable code, with a message, a fix and retryable', () => {
  for (const [text, code, retryable] of TABLE) {
    const error = classifyError(text);
    assert.equal(error.code, code, text); assert.equal(error.retryable, retryable, code);
    assert.ok(error.message.length > 10 && error.fix.length > 10, `${code} explains itself`);
  }
});

test('every code has a row or a direct producer, and every rule points at a known code', () => {
  const direct = new Set(['COMMAND_FAILED', 'PYTHON_ERROR', 'SKILL_FAILED']); // attached to failed results, not classified from text
  const covered = new Set([...TABLE.map(([, code]) => code), ...direct]);
  for (const code of Object.keys(ERROR_CODES)) assert.ok(covered.has(code), `${code} has a table row`);
  for (const [, code] of ERROR_RULES) assert.ok(code in ERROR_CODES, code);
  for (const code of direct) assert.equal(hostError(code).code, code);
});

test('toolFailure exposes code, message, fix and retryable in structured content and text', () => {
  const result = toolFailure(new Error('Path is outside the configured workspace'));
  assert.equal(result.isError, true);
  assert.deepEqual(Object.keys(result.structuredContent.error).sort(), ['code', 'fix', 'message', 'retryable']);
  assert.match(result.content[0].text, /^WORKSPACE_DENIED: .* Fix: /);
});
