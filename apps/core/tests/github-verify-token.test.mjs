import assert from "node:assert/strict";
import test from "node:test";
import { GitHubCredentials } from "../src/integrations/github/credentials.ts";

async function verify(response) {
  const real = globalThis.fetch; let seen;
  globalThis.fetch = async (url, init) => { seen = { url: String(url), headers: init.headers }; if (response instanceof Error) throw response; return response; };
  try { return { result: await GitHubCredentials.verifyToken("tok-123"), seen }; } finally { globalThis.fetch = real; }
}

test("verifyToken: asks api.github.com/user with the token and returns the profile and scopes", async () => {
  const { result, seen } = await verify(new Response(JSON.stringify({ login: "octo", id: 7, name: "Octo Cat", avatar_url: "https://a/x.png", html_url: "https://github.com/octo", public_repos: 12, bio: "hi", extra: "ignored" }),
    { headers: { "x-oauth-scopes": "repo, read:user ,, workflow" } }));
  assert.equal(seen.url, "https://api.github.com/user");
  assert.equal(seen.headers.Authorization, "Bearer tok-123"); assert.equal(seen.headers["User-Agent"], "Viper-Pro/1.0");
  assert.deepEqual(result, { ok: true, scopes: ["repo", "read:user", "workflow"],
    user: { login: "octo", id: 7, name: "Octo Cat", avatar_url: "https://a/x.png", html_url: "https://github.com/octo", public_repos: 12, bio: "hi" } });
});

test("verifyToken: missing scope header and missing or mistyped profile fields", async () => {
  let { result } = await verify(Response.json({ login: "min" }));
  assert.deepEqual(result, { ok: true, scopes: [], user: { login: "min" } });
  ({ result } = await verify(Response.json({ login: "odd", id: "7", name: null, avatar_url: 5, html_url: {}, public_repos: "3", bio: false })));
  assert.deepEqual(result.user, { login: "odd" }, "fields of the wrong type are left out");
  ({ result } = await verify(Response.json({})));
  assert.deepEqual(result.user, { login: "" }, "no login becomes an empty string");
});

test("verifyToken: HTTP failures use GitHub's message when there is one, else the status; network errors are reported", async () => {
  let { result } = await verify(new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 }));
  assert.deepEqual(result, { ok: false, error: "Bad credentials" });
  ({ result } = await verify(new Response("<html>gateway</html>", { status: 502 })));
  assert.deepEqual(result, { ok: false, error: "GitHub API HTTP 502" });
  ({ result } = await verify(new Response(JSON.stringify({ nomessage: 1 }), { status: 403 })));
  assert.deepEqual(result, { ok: false, error: "GitHub API HTTP 403" });
  ({ result } = await verify(new Error("getaddrinfo ENOTFOUND")));
  assert.deepEqual(result, { ok: false, error: "getaddrinfo ENOTFOUND" });
});
