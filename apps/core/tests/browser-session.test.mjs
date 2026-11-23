import test from 'node:test';
import assert from 'node:assert/strict';
import { storeSecret, getSecretValue, listSecrets, deleteSecret } from '../src/browser/secrets/vault.ts';
import { registerRedactedSecret, redactSecrets, redactObject, maskPassword } from '../src/browser/secrets/redact.ts';
import { evaluateActionRisk } from '../src/browser/session/policy.ts';
import { executeStep } from '../src/browser/session/actions.ts';
import { OS_REGISTRY, dispatchOsTool } from '../src/tools/os/registry/index.ts';

test('Secrets Vault: stores, retrieves, lists, and deletes credentials securely', async () => {
  const meta = storeSecret(
    'my-login',
    'SuperSecretPass123!',
    ['https://example.com'],
  );

  assert.ok(meta.id.startsWith('sec-'));
  assert.equal(meta.name, 'my-login');

  // Retrieve with matching origin
  const retrieved = getSecretValue(meta.id, 'https://example.com/login');
  assert.equal(retrieved, 'SuperSecretPass123!');

  // Retrieve with allowed origins check
  const retrievedByName = getSecretValue('my-login', 'https://example.com');
  assert.equal(retrievedByName, 'SuperSecretPass123!');

  // Retrieve with mismatched origin should be rejected
  assert.throws(
    () => getSecretValue(meta.id, 'https://attacker.com/steal'),
    /is not allowed on origin/i,
  );

  // Listing secrets must NEVER expose the plaintext password
  const secrets = listSecrets();
  const listed = secrets.find((s) => s.id === meta.id);
  assert.ok(listed);
  assert.equal(listed.name, 'my-login');
  assert.equal(listed.allowedOrigins[0], 'https://example.com');
  assert.equal(listed.secret, undefined);

  // Deleting secret
  const deleted = deleteSecret(meta.id);
  assert.equal(deleted, true);
  const afterDelete = getSecretValue(meta.id, 'https://example.com');
  assert.equal(afterDelete, null);
});

test('Secret Redaction: masks passwords and redacts sensitive strings from output and objects', () => {
  registerRedactedSecret('SuperSecretToken99');

  const rawText = 'User connected with password SuperSecretToken99 and finished.';
  const redacted = redactSecrets(rawText);
  assert.equal(redacted, 'User connected with password «secret:redacted» and finished.');

  const masked = maskPassword('MyPassword!');
  assert.ok(masked.startsWith('M') && masked.includes('*'));

  const obj = {
    url: 'https://example.com',
    payload: {
      auth: 'Bearer SuperSecretToken99',
      status: 'ok',
    },
  };
  const safeObj = redactObject(obj);
  assert.equal(safeObj.payload.auth, 'Bearer «secret:redacted»');
  assert.equal(safeObj.payload.status, 'ok');
});

test('Action Risk Policy: distinguishes safe interactions from consequential operations', () => {
  // Safe click on navigation tab
  const safeClick = evaluateActionRisk('click', 'Dashboard', 'link');
  assert.equal(safeClick.risk, 'auto');

  // Consequential click on destructive or payment button
  const dangerousClick = evaluateActionRisk('click', 'Hapus Semua Data', 'button');
  assert.equal(dangerousClick.risk, 'requires_approval');
  assert.ok(dangerousClick.reason.includes('Hapus Semua Data'));

  // Consequential submit button
  const submitClick = evaluateActionRisk('click', 'Submit Payment & Transfer', 'button');
  assert.equal(submitClick.risk, 'requires_approval');

  // Safe typing in search input
  const safeType = evaluateActionRisk('type', 'Search', 'searchbox');
  assert.equal(safeType.risk, 'auto');

  // Login always requires approval
  const loginAction = evaluateActionRisk('login', 'login-form', 'form');
  assert.equal(loginAction.risk, 'requires_approval');
});

test('Phase 11 Browser Tools Registry: all 8 browser agent tools are registered', () => {
  const toolNames = [
    'browser_session_open',
    'browser_snapshot',
    'browser_action',
    'browser_session_screenshot',
    'browser_login',
    'browser_session_close',
    'browser_login_handover',
    'browser_session_list',
  ];

  for (const name of toolNames) {
    const tool = OS_REGISTRY.find((t) => t.name === name);
    assert.ok(tool, `Tool ${name} should be registered in OS_REGISTRY`);
    assert.equal(typeof tool.description, 'string');
    assert.ok(tool.schema, `Tool ${name} should have a zod schema`);
    assert.equal(typeof tool.invoke, 'function');
  }
});

test('Phase 11 Tool Dispatch: list sessions returns initial empty array', async () => {
  const result = await dispatchOsTool('browser_session_list', {});
  assert.ok(typeof result === 'object');
  assert.ok(Array.isArray(result.sessions));
});

test('Phase 11 Tool Dispatch: browser_login_handover returns waiting status and URL', async () => {
  const result = await dispatchOsTool('browser_login_handover', {
    url: 'https://example.com/login',
    reason: 'captcha_detected',
    message: 'Harap selesaikan captcha',
  });
  assert.ok(typeof result === 'object');
  assert.equal(result.handoverRequired, true);
  assert.equal(result.url, 'https://example.com/login');
  assert.equal(result.reason, 'captcha_detected');
  assert.equal(result.status, 'waiting_for_user');
});

test('Action Execution Safety: consequential action without confirmation throws approval error', async () => {
  const mockSnapshot = {
    url: 'https://example.com/app',
    title: 'App',
    elements: [
      { ref: 'e1', role: 'button', name: 'Delete All Records', selector: '#del' },
      { ref: 'e2', role: 'link', name: 'Next Page', selector: '#next' },
    ],
    textExcerpt: '',
    errors: [],
    failedRequests: [],
    capturedAt: Date.now(),
  };

  const mockPage = {
    locator: () => ({
      first: () => ({
        click: async () => {},
      }),
    }),
  };

  // Safe click does not throw
  await executeStep(mockPage, { type: 'click', ref: 'e2' }, mockSnapshot);

  // Consequential click without confirmation throws
  await assert.rejects(
    () => executeStep(mockPage, { type: 'click', ref: 'e1' }, mockSnapshot),
    /CONSEQUENTIAL_ACTION_REQUIRES_APPROVAL/i,
  );

  // Consequential click WITH confirmed: true executes
  await executeStep(mockPage, { type: 'click', ref: 'e1', confirmed: true }, mockSnapshot);
});

test('Action Execution SSRF: goto blocks private loopback targets', async () => {
  const mockPage = {
    goto: async () => {},
  };

  await assert.rejects(
    () => executeStep(mockPage, { type: 'goto', url: 'http://127.0.0.1:8080/admin' }),
    /blocked/i,
  );

  await assert.rejects(
    () => executeStep(mockPage, { type: 'goto', url: 'http://169.254.169.254/latest/meta-data' }),
    /blocked/i,
  );
});
