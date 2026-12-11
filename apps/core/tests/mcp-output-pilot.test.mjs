import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { startOsMcpHttpServer } from "../src/server/os-mcp-server.ts";
import { boundMcpResult } from "../src/server/mcp-output.ts";
import { MCP_PREVIEW_PILOT_DIR, useMcpTextPreviewPilot } from "../src/server/mcp-output-pilot.ts";

const workspaceId = "w2-pilot-fixture";
const pilotEnv = "VIPER_MCP_TEXT_PREVIEW_WORKSPACE_ID";
const bytes = result => Buffer.byteLength(JSON.stringify(result));

async function temporary(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "viper-mcp-preview-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test("pilot requires the selected private workspace and preserves explicit file delivery arguments", () => {
  const selected = { id: workspaceId, kind: "private" };
  const use = (workspace, tool, args = {}, setting = workspaceId) => useMcpTextPreviewPilot(workspace, tool, args, setting);
  assert.equal(use(selected, "os_grep", {}, ""), false);
  assert.equal(use(undefined, "os_grep"), false);
  assert.equal(use({ ...selected, kind: "shared" }, "os_grep"), false);
  assert.equal(use({ ...selected, kind: "evolution" }, "os_grep"), false);
  assert.equal(use({ ...selected, id: "different" }, "os_grep"), false);
  assert.equal(use(selected, "os_shell_exec"), false);
  assert.equal(use(selected, "python_execute"), false);
  assert.equal(use(selected, "os_file_read"), true);
  for (const args of [{ startLine: 2 }, { endLine: 3 }, { startColumn: 4 }, { symbol: "record" },
    { maxBytes: 4096 }, { expectedSha256: "a".repeat(64) }, { lineNumbers: false }]) {
    assert.equal(use(selected, "os_file_read", args), false);
  }
  assert.equal(use(selected, "os_grep", { path: `C:\\workspace\\${MCP_PREVIEW_PILOT_DIR}\\file.txt` }), false);
  assert.equal(use(selected, "os_grep", { path: ".viper/tmp/unused/../mcp-preview/file.txt" }), false);
});

test("pilot saves complete UTF-8 output once and expires only old pilot artifacts", async t => {
  const root = await temporary(t);
  const input = { records: Array.from({ length: 180 }, (_, i) => `normalized ${i} 😀 ${"café \"\\ foo ".repeat(4)}`) };
  const previews = await Promise.all(Array.from({ length: 8 }, () => boundMcpResult(input, root, undefined, true)));
  assert.ok(previews.every(result => bytes(result) <= 4096 && !result.partialText.includes("�")));
  assert.equal(new Set(previews.map(result => result.fullOutputPath)).size, 1);
  const locator = previews[0].fullOutputPath;
  assert.match(locator, /^\.viper\/tmp\/mcp-preview\/[a-f0-9]{64}\.txt$/);
  const file = path.join(root, locator);
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")), input);
  assert.deepEqual(await fs.readdir(path.dirname(file)), [path.basename(file)]);
  await fs.writeFile(path.join(path.dirname(file), "keep.txt"), "outside the pilot namespace");
  const stale = new Date(Date.now() - 25 * 60 * 60 * 1000);
  await fs.utimes(file, stale, stale);
  const result = await boundMcpResult({ ...input, newData: true }, root, undefined, true);
  assert.notEqual(result.fullOutputPath, locator);
  await assert.rejects(fs.access(file), { code: "ENOENT" });
  assert.ok((await fs.readdir(path.dirname(file))).includes("keep.txt"));
});

test("pilot restores the standard result when artifact capacity, storage or read size prevents offload", async t => {
  const root = await temporary(t);
  const original = { detail: "fixture/😀 ".repeat(500) };
  const directory = path.join(root, MCP_PREVIEW_PILOT_DIR);
  await fs.mkdir(directory, { recursive: true });
  await Promise.all(Array.from({ length: 128 }, (_, i) => fs.writeFile(path.join(directory, i.toString(16).padStart(64, "0") + ".txt"), "reserved")));
  assert.ok(bytes(original) > 4096 && bytes(original) < 12288);
  assert.equal(await boundMcpResult(original, root, undefined, true), original);
  assert.equal((await fs.readdir(directory)).length, 128);
  const blockedRoot = await temporary(t);
  const outside = await temporary(t);
  const blockedDirectory = path.join(blockedRoot, MCP_PREVIEW_PILOT_DIR);
  await fs.mkdir(path.dirname(blockedDirectory), { recursive: true });
  await fs.symlink(outside, blockedDirectory, process.platform === "win32" ? "junction" : "dir");
  assert.equal(await boundMcpResult(original, blockedRoot, undefined, true), original);
  assert.deepEqual(await fs.readdir(outside), []);
  const result = await boundMcpResult({ detail: "f".repeat(2_097_152) }, blockedRoot, undefined, true);
  assert.match(result.fullOutputPath, /^\.viper\/tmp\/mcp-output-/);
  assert.ok(bytes(result) <= 12288);
});

