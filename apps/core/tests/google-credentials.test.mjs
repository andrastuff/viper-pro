import test from 'node:test';
import assert from 'node:assert/strict';
import { SecretBox } from '../src/auth/crypto.ts';
import { GoogleCredentials } from '../src/integrations/google/credentials.ts';
import { codeFromRedirect, parseClient, scopesFor, servicesIn } from '../src/integrations/google/oauth.ts';
import { redirectFor } from '../src/integrations/google/routes.ts';

const CLIENT_ID = '1234567890-abcdefghij.apps.googleusercontent.com';
const memoryStore = () => { const map = new Map(); return { map, setting: async (key) => map.get(key) || null, saveSetting: async (key, value) => { map.set(key, value); } }; };

/** Fake Google: token endpoint (code + refresh), userinfo, revoke. */
function fakeGoogle() {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    const body = init.body ? Object.fromEntries(new URLSearchParams(String(init.body))) : {};
    calls.push({ url: String(url), body });
    if (String(url).includes('/token') && body.grant_type === 'authorization_code') {
      if (body.code !== 'good-code') return Response.json({ error: 'invalid_grant' }, { status: 400 });
      return Response.json({ access_token: 'at-1', refresh_token: 'rt-secret-1', expires_in: 3600,
        scope: 'openid email https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.events' });
    }
    if (String(url).includes('/token')) return Response.json({ access_token: 'at-2', expires_in: 3600 });
    if (String(url).includes('userinfo')) return Response.json({ email: 'owner@gmail.com' });
    return new Response(null, { status: 200 });
  };
  return { fetcher, calls };
}

test('client: Google Cloud JSON (desktop or web) or pasted ID + secret; bad input refused', () => {
  const json = JSON.stringify({ installed: { client_id: CLIENT_ID, client_secret: 'GOCSPX-secret-value' } });
  assert.deepEqual(parseClient({ json }), { clientId: CLIENT_ID, clientSecret: 'GOCSPX-secret-value', type: 'desktop' });
  assert.equal(parseClient({ json: JSON.stringify({ web: { client_id: CLIENT_ID, client_secret: 'GOCSPX-secret-value' } }) }).type, 'web');
  assert.throws(() => parseClient({ json: '{"other":{}}' }), /installed/);
  assert.throws(() => parseClient({ clientId: 'not-a-google-id', clientSecret: 'GOCSPX-secret-value' }), /apps\.googleusercontent\.com/);
  assert.deepEqual(scopesFor(['gmail']), ['openid', 'email', 'https://www.googleapis.com/auth/gmail.modify']);
});

test('redirect: own callback for web clients and local Viper; paste step for hosted Viper with a Desktop client', () => {
  const desktop = { clientId: CLIENT_ID, clientSecret: 'x'.repeat(12), type: 'desktop' };
  assert.deepEqual(redirectFor(desktop, 'http://localhost:3100'), { redirectUri: 'http://localhost:3100/api/integrations/google/callback', mode: 'redirect' });
  assert.equal(redirectFor(desktop, 'https://viper.example.com').mode, 'paste');
  assert.equal(redirectFor({ ...desktop, type: 'web' }, 'https://viper.example.com').redirectUri, 'https://viper.example.com/api/integrations/google/callback');
  assert.deepEqual(codeFromRedirect('http://localhost:47615/viper-google-callback?state=s1&code=c1&scope=x'), { code: 'c1', state: 's1' });
  assert.match(codeFromRedirect('http://localhost:47615/x?error=access_denied').error, /not granted/);
  assert.match(codeFromRedirect('nonsense').error, /full address/);
});

test('connect: PKCE URL, state bound to the account, sealed refresh token, cached and refreshed access, revoke on disconnect', async () => {
  let now = 1_000_000;
  const store = memoryStore(); const google = fakeGoogle();
  const credentials = new GoogleCredentials(store, new SecretBox('a'.repeat(64)), google.fetcher, () => now, {});
  await assert.rejects(credentials.begin('acc-1', ['gmail'], 'http://localhost:3100/cb'), /client first/);
  await credentials.saveClient(parseClient({ clientId: CLIENT_ID, clientSecret: 'GOCSPX-secret-value' }));
  assert.ok(!store.map.get('google.client').includes('GOCSPX'), 'client secret is sealed');

  const url = new URL(await credentials.begin('acc-1', ['gmail', 'calendar'], 'http://localhost:3100/cb'));
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.match(url.searchParams.get('scope'), /gmail\.modify .*calendar\.events/);
  const state = url.searchParams.get('state');
  await assert.rejects(credentials.complete('acc-2', 'good-code', state), /started elsewhere/, 'another account cannot use the state');
  const state2 = new URL(await credentials.begin('acc-1', ['gmail', 'calendar'], 'http://localhost:3100/cb')).searchParams.get('state');
  const connection = await credentials.complete('acc-1', 'good-code', state2);
  assert.equal(connection.email, 'owner@gmail.com');
  assert.ok(!store.map.get('google.connections.acc-1').includes('rt-secret-1'), 'refresh token is sealed');
  assert.equal(google.calls.find((c) => c.body.grant_type === 'authorization_code').body.code_verifier.length > 40, true);
  await assert.rejects(credentials.complete('acc-1', 'good-code', state2), /expired/, 'a state works once');

  assert.equal(await credentials.accessToken('acc-1', ['gmail']), 'at-1', 'cached token from the exchange');
  await assert.rejects(credentials.accessToken('acc-1', ['drive']), /drive was not granted/);
  now += 3_600_000;
  assert.equal(await credentials.accessToken('acc-1'), 'at-2', 'refreshed after expiry');

  await credentials.disconnect('acc-1');
  assert.ok(google.calls.some((c) => c.url.includes('/revoke') && c.body.token === 'rt-secret-1'));
  assert.equal(await credentials.connection('acc-1'), null);
  await assert.rejects(credentials.accessToken('acc-1'), /not connected/);
});

