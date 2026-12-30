import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import path from 'node:path'; import os from 'node:os'; import { randomUUID } from 'node:crypto';
import pg from 'pg'; import Fastify from 'fastify';
import { createDatabasePool, migrateDatabase } from 'viper-engine';
import { migrateProDatabase } from '../src/workspace/schema.ts';
import { AuthStore, handleFromEmail } from '../src/auth/store.ts';
import { SecretBox, hashPassword, verifyPassword } from '../src/auth/crypto.ts';
import { SetupCodes } from '../src/auth/setup-code.ts';
import { LoginLimiter } from '../src/auth/rate-limit.ts';
import { registerAuthRoutes } from '../src/auth/routes.ts';
import { authentication } from '../src/runtime/authentication.ts';

// PLAN-AUTH-ONBOARDING P1/P2. Needs the PostgreSQL from the root .env; a throwaway database is created and dropped,
// so the real installation never gets an owner from this test. Without VIPER_DB_HOST those tests skip instead of
// failing with ECONNREFUSED against an absent local server; the pure-crypto test always runs.
const admin = () => new pg.Client({ host: process.env.VIPER_DB_HOST, port: Number(process.env.VIPER_DB_PORT || 5432),
  user: process.env.VIPER_DB_USER, password: process.env.VIPER_DB_PASSWORD, database: 'postgres' });
const catalog = () => ({ current: { provider: 'anthropic', model: 'claude-opus-5-5', effort: 'medium' }, efforts: [],
  providers: [{ id: 'anthropic', name: 'Anthropic', models: [{ id: 'claude-opus-5-5', name: 'Opus' }] }] });

