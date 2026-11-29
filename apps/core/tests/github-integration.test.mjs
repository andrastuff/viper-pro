import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { SecretBox } from "../src/auth/crypto.ts";
import { GitHubCredentials } from "../src/integrations/github/credentials.ts";
import { GitHubOAuth, githubClientFromEnv } from "../src/integrations/github/oauth.ts";
import { registerGitHubRoutes } from "../src/integrations/github/routes.ts";

/** Settings store that enforces the real CHECK: length(key) BETWEEN 1 AND 80 AND key has only a-z 0-9 . _ - */
function checkedStore() {
  const map = new Map();
  return { map, setting: async (key) => map.get(key) || null,
    saveSetting: async (key, value) => {
      if (!/^[a-z0-9._-]{1,80}$/.test(key)) throw new Error("CHECK constraint failed: length(key) BETWEEN 1 AND 80 AND key NOT GLOB '*[^a-z0-9._-]*'");
      map.set(key, value);
    } };
}
const ENV = { GITHUB_OAUTH_CLIENT_ID: "Iv1.abc123", GITHUB_OAUTH_CLIENT_SECRET: "secret-value" };
const user = { login: "octo", id: 1 };

test("credentials are stored under a key the database accepts, sealed, and can be read and removed", async () => {
  const store = checkedStore();
  const github = new GitHubCredentials(store, new SecretBox("a".repeat(64)));
  await github.save({ token: "gho_secret", authType: "oauth", user, connectedAt: "2026-11-29T00:00:00Z" });
  assert.ok([...store.map.values()].every((value) => !value.includes("gho_secret")), "token is sealed");
  assert.equal((await github.get()).token, "gho_secret");
  assert.equal((await github.getStatus()).connected, true);
  await github.delete();
  assert.equal(await github.get(), null);
});

test("oauth: PKCE URL to github.com, state works once, expires, and the code is exchanged with the verifier", async () => {
  let now = 1_000_000; const calls = [];
  const fetcher = async (url, init) => { calls.push({ url: String(url), body: Object.fromEntries(init.body) }); return Response.json({ access_token: "gho_new" }); };
  const oauth = new GitHubOAuth(ENV, fetcher, () => now);
  assert.equal(oauth.available(), true);
  const url = new URL(oauth.begin("http://localhost:3100/api/integrations/github/callback"));
  assert.equal(url.origin + url.pathname, "https://github.com/login/oauth/authorize");
  assert.equal(url.searchParams.get("client_id"), "Iv1.abc123");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.match(url.searchParams.get("scope"), /repo/);
  assert.equal(url.searchParams.get("redirect_uri"), "http://localhost:3100/api/integrations/github/callback");
  const state = url.searchParams.get("state");

  assert.equal(await oauth.complete("the-code", state), "gho_new");
  assert.equal(calls[0].url, "https://github.com/login/oauth/access_token");
  assert.equal(calls[0].body.code, "the-code");
  assert.ok(calls[0].body.code_verifier.length > 40);
  await assert.rejects(oauth.complete("the-code", state), /expired or was started elsewhere/, "a state works once");

  const late = new URL(oauth.begin("http://localhost:3100/cb")).searchParams.get("state");
  now += 11 * 60_000;
  await assert.rejects(oauth.complete("c", late), /expired/);
});

test("oauth: not configured, and GitHub refusing the code, give clear errors", async () => {
  assert.equal(githubClientFromEnv({}), null);
  assert.throws(() => new GitHubOAuth({}).begin("http://localhost/cb"), /not set up/);
  const refuse = new GitHubOAuth(ENV, async () => Response.json({ error: "bad_verification_code", error_description: "The code passed is incorrect or expired." }));
  const state = new URL(refuse.begin("http://localhost/cb")).searchParams.get("state");
  await assert.rejects(refuse.complete("x", state), /incorrect or expired/);
});

test("routes: status says if sign-in is available; authorize needs a browser session; callback stores the connection", async () => {
  const store = checkedStore(); const box = new SecretBox("b".repeat(64));
  const github = new GitHubCredentials(store, box);
  const oauth = new GitHubOAuth(ENV, async () => Response.json({ access_token: "gho_route" }));
  const app = Fastify();
  const identify = async (token) => (token ? { id: "acc", onboarded: true } : null);
  registerGitHubRoutes(app, { store: { identify, setting: store.setting, saveSetting: store.saveSetting }, box, github, oauth });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => String(url).includes("api.github.com/user")
    ? new Response(JSON.stringify({ login: "octo", id: 1 }), { headers: { "x-oauth-scopes": "repo, read:user" } }) : realFetch(url);
  try {
    const auth = (token) => ({ authorization: `Bearer ${token}` });
    const status = await app.inject({ method: "GET", url: "/api/pro/integrations/github", headers: auth("api_token") });
    assert.equal(status.json().oauthAvailable, true);
    assert.equal(status.json().connected, false);

    const denied = await app.inject({ method: "POST", url: "/api/pro/integrations/github/oauth/authorize", headers: auth("api_token"), payload: { origin: "http://localhost:3100" } });
    assert.equal(denied.statusCode, 403, "an agent API token cannot start a sign-in");

    const started = await app.inject({ method: "POST", url: "/api/pro/integrations/github/oauth/authorize", headers: auth("vps_session"), payload: { origin: "http://localhost:3100/some/page" } });
    assert.equal(started.statusCode, 200);
    assert.equal(started.json().redirectUri, "http://localhost:3100/api/integrations/github/callback");
    const state = new URL(started.json().authUrl).searchParams.get("state");

    const done = await app.inject({ method: "POST", url: "/api/pro/integrations/github/oauth/callback", headers: auth("vps_session"), payload: { code: "abcd", state } });
    assert.equal(done.statusCode, 200);
    const after = (await app.inject({ method: "GET", url: "/api/pro/integrations/github", headers: auth("vps_session") })).json();
    assert.deepEqual([after.connected, after.authType, after.user.login], [true, "oauth", "octo"]);
  } finally { globalThis.fetch = realFetch; await app.close(); }
});