test('a sign-in expires after 10 minutes', async () => {
  let now = 0;
  const credentials = new GoogleCredentials(memoryStore(), new SecretBox('b'.repeat(64)), fakeGoogle().fetcher, () => now, {});
  await credentials.saveClient(parseClient({ clientId: CLIENT_ID, clientSecret: 'GOCSPX-secret-value' }));
  const state = new URL(await credentials.begin('acc', ['drive'], 'http://localhost:3100/cb')).searchParams.get('state');
  now += 11 * 60_000;
  await assert.rejects(credentials.complete('acc', 'good-code', state), /expired/);
});

test('shared client from the environment: used for everyone, cannot be replaced or removed, invalid values ignored', async () => {
  const env = { GOOGLE_OAUTH_CLIENT_ID: CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET: 'GOCSPX-shared-secret' };
  const store = memoryStore();
  const credentials = new GoogleCredentials(store, new SecretBox('c'.repeat(64)), fakeGoogle().fetcher, Date.now, env);
  assert.deepEqual(credentials.shared(), { clientId: CLIENT_ID, clientSecret: 'GOCSPX-shared-secret', type: 'web' });
  assert.equal((await credentials.client()).clientId, CLIENT_ID, 'no per-user setup needed');
  const url = new URL(await credentials.begin('acc-1', ['gmail', 'sheets'], 'https://viper.example.com/cb'));
  assert.equal(url.searchParams.get('client_id'), CLIENT_ID);
  assert.match(url.searchParams.get('scope'), /gmail\.modify .*spreadsheets/);
  await assert.rejects(credentials.saveClient(parseClient({ clientId: CLIENT_ID, clientSecret: 'GOCSPX-other-secret' })), /shared Google client/);
  await assert.rejects(credentials.removeClient('acc-1'), /shared Google client/);
  assert.equal(store.map.size, 0, 'nothing is stored for a shared client');

  const desktop = new GoogleCredentials(memoryStore(), new SecretBox('d'.repeat(64)), fakeGoogle().fetcher, Date.now, { ...env, GOOGLE_OAUTH_CLIENT_TYPE: 'Desktop' });
  assert.equal(desktop.shared().type, 'desktop');
  const bad = new GoogleCredentials(memoryStore(), new SecretBox('e'.repeat(64)), fakeGoogle().fetcher, Date.now, { GOOGLE_OAUTH_CLIENT_ID: 'nope', GOOGLE_OAUTH_CLIENT_SECRET: 'x' });
  assert.equal(bad.shared(), null, 'an invalid environment client is not used');
  assert.equal(await bad.client(), null);
});

test('sheets and docs scopes are requested and recognised when granted', () => {
  assert.deepEqual(scopesFor(['sheets', 'docs']), ['openid', 'email', 'https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/documents']);
  assert.deepEqual(servicesIn(['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/drive']), ['drive', 'sheets']);
});