test("authenticated MCP clients recover middle matches and file continuation with their normal tools", async t => {
  const root = await temporary(t);
  const otherRoot = await temporary(t);
  const fixture = Array.from({ length: 180 }, (_, i) => `record ${i + 1} payload ${"café 😀 ".repeat(13)}`);
  const source = "synthetic-records.txt";
  await Promise.all([root, otherRoot].map(folder => fs.writeFile(path.join(folder, source), fixture.join("\n"))));
  const listingPath = path.join(root, "listing");
  await fs.mkdir(listingPath);
  await Promise.all(Array.from({ length: 40 }, (_, i) => fs.writeFile(path.join(listingPath, `item-${i}.txt`), "test")));
  const previous = process.env[pilotEnv];
  process.env[pilotEnv] = workspaceId;
  t.after(() => { if (previous === undefined) delete process.env[pilotEnv]; else process.env[pilotEnv] = previous; });
  const scopeFor = actorId => scopeFromAuthenticatedIdentity({ actorId: parseId("actor", actorId), appId: parseId("app", "w2-fixture") });
  const selected = scopeFor("selected"), unselected = scopeFor("unselected");
  const host = await startOsMcpHttpServer(0, "127.0.0.1", { workspaces: {
    store: { pool: {} },
    resolve: async scope => ({ scope, operator: false, requireDocker: true, workspaceRoot: scope.actorId === selected.actorId ? root : otherRoot,
      workspace: { id: scope.actorId === selected.actorId ? workspaceId : "other", kind: "private" }, isolation: {} }),
  } });
  t.after(() => host.close());
  const callFor = async scope => {
    const client = new Client({ name: scope.actorId, version: "1" });
    t.after(() => client.close());
    await client.connect(new StreamableHTTPClientTransport(new URL(host.url), {
      requestInit: { headers: { authorization: `Bearer ${host.credentialForScope(scope)}` } },
    }));
    return async (name, args) => {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.isError, false, JSON.stringify(result));
      return result.structuredContent;
    };
  };
  const pilot = await callFor(selected), baseline = await callFor(unselected);
  const grepArgs = { path: source, pattern: "record", limit: 180 };
  const compact = await pilot("os_grep", grepArgs);
  const standard = await baseline("os_grep", grepArgs);
  assert.ok(bytes(compact) <= 4096 && bytes(standard) > 4096);
  assert.match(standard.fullOutputPath, /^\.viper\/tmp\/mcp-output-/);
  assert.ok(!compact.partialText.includes("record 90 payload"));
  const saved = await fs.readFile(path.join(root, compact.fullOutputPath), "utf8");
  const line = saved.split("\n").findIndex(value => value.includes("record 90 payload")) + 1;
  assert.ok(line > 0);
  const recovered = await pilot("os_file_read", { path: compact.fullOutputPath, startLine: line, endLine: line });
  assert.equal(recovered.startLine, line);
  assert.match(recovered.content, /record 90 payload/);
  const found = await pilot("os_grep", { path: compact.fullOutputPath, pattern: "record 90 payload" });
  assert.equal(found.matches[0].line, line);
  assert.ok(!await fs.stat(path.join(otherRoot, compact.fullOutputPath)).catch(() => undefined));
  const listing = await pilot("os_directory_list", { path: "listing" });
  assert.ok(bytes(listing) <= 4096);
  assert.equal(JSON.parse(await fs.readFile(path.join(root, listing.fullOutputPath), "utf8")).items.length, 40);
  const page = await pilot("os_file_read", { path: source });
  assert.ok(bytes(page) <= 4096 && page.fullOutputPath.startsWith(MCP_PREVIEW_PILOT_DIR));
  const continuation = await pilot("os_file_read", { path: source, ...page.nextRead });
  assert.equal(continuation.startLine, page.nextRead.startLine);
  assert.ok(bytes(continuation) > 4096);
});
