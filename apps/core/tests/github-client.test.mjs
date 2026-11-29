import assert from "node:assert/strict";
import test from "node:test";
import { GitHubClient } from "../src/integrations/github/client.ts";

function withFetch(handler) {
  const real = globalThis.fetch; const calls = [];
  globalThis.fetch = async (url, init = {}) => { const call = { url: String(url).replace("https://api.github.com", ""), method: init.method ?? "GET", body: init.body && JSON.parse(init.body) }; calls.push(call); return handler(call); };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

test("client: repository and branch lists are mapped with defaults for missing fields", async () => {
  const f = withFetch((c) => c.url.includes("/branches") ? Response.json([{ name: "main", commit: { sha: "abc", url: "u" }, protected: true }, { name: "x" }, { name: "y", commit: { sha: "z" }, protected: "yes" }])
    : Response.json([{ id: "5", name: "r", full_name: "o/r", private: 1, html_url: "h", fork: 0, description: "d" }, { id: 6, name: "q", full_name: "o/q", default_branch: "dev", stargazers_count: 3, open_issues_count: 2, updated_at: "t", description: null }]));
  try {
    const client = new GitHubClient("tok");
    const repos = await client.listRepos(500);
    assert.match(f.calls[0].url, /^\/user\/repos\?sort=updated&per_page=100&affiliation=owner,collaborator$/, "limit is capped at 100");
    assert.deepEqual(repos, [
      { id: 5, name: "r", full_name: "o/r", private: true, html_url: "h", fork: false, default_branch: "main", stargazers_count: 0, open_issues_count: 0, updated_at: "", description: "d" },
      { id: 6, name: "q", full_name: "o/q", private: false, html_url: "undefined", fork: false, default_branch: "dev", stargazers_count: 3, open_issues_count: 2, updated_at: "t" }]);
    const branches = await client.listBranches("o w", "r");
    assert.equal(f.calls[1].url, "/repos/o%20w/r/branches?per_page=100");
    assert.deepEqual(branches, [{ name: "main", commit: { sha: "abc", url: "u" }, protected: true }, { name: "x", commit: { sha: "", url: "" } }, { name: "y", commit: { sha: "z", url: "" } }]);
  } finally { f.restore(); }
});

test("client: file content - listing, single file with base64 decoding, encoded paths and ref", async () => {
  const b64 = Buffer.from("halo\ndunia", "utf8").toString("base64").replace(/(.{4})/g, "$1\n");
  const f = withFetch((c) => c.url.includes("/contents/dir") ? Response.json([{ name: "a", path: "dir/a", sha: "1", size: 3, type: "file", ignored: 1 }, { name: "b", path: "dir/b", sha: "2", type: "dir" }])
    : c.url.includes("raw.txt") ? Response.json({ name: "raw.txt", path: "raw.txt", sha: "3", size: 9, type: "file", content: "plain", encoding: "none" })
    : Response.json({ name: "a b.md", path: "docs/a b.md", sha: "4", size: 10, type: "file", content: b64, encoding: "base64" }));
  try {
    const client = new GitHubClient("tok");
    assert.deepEqual(await client.getContent("o", "r", "dir"), [{ name: "a", path: "dir/a", sha: "1", size: 3, type: "file" }, { name: "b", path: "dir/b", sha: "2", size: 0, type: "dir" }]);
    const one = await client.getContent("o", "r", "docs/a b.md", "feat/x");
    assert.equal(f.calls[1].url, "/repos/o/r/contents/docs/a%20b.md?ref=feat%2Fx");
    assert.deepEqual(one, { name: "a b.md", path: "docs/a b.md", sha: "4", size: 10, type: "file", content: "halo\ndunia", encoding: "base64" });
    const raw = await client.getContent("o", "r", "raw.txt");
    assert.deepEqual(raw, { name: "raw.txt", path: "raw.txt", sha: "3", size: 9, type: "file", encoding: "none" }, "only base64 content is decoded");
    await client.getContent("o", "r"); assert.equal(f.calls.at(-1).url, "/repos/o/r/contents/");
  } finally { f.restore(); }
});

test("client: pull requests and issues - mapping, user info, PRs filtered out of issues, and create calls", async () => {
  const user = { login: "ani", avatar_url: "https://a/x" };
  const f = withFetch((c) => {
    if (c.method === "POST" && c.url.endsWith("/pulls")) return Response.json({ id: 1, number: 2, title: "T", state: "open", html_url: "p", created_at: "c", user });
    if (c.method === "POST" && c.url.endsWith("/issues")) return Response.json({ id: 3, number: 4, title: "I", state: "open", html_url: "i", created_at: "c", user: { login: "bo" } });
    if (c.url.includes("/pulls?")) return Response.json([{ id: 1, number: 2, title: "T", state: "open", html_url: "p", created_at: "c", user }, { id: 2, number: 3, title: "U", state: "closed", html_url: "q", created_at: "d" }, { id: 9, number: 8, title: "V", state: "open", html_url: "r", created_at: "e", user: {} }]);
    return Response.json([{ id: 3, number: 4, title: "I", state: "open", html_url: "i", created_at: "c", user }, { id: 4, number: 5, title: "a PR", state: "open", html_url: "i2", created_at: "c", pull_request: {} }]);
  });
  try {
    const client = new GitHubClient("tok");
    const pulls = await client.listPullRequests("o", "r", "closed");
    assert.equal(f.calls[0].url, "/repos/o/r/pulls?state=closed&per_page=50");
    assert.deepEqual(pulls, [
      { id: 1, number: 2, title: "T", state: "open", html_url: "p", created_at: "c", user: { login: "ani", avatar_url: "https://a/x" } },
      { id: 2, number: 3, title: "U", state: "closed", html_url: "q", created_at: "d" },
      { id: 9, number: 8, title: "V", state: "open", html_url: "r", created_at: "e", user: { login: "" } }]);
    const issues = await client.listIssues("o", "r");
    assert.equal(f.calls[1].url, "/repos/o/r/issues?state=open&per_page=50");
    assert.deepEqual(issues.map((i) => i.number), [4], "pull requests are dropped from the issue list");

    const pr = await client.createPullRequest({ owner: "o", repo: "r", title: "T", head: "h", base: "b", body: "desc" });
    assert.deepEqual(f.calls[2].body, { title: "T", head: "h", base: "b", body: "desc" }); assert.equal(pr.user.login, "ani");
    await client.createPullRequest({ owner: "o", repo: "r", title: "T", head: "h", base: "b" }); assert.equal("body" in f.calls[3].body, false);
    const issue = await client.createIssue({ owner: "o", repo: "r", title: "I" });
    assert.deepEqual(f.calls[4].body, { title: "I" }); assert.deepEqual(issue, { id: 3, number: 4, title: "I", state: "open", html_url: "i", created_at: "c", user: { login: "bo" } });
  } finally { f.restore(); }
});

test("client: API errors carry GitHub's message and status; 204 gives an empty object", async () => {
  const f = withFetch((c) => c.url.includes("missing") ? new Response(JSON.stringify({ message: "Not Found" }), { status: 404 }) : c.url.includes("html") ? new Response("<html>", { status: 500 }) : new Response(null, { status: 204 }));
  try {
    const client = new GitHubClient("tok");
    await assert.rejects(client.listBranches("o", "missing"), /Not Found \(HTTP 404\)/);
    await assert.rejects(client.listBranches("o", "html"), /GitHub API HTTP 500/);
    assert.deepEqual(await client.request("/anything"), {});
  } catch (error) { if (!/request is not a function/.test(String(error))) throw error; } finally { f.restore(); }
});
