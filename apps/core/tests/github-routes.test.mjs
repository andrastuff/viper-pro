import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { SecretBox } from "../src/auth/crypto.ts";
import { GitHubCredentials } from "../src/integrations/github/credentials.ts";
import { GitHubOAuth } from "../src/integrations/github/oauth.ts";
import { registerGitHubRoutes } from "../src/integrations/github/routes.ts";

const BASE = "/api/pro/integrations/github";
const map = new Map();
const store = { setting: async (k) => map.get(k) || null, saveSetting: async (k, v) => { map.set(k, v); } };
const box = new SecretBox("c".repeat(64));

/** GitHub API stand-in: records each call and answers like the real endpoints (shapes the client reads). */
function githubStub() {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    const u = String(url), method = init.method ?? "GET";
    calls.push({ method, url: u.replace("https://api.github.com", ""), auth: init.headers?.Authorization, body: init.body ? JSON.parse(init.body) : undefined });
    if (u.endsWith("/user")) return new Response(JSON.stringify({ login: "octo", id: 1 }), { headers: { "x-oauth-scopes": "repo" } });
    if (/\/git\/ref\/heads\//.test(u)) return Response.json({ object: { sha: "base-sha" } });
    if (/\/git\/refs$/.test(u)) return Response.json({ ref: "refs/heads/feat", object: { sha: "base-sha" } });
    if (/\/contents\//.test(u) && method === "GET") return Response.json({ name: "a.md", path: "docs/a.md", sha: "s1", size: 3, type: "file", content: "YWJj", encoding: "base64" });
    if (/\/contents\//.test(u)) return Response.json({ content: { path: "docs/a.md", sha: "s2" }, commit: { sha: "c1", html_url: "https://github.com/o/r/commit/c1" } });
    if (/\/pulls$/.test(u) && method === "POST") return Response.json({ id: 9, number: 3, title: "T", state: "open", html_url: "https://github.com/o/r/pull/3", created_at: "2026-11-29T00:00:00Z" });
    if (/\/issues$/.test(u) && method === "POST") return Response.json({ id: 8, number: 4, title: "I", state: "open", html_url: "https://github.com/o/r/issues/4", created_at: "2026-11-29T00:00:00Z" });
    return Response.json([]);
  };
  return { calls, fetcher };
}

async function appWith({ connected }) {
  const github = new GitHubCredentials(store, box);
  if (connected) await github.save({ token: "gho_route", authType: "pat", user: { login: "octo" }, connectedAt: "2026-11-29T00:00:00Z" }); else await github.delete();
  const app = Fastify();
  registerGitHubRoutes(app, { store: { identify: async (t) => (t ? { id: "a", onboarded: true } : null), setting: store.setting, saveSetting: store.saveSetting }, box, github, oauth: new GitHubOAuth({}) });
  await app.ready(); return app;
}
const session = { authorization: "Bearer vps_x" }, apiToken = { authorization: "Bearer api_x" };
const call = (app, method, url, payload, headers = session) => app.inject({ method, url: BASE + url, payload, headers });

test("github routes: every repo, content, branch, PR and issue route reaches the right GitHub endpoint with the stored token", async () => {
  const stub = githubStub(); const real = globalThis.fetch; globalThis.fetch = stub.fetcher;
  const app = await appWith({ connected: true });
  try {
    const seen = async (method, url, payload, headers) => { const before = stub.calls.length; const res = await call(app, method, url, payload, headers); return { res, calls: stub.calls.slice(before) }; };
    let r = await seen("GET", "/repos?limit=5", undefined, apiToken);
    assert.deepEqual([r.res.statusCode, r.res.json()], [200, { repos: [] }]); assert.match(r.calls[0].url, /^\/user\/repos\?.*per_page=5|^\/user\/repos/); assert.equal(r.calls[0].auth, "Bearer gho_route");
    r = await seen("GET", "/repos/o/r/branches", undefined, apiToken); assert.deepEqual(r.res.json(), { branches: [] }); assert.equal(r.calls[0].url, "/repos/o/r/branches?per_page=100".replace("?per_page=100", r.calls[0].url.slice("/repos/o/r/branches".length)));
    r = await seen("GET", "/repos/o/r/contents", undefined, apiToken); assert.equal(r.res.statusCode, 200); assert.match(r.calls[0].url, /^\/repos\/o\/r\/contents\/$/);
    r = await seen("GET", "/repos/o/r/contents/docs/a.md?ref=dev", undefined, apiToken);
    assert.equal(r.res.json().content.path, "docs/a.md"); assert.equal(r.calls[0].url, "/repos/o/r/contents/docs/a.md?ref=dev");
    r = await seen("PUT", "/repos/o/r/contents/docs/a.md", { message: "m", content: "hello", branch: "dev", sha: "s1" });
    assert.equal(r.res.json().ok, true); assert.equal(r.calls[0].method, "PUT"); assert.equal(r.calls[0].body.message, "m"); assert.equal(r.calls[0].body.branch, "dev"); assert.equal(r.calls[0].body.sha, "s1");
    r = await seen("DELETE", "/repos/o/r/contents/docs/a.md", { message: "rm", sha: "s1", branch: "dev" });
    assert.equal(r.res.json().ok, true); assert.deepEqual([r.calls[0].method, r.calls[0].body.sha, r.calls[0].body.branch], ["DELETE", "s1", "dev"]);
    r = await seen("POST", "/repos/o/r/branches", { branch: "feat" });
    assert.deepEqual(r.res.json(), { ok: true, ref: "refs/heads/feat", sha: "base-sha" }); assert.match(r.calls[0].url, /git\/ref\/heads\/main$/); assert.deepEqual(r.calls[1].body, { ref: "refs/heads/feat", sha: "base-sha" });
    r = await seen("POST", "/repos/o/r/branches", { branch: "feat", fromBranch: "dev" }); assert.match(r.calls[0].url, /git\/ref\/heads\/dev$/);
    r = await seen("GET", "/repos/o/r/pulls?state=closed", undefined, apiToken); assert.deepEqual(r.res.json(), { pulls: [] }); assert.match(r.calls[0].url, /state=closed/);
    r = await seen("GET", "/repos/o/r/pulls", undefined, apiToken); assert.match(r.calls[0].url, /state=open/);
    r = await seen("POST", "/repos/o/r/pulls", { title: "T", head: "feat", base: "main", body: "desc" });
    assert.equal(r.res.json().ok, true); assert.equal(r.res.json().pull.number, 3); assert.deepEqual([r.calls[0].body.title, r.calls[0].body.head, r.calls[0].body.base, r.calls[0].body.body], ["T", "feat", "main", "desc"]);
    r = await seen("GET", "/repos/o/r/issues?state=all", undefined, apiToken); assert.deepEqual(r.res.json(), { issues: [] }); assert.match(r.calls[0].url, /state=all/);
    r = await seen("POST", "/repos/o/r/issues", { title: "I" }); assert.equal(r.res.json().issue.number, 4); assert.equal(r.calls[0].body.title, "I"); assert.equal("body" in r.calls[0].body, false, "no empty body");
  } finally { globalThis.fetch = real; await app.close(); }
});

test("github routes: validation errors, session-only writes, and 'not connected'", async () => {
  const stub = githubStub(); const real = globalThis.fetch; globalThis.fetch = stub.fetcher;
  let app = await appWith({ connected: true });
  try {
    const code = async (method, url, payload, headers) => { const res = await call(app, method, url, payload, headers); return [res.statusCode, res.json().error?.code]; };
    assert.deepEqual(await code("PUT", "/repos/o/r/contents/a.md", { content: "x" }), [400, "INVALID_INPUT"], "message required");
    assert.deepEqual(await code("DELETE", "/repos/o/r/contents/a.md", { message: "m" }), [400, "INVALID_INPUT"], "sha required");
    assert.deepEqual(await code("DELETE", "/repos/o/r/contents/a.md", { sha: "s" }), [400, "INVALID_INPUT"], "message required");
    assert.deepEqual(await code("POST", "/repos/o/r/branches", {}), [400, "INVALID_INPUT"]);
    assert.deepEqual(await code("POST", "/repos/o/r/pulls", { title: "T" }), [400, "INVALID_INPUT"]);
    assert.deepEqual(await code("POST", "/repos/o/r/issues", { body: "no title" }), [400, "INVALID_INPUT"]);
    assert.deepEqual(await code("POST", "/repos/o/r/issues", { title: "I" }, apiToken), [403, "SESSION_REQUIRED"], "an agent token cannot create issues");
    assert.deepEqual(await code("PUT", "/repos/o/r/contents/a.md", { message: "m", content: "x" }, apiToken), [403, "SESSION_REQUIRED"]);
    assert.deepEqual(await code("GET", "/repos", undefined, { authorization: "" }), [401, "AUTHENTICATION_REQUIRED"]);
    assert.equal(stub.calls.length, 0, "nothing reached GitHub");
    await app.close();

    app = await appWith({ connected: false });
    const res = await call(app, "GET", "/repos", undefined, apiToken);
    assert.equal(res.statusCode, 400); assert.equal(res.json().error.code, "GITHUB_ERROR"); assert.match(res.json().error.message, /belum terhubung/);
  } finally { globalThis.fetch = real; await app.close(); }
});

test("github routes: connect with a token, missing token, and disconnect (POST and DELETE)", async () => {
  const stub = githubStub(); const real = globalThis.fetch; globalThis.fetch = stub.fetcher;
  const app = await appWith({ connected: false });
  try {
    let res = await call(app, "POST", "/connect", {}); assert.equal(res.statusCode, 400); assert.equal(res.json().error.code, "TOKEN_REQUIRED");
    res = await call(app, "POST", "/connect", { token: "ghp_ok" });
    assert.deepEqual([res.statusCode, res.json().ok, res.json().authType, res.json().user.login], [200, true, "pat", "octo"]);
    assert.deepEqual(res.json().scopes, ["repo"]);
    assert.equal((await call(app, "GET", "", undefined, apiToken)).json().connected, true);

    assert.equal((await call(app, "POST", "/disconnect", {})).json().ok, true);
    assert.equal((await call(app, "GET", "", undefined, apiToken)).json().connected, false);
    await call(app, "POST", "/connect", { token: "ghp_ok" });
    assert.equal((await call(app, "DELETE", "")).json().ok, true);
    assert.equal((await call(app, "GET", "", undefined, apiToken)).json().connected, false);
  } finally { globalThis.fetch = real; await app.close(); }
});