/** Fake Google with two accounts: the code decides who signs in; each has its own refresh/access tokens. */
function twoAccountGoogle() {
  const calls = []; const emailByAccess = { 'at-a': 'ana@gmail.com', 'at-b': 'budi@kantor.id' };
  const SCOPE = 'openid email https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.events';
  const fetcher = async (url, init = {}) => {
    const body = init.body ? Object.fromEntries(new URLSearchParams(String(init.body))) : {};
    calls.push({ url: String(url), body, auth: init.headers?.Authorization });
    if (String(url).includes('/token') && body.grant_type === 'authorization_code') {
      const who = body.code === 'code-a' ? 'a' : body.code === 'code-b' ? 'b' : null;
      return who ? Response.json({ access_token: `at-${who}`, refresh_token: `rt-${who}`, expires_in: 3600, scope: SCOPE }) : Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    if (String(url).includes('/token')) return Response.json({ access_token: `fresh-${body.refresh_token}`, expires_in: 3600 });
    if (String(url).includes('userinfo')) return Response.json({ email: emailByAccess[String(init.headers?.Authorization).replace('Bearer ', '')] });
    return new Response(null, { status: 200 });
  };
  return { fetcher, calls };
}

async function signIn(credentials, accountId, code) {
  const state = new URL(await credentials.begin(accountId, ['gmail', 'calendar'], 'http://localhost:3100/cb')).searchParams.get('state');
  return credentials.complete(accountId, code, state);
}

test('multiple Google accounts: add, pick by email, default, per-account token cache, disconnect one', async () => {
  let now = 1_000_000;
  const store = memoryStore(); const google = twoAccountGoogle();
  const credentials = new GoogleCredentials(store, new SecretBox('f'.repeat(64)), google.fetcher, () => now, {});
  await credentials.saveClient(parseClient({ clientId: CLIENT_ID, clientSecret: 'GOCSPX-secret-value' }));

  await signIn(credentials, 'acc-1', 'code-a');
  await signIn(credentials, 'acc-1', 'code-b');
  const list = await credentials.list('acc-1');
  assert.deepEqual(list.items.map((item) => item.email), ['ana@gmail.com', 'budi@kantor.id']);
  assert.equal(list.default, 'ana@gmail.com', 'the first account stays the default');
  assert.ok(!store.map.get('google.connections.acc-1').includes('rt-a'), 'refresh tokens are sealed');

  assert.equal((await credentials.connection('acc-1')).email, 'ana@gmail.com');
  assert.equal((await credentials.connection('acc-1', 'BUDI@kantor.id')).email, 'budi@kantor.id', 'email match ignores case');
  assert.equal(await credentials.connection('acc-1', 'nobody@gmail.com'), null);
  assert.equal(await credentials.accessToken('acc-1', ['gmail']), 'at-a', 'default account');
  assert.equal(await credentials.accessToken('acc-1', ['gmail'], undefined, 'budi@kantor.id'), 'at-b', 'named account');
  await assert.rejects(credentials.accessToken('acc-1', ['gmail'], undefined, 'nobody@gmail.com'), /nobody@gmail\.com is not connected/);

  now += 3_600_000; // both expire; each refreshes with its own refresh token
  assert.equal(await credentials.accessToken('acc-1'), 'fresh-rt-a');
  assert.equal(await credentials.accessToken('acc-1', [], undefined, 'budi@kantor.id'), 'fresh-rt-b');

  await credentials.setDefault('acc-1', 'budi@kantor.id');
  assert.equal((await credentials.connection('acc-1')).email, 'budi@kantor.id');
  await assert.rejects(credentials.setDefault('acc-1', 'nobody@gmail.com'), /not connected/);

  await signIn(credentials, 'acc-1', 'code-a'); // signing in again replaces, never duplicates
  assert.equal((await credentials.list('acc-1')).items.length, 2);
  assert.equal((await credentials.list('acc-1')).default, 'budi@kantor.id', 'default is kept');

  await credentials.disconnect('acc-1', 'budi@kantor.id');
  assert.ok(google.calls.some((c) => c.url.includes('/revoke') && c.body.token === 'rt-b'));
  assert.ok(!google.calls.some((c) => c.url.includes('/revoke') && c.body.token === 'rt-a'), 'the other account is untouched');
  const after = await credentials.list('acc-1');
  assert.deepEqual(after.items.map((item) => item.email), ['ana@gmail.com']);
  assert.equal(after.default, 'ana@gmail.com', 'default moves to a remaining account');

  await credentials.disconnect('acc-1'); // no email: everything goes
  assert.equal(await credentials.connection('acc-1'), null);
  assert.equal(store.map.get('google.connections.acc-1'), '');
});

test('accounts stay separate between Viper accounts, and a pre-multi-account connection is read and upgraded', async () => {
  const store = memoryStore(); const google = twoAccountGoogle(); const box = new SecretBox('g'.repeat(64));
  const credentials = new GoogleCredentials(store, box, google.fetcher, () => 5_000_000, {});
  await credentials.saveClient(parseClient({ clientId: CLIENT_ID, clientSecret: 'GOCSPX-secret-value' }));
  // Old format: one sealed connection under google.connection.<id>
  store.map.set('google.connection.old', box.seal(JSON.stringify({ refreshToken: 'rt-a', scopes: ['openid', 'email', 'https://www.googleapis.com/auth/gmail.modify'], email: 'ana@gmail.com', connectedAt: '2026-01-01T00:00:00.000Z' })));
  assert.equal((await credentials.connection('old')).email, 'ana@gmail.com');
  assert.equal((await credentials.list('old')).items.length, 1);
  assert.equal(await credentials.accessToken('old', ['gmail']), 'fresh-rt-a');

  await signIn(credentials, 'old', 'code-b'); // adding a second account upgrades the record
  assert.equal((await credentials.list('old')).items.length, 2);
  assert.equal(store.map.get('google.connection.old'), '', 'the legacy record is cleared');
  assert.equal(await credentials.connection('someone-else'), null, 'another Viper account sees nothing');
});
