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
  assert.ok(!store.map.get('google.connection.acc-1').includes('rt-secret-1'), 'refresh token is sealed');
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