/** Throwaway database + routes; `run` gets helpers, cleanup always happens. */
async function withAuthServer(options, run) {
  const name = `viper_auth_test_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const client = admin(); await client.connect(); await client.query(`CREATE DATABASE "${name}"`);
  const pool = createDatabasePool({ host: process.env.VIPER_DB_HOST, port: Number(process.env.VIPER_DB_PORT || 5432), database: name,
    user: process.env.VIPER_DB_USER, password: process.env.VIPER_DB_PASSWORD, ssl: false, maxConnections: 4 });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-auth-')); const savedKey = process.env.ANTHROPIC_API_KEY;
  const app = Fastify(); const selected = [];
  try {
    await migrateDatabase(pool); await migrateProDatabase(pool); process.env.ANTHROPIC_API_KEY = 'from-environment';
    const store = new AuthStore(pool); const codes = new SetupCodes(path.join(dir, 'code.json')); await codes.issue();
    const models = { getCatalog: catalog, selectModel: (...a) => { selected.push(a); return { ok: true }; }, configured: () => true };
    registerAuthRoutes(app, { store, box: new SecretBox('c'.repeat(64)), codes, limiter: options.limiter ?? new LoginLimiter(), models,
      setupCode: async () => undefined, python: true, database: 'postgres', codeRequired: options.codeRequired, suggestedName: 'ardia' });
    const auth = authentication({ mode: 'local', identities: [], operators: [] }, undefined, store);
    const call = (method, url, payload, token, remoteAddress, headers = {}) => app.inject({ method, url, ...(payload ? { payload } : {}),
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, ...(remoteAddress ? { remoteAddress } : {}) });
    const code = JSON.parse(await fs.readFile(path.join(dir, 'code.json'), 'utf8')).code;
    await run({ store, auth, call, code, selected, dir });
  } finally {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = savedKey;
    // No WITH (FORCE): pool.end() resolves before its sockets close, and FORCE would kill them mid-close (uncaught error).
    // A plain DROP waits up to 5 s for them and names the problem if a connection really leaked.
    await app.close(); await pool.end(); await client.query(`DROP DATABASE IF EXISTS "${name}"`); await client.end();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('password hashing, secret box, setup code and login limiter', async () => {
  const hash = await hashPassword('correct horse battery');
  assert.match(hash, /^scrypt\$32768\$8\$1\$/);
  assert.equal(await verifyPassword('correct horse battery', hash), true); assert.equal(await verifyPassword('wrong', hash), false);
  const box = new SecretBox('a'.repeat(64)); const sealed = box.seal('sk-secret');
  assert.equal(box.open(sealed), 'sk-secret'); assert.throws(() => new SecretBox('b'.repeat(64)).open(sealed));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-code-')); let now = 1_000_000;
  try {
    const codes = new SetupCodes(path.join(dir, 'c.json'), () => now); const { code } = await codes.issue();
    assert.equal(codes.valid(code.toLowerCase()), true); now += 31 * 60_000; assert.equal(codes.valid(code), false);
    await codes.consume(); await assert.rejects(fs.access(path.join(dir, 'c.json')));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
  let t = 0; const limiter = new LoginLimiter(() => t); const keys = ['user:a'];
  for (let i = 0; i < 5; i++) limiter.fail(keys);
  assert.ok(limiter.retryAfter(keys) > 0); t += 15 * 60_000 + 1; assert.equal(limiter.retryAfter(keys), 0);
  assert.equal(handleFromEmail('Ardi.M+x@duluin.com'), 'ardi.m-x'); assert.equal(handleFromEmail('é@x.io'), 'owner');
});

test('onboarding is resumable: account first, sign in again later, chat API only after the last step', { timeout: 120000, skip: !process.env.VIPER_DB_HOST && 'needs VIPER_DB_* (PostgreSQL)' }, async () => {
  await withAuthServer({ codeRequired: false }, async ({ store, auth, call, selected }) => {
    assert.ok(await auth.authenticate('dev'), 'before any account the interim local token works');
    assert.deepEqual((await call('GET', '/api/pro/setup/status')).json(), { needsSetup: true, phase: 'account', codeRequired: false });
    assert.equal((await call('POST', '/api/pro/setup', { email: 'not-an-email', password: 'long-enough-1' })).json().error.code, 'INVALID_INPUT');

    // Step 1: account only. Then the user closes the browser.
    const created = (await call('POST', '/api/pro/setup', { email: 'Ardi@Duluin.com', password: 'long-enough-1' })).json();
    assert.match(created.token, /^vps_/); assert.deepEqual(created.account, { email: 'ardi@duluin.com', displayName: 'ardia', role: 'owner', onboarded: false });
    assert.deepEqual((await call('GET', '/api/pro/setup/status')).json(), { needsSetup: true, phase: 'continue' });
    assert.equal(await auth.authenticate('dev'), undefined, 'the interim token closes as soon as the owner exists');
    assert.equal(await auth.authenticate(created.token), undefined, 'not onboarded: the chat API refuses the session');

    // Later: sign in again (email is case-insensitive) and continue where it stopped.
    const login = (await call('POST', '/api/pro/auth/login', { email: 'ARDI@duluin.com', password: 'long-enough-1' })).json();
    assert.equal(login.account.onboarded, false);
    const state = (await call('GET', '/api/pro/onboarding', undefined, login.token)).json();
    assert.equal(state.step, 'model'); assert.equal(state.suggestedName, 'ardia'); assert.equal(state.keys.anthropic, 'environment');
    assert.equal(state.termsVersion, '2026-11-23'); assert.equal(state.modelConfigured, true);
    assert.equal((await call('POST', '/api/pro/onboarding/complete', { displayName: 'Ardi', acceptedTerms: '2026-11-23' }, login.token)).json().error.code, 'STEP_ORDER');
    assert.equal((await call('POST', '/api/pro/onboarding/model', { provider: 'anthropic', model: 'invalid model?' }, login.token)).json().error.code, 'INVALID_MODEL');
    assert.equal((await call('POST', '/api/pro/onboarding/model', { provider: 'anthropic', model: 'claude-opus-5-5' }, login.token)).json().step, 'profile');
    assert.deepEqual(selected[0], ['anthropic', 'claude-opus-5-5', undefined]);
    assert.equal((await call('GET', '/api/pro/onboarding', undefined, login.token)).json().step, 'profile', 'progress is stored');
    assert.equal((await call('GET', '/api/pro/onboarding')).statusCode, 401, 'onboarding needs the session');

    // Step 3: the name, then the chat API opens.
    assert.equal((await call('POST', '/api/pro/onboarding/complete', { displayName: 'Ardi' }, login.token)).json().error.code, 'INVALID_INPUT', 'the risk acknowledgement is required');
    assert.equal((await call('POST', '/api/pro/onboarding/complete', { displayName: 'Ardi', acceptedTerms: 'old' }, login.token)).json().error.code, 'INVALID_INPUT', 'only the current version');
    assert.equal((await call('POST', '/api/pro/onboarding/complete', { displayName: 'Ardi', acceptedTerms: '2026-11-23' }, login.token)).json().step, 'done');
    assert.equal(JSON.parse(await store.setting(`terms.${(await store.owner()).id}`)).version, '2026-11-23', 'acceptance recorded with its version');
    const owner = await store.owner();
    assert.equal(owner.displayName, 'Ardi'); assert.equal(owner.onboarded, true);
    assert.equal((await auth.authenticate(login.token)).actorId, owner.actorId, 'onboarded: the chat API accepts the session');
    assert.deepEqual((await call('GET', '/api/pro/setup/status')).json(), { needsSetup: false });
    assert.equal((await call('POST', '/api/pro/setup', { email: 'x@y.io', password: 'long-enough-1' })).statusCode, 409);

    assert.equal((await call('POST', '/api/pro/auth/logout', undefined, login.token)).statusCode, 204);
    assert.equal(await auth.authenticate(login.token), undefined, 'logged-out session is revoked');
  });
});

test('network-exposed setup needs the terminal code; local setup does not; login is rate limited', { timeout: 120000, skip: !process.env.VIPER_DB_HOST && 'needs VIPER_DB_* (PostgreSQL)' }, async () => {
  await withAuthServer({ codeRequired: true }, async ({ call, code }) => {
    assert.equal((await call('GET', '/api/pro/setup/status')).json().codeRequired, true);
    const body = { email: 'owner@example.com', password: 'long-enough-1' };
    assert.equal((await call('POST', '/api/pro/setup', body)).json().error.code, 'INVALID_CODE');
    assert.match((await call('POST', '/api/pro/setup', { ...body, code })).json().token, /^vps_/);
    for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/pro/auth/login', { email: body.email, password: 'wrong-pass' })).statusCode, 401);
    assert.equal((await call('POST', '/api/pro/auth/login', body)).statusCode, 429, 'locked after 5 failures');
  });
  await withAuthServer({ codeRequired: false }, async ({ call }) => {
    const body = { email: 'owner@example.com', password: 'long-enough-1' };
    assert.equal((await call('POST', '/api/pro/setup', body, undefined, '192.168.1.9')).json().error.code, 'INVALID_CODE', 'another machine still needs it');
    const created = (await call('POST', '/api/pro/setup', body)).json();
    assert.match(created.token, /^vps_/, 'this computer needs no code');
    assert.deepEqual((await call('POST', '/api/pro/onboarding/model', { skip: true }, created.token)).json(), { step: 'profile', skipped: true },
      'the model step can be skipped (key set in .env later)');
    assert.equal((await call('GET', '/api/pro/onboarding', undefined, created.token)).json().step, 'profile');
  });
});

test('settings: profile, password (other sessions out), API tokens only from a browser session, terms, model', { timeout: 120000, skip: !process.env.VIPER_DB_HOST && 'needs VIPER_DB_* (PostgreSQL)' }, async () => {
  await withAuthServer({ codeRequired: false }, async ({ store, auth, call }) => {
    const created = (await call('POST', '/api/pro/setup', { email: 'owner@example.com', password: 'long-enough-1' })).json();
    const s1 = created.token;
    assert.equal((await call('GET', '/api/pro/account', undefined, s1)).statusCode, 401, 'not onboarded: no settings yet');
    await call('POST', '/api/pro/onboarding/model', { skip: true }, s1);
    await call('POST', '/api/pro/onboarding/complete', { displayName: 'Owner', acceptedTerms: '2026-11-23' }, s1);

    const view = (await call('GET', '/api/pro/account', undefined, s1)).json();
    assert.equal(view.account.email, 'owner@example.com'); assert.equal(view.terms.accepted, true); assert.equal(view.model.configured, true);
    assert.equal((await call('PATCH', '/api/pro/account', { displayName: 'Ardi M' }, s1)).json().account.displayName, 'Ardi M');

    const s2 = (await call('POST', '/api/pro/auth/login', { email: 'owner@example.com', password: 'long-enough-1' })).json().token;
    assert.equal((await call('POST', '/api/pro/account/password', { currentPassword: 'nope', newPassword: 'another-long-1' }, s1)).json().error.code, 'WRONG_PASSWORD');
    assert.equal((await call('POST', '/api/pro/account/password', { currentPassword: 'long-enough-1', newPassword: 'another-long-1' }, s1)).json().changed, true);
    assert.ok(await auth.authenticate(s1), 'the session that changed the password stays signed in');
    assert.equal(await auth.authenticate(s2), undefined, 'other browser sessions are signed out');
    assert.equal((await call('POST', '/api/pro/auth/login', { email: 'owner@example.com', password: 'another-long-1' })).statusCode, 200);

    const issued = (await call('POST', '/api/pro/account/tokens', { label: 'gemini' }, s1)).json();
    assert.match(issued.token, /^vpt_/);
    assert.equal((await call('POST', '/api/pro/account/tokens', { label: 'x' }, issued.token)).json().error.code, 'SESSION_REQUIRED', 'an agent cannot mint tokens');
    assert.equal((await call('POST', '/api/pro/account/password', { currentPassword: 'another-long-1', newPassword: 'x-long-enough' }, issued.token)).statusCode, 403);
    assert.equal((await call('GET', '/api/pro/account', undefined, issued.token)).statusCode, 200, 'an agent may read settings');
    const list = (await call('GET', '/api/pro/account/tokens', undefined, s1)).json().tokens;
    assert.equal(list.length, 1); assert.equal(list[0].label, 'gemini');
    assert.equal((await call('DELETE', `/api/pro/account/tokens/${list[0].id}`, undefined, s1)).statusCode, 204);
    assert.equal(await auth.authenticate(issued.token), undefined, 'revoked token refused');

    assert.equal((await call('POST', '/api/pro/account/terms', { version: 'old' }, s1)).statusCode, 400);
    assert.equal((await call('POST', '/api/pro/account/terms', { version: '2026-11-23' }, s1)).json().terms.accepted, true);
    assert.equal((await call('POST', '/api/pro/account/model', { provider: 'anthropic', model: 'invalid model?' }, s1)).json().error.code, 'INVALID_MODEL');
    assert.equal((await call('POST', '/api/pro/account/model', { provider: 'anthropic', model: 'claude-opus-5-5' }, s1)).statusCode, 200);
    assert.equal((await store.owner()).displayName, 'Ardi M');
  });
});

test('sessions: labelled per browser, list marks the current one, sign out one or all others; login limit per visitor', { timeout: 120000, skip: !process.env.VIPER_DB_HOST && 'needs VIPER_DB_* (PostgreSQL)' }, async () => {
  await withAuthServer({ codeRequired: false }, async ({ auth, call }) => {
    const edge = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36 Edg/140' };
    const s1 = (await call('POST', '/api/pro/setup', { email: 'owner@example.com', password: 'long-enough-1' }, undefined, undefined, edge)).json().token;
    await call('POST', '/api/pro/onboarding/model', { skip: true }, s1);
    await call('POST', '/api/pro/onboarding/complete', { displayName: 'Owner', acceptedTerms: '2026-11-23' }, s1);
    const login = (headers) => call('POST', '/api/pro/auth/login', { email: 'owner@example.com', password: 'long-enough-1' }, undefined, undefined, headers);
    const s2 = (await login({ 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1' })).json().token;
    const s3 = (await login({})).json().token;

    const sessions = (await call('GET', '/api/pro/account/sessions', undefined, s1)).json().sessions;
    assert.deepEqual(sessions.map((x) => [x.label, x.current]), [['Edge · Windows', true], ['Safari · iOS', false], ['Browser', false]]);
    assert.equal((await call('DELETE', `/api/pro/account/sessions/${sessions[0].id}`, undefined, s1)).statusCode, 404, 'own session: use sign-out');
    assert.equal((await call('DELETE', `/api/pro/account/sessions/${sessions[1].id}`, undefined, s1)).statusCode, 204);
    assert.equal(await auth.authenticate(s2), undefined);
    assert.equal((await call('POST', '/api/pro/account/sessions/revoke-others', undefined, s1)).json().revoked, 1);
    assert.equal(await auth.authenticate(s3), undefined); assert.ok(await auth.authenticate(s1));

    // Every browser arrives from the Next server (loopback): failures of one visitor must not lock out another.
    const wrong = (ip, email = 'intruder@example.com') => call('POST', '/api/pro/auth/login', { email, password: 'wrong-password' }, undefined, undefined, { 'x-viper-client-ip': ip });
    for (let i = 0; i < 5; i += 1) await wrong('203.0.113.7', `intruder${i}@example.com`);
    assert.equal((await wrong('203.0.113.7', 'other@example.com')).statusCode, 429, 'the attacking address is limited');
    assert.equal((await login({ 'x-viper-client-ip': '198.51.100.20' })).statusCode, 200, 'another visitor still signs in');
    assert.equal((await call('POST', '/api/pro/auth/login', { email: 'x@example.com', password: 'nope' }, undefined, '10.1.2.3', { 'x-viper-client-ip': '198.51.100.20' })).statusCode, 401,
      'the header is ignored from a non-loopback socket (keyed by that socket instead)');
  });
});

test('setup behind a reverse proxy: a visitor relayed by the UI as remote must enter the terminal code', { timeout: 120000, skip: !process.env.VIPER_DB_HOST && 'needs VIPER_DB_* (PostgreSQL)' }, async () => {
  await withAuthServer({ codeRequired: false }, async ({ call, code }) => {
    const remote = { 'x-viper-remote': '1' };
    assert.equal((await call('GET', '/api/pro/setup/status')).json().codeRequired, false, 'browser on this machine');
    assert.equal((await call('GET', '/api/pro/setup/status', undefined, undefined, undefined, remote)).json().codeRequired, true);
    const owner = { email: 'owner@example.com', password: 'long-enough-1' };
    assert.equal((await call('POST', '/api/pro/setup', owner, undefined, undefined, remote)).json().error.code, 'INVALID_CODE');
    assert.equal((await call('POST', '/api/pro/setup', { ...owner, code }, undefined, undefined, remote)).statusCode, 200);
  });
});
