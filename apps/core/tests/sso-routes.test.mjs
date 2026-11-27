import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { registerSsoRoutes, microsoftClientFromEnv } from '../src/auth/sso-routes.ts';

function makeDeps({ owner = { id: 'acc-1', email: 'owner@duluin.com', displayName: 'Owner', role: 'owner', actorId: 'actor-1', onboarded: true }, googleClient = null } = {}) {
  const issued = [];
  return {
    issued,
    store: {
      owner: async () => owner,
      byEmail: async (email) => (owner && owner.email === email ? owner : null),
      issue: async (accountId, kind, label) => {
        issued.push({ accountId, kind, label });
        return { token: 'vps_sso_token_1', expiresAt: '2026-12-27T00:00:00.000Z' };
      },
    },
    google: googleClient ? { client: async () => googleClient } : undefined,
  };
}

test('microsoftClientFromEnv reads env vars and defaults tenant to common', () => {
  assert.equal(microsoftClientFromEnv({}), null);
  assert.deepEqual(
    microsoftClientFromEnv({ MICROSOFT_OAUTH_CLIENT_ID: 'ms-id', MICROSOFT_OAUTH_CLIENT_SECRET: 'ms-sec' }),
    { clientId: 'ms-id', clientSecret: 'ms-sec', tenant: 'common' },
  );
  assert.equal(
    microsoftClientFromEnv({ MICROSOFT_OAUTH_CLIENT_ID: 'ms-id', MICROSOFT_OAUTH_CLIENT_SECRET: 'ms-sec', MICROSOFT_OAUTH_TENANT_ID: 'organizations' }).tenant,
    'organizations',
  );
});

test('Google SSO authorize + callback issues session for matching account and rejects unknown email', async () => {
  const app = Fastify();
  const deps = makeDeps({ googleClient: { clientId: '1234567890-abc.apps.googleusercontent.com', clientSecret: 'GOCSPX-secret-123', type: 'web' } });
  let userEmail = 'owner@duluin.com';
  const fetcher = async (url) => {
    if (String(url).includes('oauth2.googleapis.com/token')) return Response.json({ access_token: 'at-google' });
    return Response.json({ email: userEmail, email_verified: true });
  };
  registerSsoRoutes(app, deps, fetcher);

  const authRes = await app.inject({ method: 'POST', url: '/api/pro/auth/sso/google/authorize', payload: { origin: 'http://localhost:3100', next: '/chat' } });
  assert.equal(authRes.statusCode, 200);
  const authUrl = new URL(authRes.json().authUrl);
  assert.equal(authUrl.searchParams.get('redirect_uri'), 'http://localhost:3100/api/auth/sso/google/callback');
  const state = authUrl.searchParams.get('state');

  const cbRes = await app.inject({ method: 'POST', url: '/api/pro/auth/sso/google/callback', payload: { code: 'code-1234', state } });
  assert.equal(cbRes.statusCode, 200);
  assert.equal(cbRes.json().token, 'vps_sso_token_1');
  assert.equal(cbRes.json().account.email, 'owner@duluin.com');

  // Unknown email is rejected
  const authRes2 = await app.inject({ method: 'POST', url: '/api/pro/auth/sso/google/authorize', payload: { origin: 'http://localhost:3100' } });
  const state2 = new URL(authRes2.json().authUrl).searchParams.get('state');
  userEmail = 'stranger@gmail.com';
  const cbRes2 = await app.inject({ method: 'POST', url: '/api/pro/auth/sso/google/callback', payload: { code: 'code-1234', state: state2 } });
  assert.equal(cbRes2.statusCode, 401);
  assert.equal(cbRes2.json().error.code, 'INVALID_LOGIN');
});

test('Microsoft SSO returns SSO_NOT_CONFIGURED when env is missing', async () => {
  const app = Fastify();
  registerSsoRoutes(app, makeDeps());
  const res = await app.inject({ method: 'POST', url: '/api/pro/auth/sso/microsoft/authorize', payload: { origin: 'http://localhost:3100' } });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, 'SSO_NOT_CONFIGURED');
});
