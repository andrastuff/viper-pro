import assert from "node:assert/strict";
import test from "node:test";
import { registerGitHubTools } from "../src/integrations/github/mcp.ts";

const server = () => { const tools = new Map(); return { tools, registerTool: (name, config, handler) => tools.set(name, { config, handler }) }; };
const creds = (token) => ({ getToken: async () => token, getStatus: async () => ({ connected: Boolean(token), localGhAvailable: false }) });

test("github MCP tools: the full tool set, read-only flags and strict schemas", () => {
  const s = server(); registerGitHubTools(s, creds("t"));
  assert.deepEqual([...s.tools.keys()], ["github_status", "github_list_repos", "github_list_branches", "github_get_content", "github_put_file", "github_delete_file",
    "github_create_branch", "github_list_pulls", "github_create_pull", "github_list_issues", "github_create_issue"]);
  const readOnly = (name) => s.tools.get(name).config.annotations?.readOnlyHint === true;
  for (const name of ["github_status", "github_list_repos", "github_list_branches", "github_get_content", "github_list_pulls", "github_list_issues"]) assert.equal(readOnly(name), true, name);
  for (const name of ["github_put_file", "github_delete_file", "github_create_branch", "github_create_pull", "github_create_issue"]) assert.equal(readOnly(name), false, name);
  for (const [name, tool] of s.tools) assert.ok(tool.config.description.length > 20, name);
  const put = s.tools.get("github_put_file").config.inputSchema;
  assert.equal(put.safeParse({ owner: "o", repo: "r", path: "a.md", message: "m", content: "x" }).success, true);
  assert.equal(put.safeParse({ owner: "", repo: "r", path: "a.md", message: "m", content: "x" }).success, false);
  assert.equal(put.safeParse({ owner: "o", repo: "r", path: "a.md", message: "m", content: "x", bogus: 1 }).success, false, "strict");
});

test("github MCP tools: calls go to GitHub with the token; no token gives a clear failure instead of a request", async () => {
  const real = globalThis.fetch; const calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url).replace("https://api.github.com", ""), method: init.method ?? "GET", auth: init.headers?.Authorization, body: init.body && JSON.parse(init.body) });
    return /\/issues$/.test(String(url)) && init.method === "POST" ? Response.json({ id: 1, number: 5, title: "I", state: "open", html_url: "u", created_at: "t" }) : Response.json([]); };
  try {
    const s = server(); registerGitHubTools(s, creds("gho_mcp"));
    const repos = await s.tools.get("github_list_repos").handler({});
    assert.equal(repos.structuredContent.kind, "viper_github_v1"); assert.deepEqual(repos.structuredContent.data, []);
    assert.equal(calls[0].auth, "Bearer gho_mcp"); assert.match(calls[0].url, /^\/user\/repos/);
    const issue = await s.tools.get("github_create_issue").handler({ owner: "o", repo: "r", title: "I", body: "b" });
    assert.equal(issue.structuredContent.data.number, 5); assert.deepEqual([calls.at(-1).method, calls.at(-1).url, calls.at(-1).body.title], ["POST", "/repos/o/r/issues", "I"]);
    const status = await s.tools.get("github_status").handler({});
    assert.equal(status.structuredContent.data.connected, true);

    const none = server(); registerGitHubTools(none, creds(null)); const before = calls.length;
    const failed = await none.tools.get("github_list_repos").handler({});
    assert.equal(failed.isError, true); assert.match(JSON.stringify(failed), /GitHub belum terhubung/, "the agent is told what to do"); assert.equal(calls.length, before, "no request without a token");
  } finally { globalThis.fetch = real; }
});
