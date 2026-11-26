import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import { parseId } from "viper-engine";
import { allowsMcpTool, loadMcpHub, parseMcpHubConfig } from "../src/integrations/mcp/config.ts";
import { McpHub } from "../src/integrations/mcp/hub.ts";
import { registerMcpRoutes } from "../src/integrations/mcp/routes.ts";
import { parseAppConfig } from "../src/config/env.ts";
import { createProEngineAdapters } from "../src/runtime/engine-options.ts";
import { osConnectionId } from "../src/runtime/connection-scope.ts";

const scope = (actor, tenantId) => ({ actorId: parseId("actor", actor), appId: parseId("app", "viper-pro"), ...(tenantId ? { tenantId } : {}) });
const servers = () => parseMcpHubConfig({ servers: [
  { id: "notes", url: "http://127.0.0.1:7001/mcp", allow: ["note_list", "note_write", "note_drop"], deny: ["note_drop"], readOnly: ["note_list"], roles: ["owner", "user"] },
  { id: "gmail", url: "https://mcp.example.com/gmail", allow: ["gmail_search", "gmail_send"], readOnly: ["gmail_search"], auth: { kind: "google", services: ["gmail"] } },
] });
function fakeHub({ operator = () => true, onboarded = true, scopes = [], token = "google-token" } = {}) {
  const writes = [];
  const db = { query: async (sql, values) => { writes.push({ sql, values }); return { rows: [], rowCount: 1 }; } };
  const accounts = { byActor: async actor => ({ id: `acc-${actor}`, onboarded }) };
  const google = { connection: async () => (scopes.length ? { scopes } : null),
    accessToken: async (_id, services, rejected) => { if (rejected === token) throw new Error("rejected"); return `${token}:${services.join(",")}`; } };
  return { hub: new McpHub(servers(), db, operator, accounts, google), writes };
}
const GMAIL = ["https://www.googleapis.com/auth/gmail.modify"];
/** Returns the engine-side connection ({id, serverId}) the hub provisioned for this actor and server. */
async function bound(hub, writes, s, id) {
  const connection = (await hub.connections(s)).find(item => item.namespace === `ext${id}`);
  assert.ok(connection, `connection ${id} expected`);
  const row = writes.find(w => /mcp_connections/.test(w.sql) && w.values[0] === String(connection.id));
  const server = writes.find(w => /mcp_servers/.test(w.sql) && w.values[0] === row.values[4]);
  return { connection, endpointRef: server.values[3], engine: { id: String(connection.id), serverId: row.values[4] } };
}
const call = (s, name, connection, annotations) => ({ definition: { ref: { name }, annotations }, context: { scope: s, connection } });

test("config: strict endpoints, unique ids, readOnly subset of allow, deny wins, missing file = no servers", async () => {
  const base = { id: "a", url: "https://x.example/mcp", allow: ["t"] };
  assert.throws(() => parseMcpHubConfig({ servers: [{ ...base, url: "http://x.example/mcp" }] }), /HTTPS/);
  assert.throws(() => parseMcpHubConfig({ servers: [{ ...base, url: "https://u:p@x.example/mcp" }] }), /HTTPS/);
  assert.throws(() => parseMcpHubConfig({ servers: [{ ...base, url: "https://x.example/mcp?key=1" }] }), /HTTPS/);
  assert.throws(() => parseMcpHubConfig({ servers: [{ ...base, url: "http://127.0.0.1:1/mcp", auth: { kind: "google", services: ["gmail"] } }] }), /HTTPS/);
  assert.throws(() => parseMcpHubConfig({ servers: [base, base] }), /Duplicate/);
  assert.throws(() => parseMcpHubConfig({ servers: [{ ...base, readOnly: ["other"] }] }), /subset/);
  assert.throws(() => parseMcpHubConfig({ servers: [{ ...base, token: "x" }] }), "unknown keys rejected");
  const [notes] = servers();
  assert.equal(allowsMcpTool(notes, "note_list"), true);
  assert.equal(allowsMcpTool(notes, "note_drop"), false);
  assert.equal(allowsMcpTool(notes, "unknown"), false);
  const base_ = path.resolve("artifacts"); await mkdir(base_, { recursive: true });
  const root = await mkdtemp(path.join(base_, "mcp-hub-"));
  try {
    assert.deepEqual(await loadMcpHub(root), []);
    await mkdir(path.join(root, "config"));
    await writeFile(path.join(root, "config", "mcp-servers.json"), JSON.stringify({ servers: [base] }));
    assert.equal((await loadMcpHub(root))[0].id, "a");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("hub: role visibility, Google readiness, per-actor bindings and policy", async () => {
  const owner = scope("owner");
  const { hub: notReady } = fakeHub();
  assert.deepEqual((await notReady.status(owner)).map(s => [s.id, s.authorizationReady]), [["notes", true], ["gmail", false]]);
  assert.deepEqual((await notReady.connections(owner)).map(c => c.namespace), ["extnotes"], "gmail hidden until Google is connected");

  const { hub: userHub } = fakeHub({ operator: () => false, scopes: GMAIL });
  assert.deepEqual((await userHub.status(scope("member"))).map(s => s.id), ["notes"], "gmail is owner-only by default");

  const { hub, writes } = fakeHub();
  const { connection, endpointRef, engine: engineConnection } = await bound(hub, writes, owner, "notes");
  assert.equal(connection.allowTool("note_drop"), false);
  const other = await bound(hub, writes, scope("second"), "notes");
  assert.equal(other.engine.serverId, engineConnection.serverId, "one server row per app/tenant");
  assert.notEqual(other.engine.id, engineConnection.id, "one connection per actor");
  assert.equal(hub.endpoint(endpointRef), "http://127.0.0.1:7001/mcp");
  assert.equal(hub.endpoint("hub:other"), undefined);
  assert.equal(hub.decide(call(owner, "note_list", engineConnection, { readOnlyHint: true })), "execute");
  assert.equal(hub.decide(call(owner, "note_list", engineConnection)), "requires_approval");
  assert.equal(hub.decide(call(owner, "note_list", engineConnection, { readOnlyHint: true, destructiveHint: true })), "requires_approval");
  assert.equal(hub.decide(call(owner, "note_write", engineConnection)), "requires_approval");
  assert.equal(hub.decide(call(owner, "note_drop", engineConnection)), "reject");
  assert.equal(hub.decide(call(scope("intruder"), "note_list", engineConnection)), "reject", "binding includes the actor");
  assert.deepEqual(await hub.credential(owner, engineConnection), { ok: true, credential: { kind: "none" } });
  assert.deepEqual(await hub.credential(scope("intruder"), engineConnection), { ok: false, code: "revoked" });
});

test("hub: Google credentials need an onboarded, non-tenant account and refresh on rejection", async () => {
  const owner = scope("owner");
  const { hub, writes } = fakeHub({ scopes: GMAIL });
  const { engine: engineConnection } = await bound(hub, writes, owner, "gmail");
  assert.deepEqual(await hub.credential(owner, engineConnection), { ok: true, credential: { kind: "bearer", token: "google-token:gmail" } });
  assert.deepEqual(await hub.credential(owner, engineConnection, "google-token"), { ok: false, code: "authentication_required" });
  assert.equal(hub.decide(call(owner, "gmail_send", engineConnection)), "requires_approval");
  const { hub: pending } = fakeHub({ onboarded: false, scopes: GMAIL });
  assert.deepEqual((await pending.connections(owner)).map(c => c.namespace), ["extnotes"]);
  assert.deepEqual(await pending.credential(owner, engineConnection), { ok: false, code: "authentication_required" });
  const { hub: tenantHub } = fakeHub({ scopes: GMAIL });
  assert.deepEqual((await tenantHub.connections(scope("owner", "t1"))).map(c => c.namespace), ["extnotes"], "tenant scopes have no Pro account");
});

test("hub reads Google readiness once and tolerates reload while resolving connections", async () => {
  const config = parseMcpHubConfig({ servers: [
    { id: "gmail", url: "https://mcp.example.com/gmail", allow: ["read"], auth: { kind: "google", services: ["gmail"] } },
    { id: "gmailtwo", url: "https://mcp.example.com/other", allow: ["read"], auth: { kind: "google", services: ["gmail"] } },
  ] });
  let accounts = 0;
  let reads = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const db = { query: async () => ({ rows: [], rowCount: 1 }) };
  const hub = new McpHub(config, db, () => true,
    { byActor: async () => { accounts += 1; return { id: "account", onboarded: true }; } },
    { connection: async () => { reads += 1; await gate; return { scopes: GMAIL }; }, accessToken: async () => "token" });
  const pending = hub.connections(scope("owner"));
  await new Promise(resolve => setImmediate(resolve));
  hub.reload([]);
  release();
  assert.deepEqual(await pending, []);
  assert.equal(accounts, 1);
  assert.equal(reads, 1);
});

test("engine adapters route hub connections to the hub and keep the OS server on Pro policy", async () => {
  const config = parseAppConfig({ VIPER_DB_HOST: "127.0.0.1", VIPER_DB_USER: "f", VIPER_DB_NAME: "f", VIPER_CURSOR_SECRET: "a".repeat(64),
    VIPER_MODEL_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "fixture", VIPER_MODEL: "fixture" });
  const { hub, writes } = fakeHub();
  const adapters = createProEngineAdapters({ config, osMcpUrl: "http://127.0.0.1:1/mcp", osMcpToken: "a".repeat(64), hub });
  const owner = scope("owner");
  const list = await adapters.connections(owner, {});
  assert.deepEqual(list.map(c => c.namespace), ["os", "extnotes"]);
  // Trust boundary: every external connection is marked so the engine wraps its results as untrusted data;
  // the caller's own OS server is not (its outputs are produced by Viper itself).
  assert.equal(list[0].untrustedOutput, undefined);
  for (const external of list.slice(1)) assert.equal(external.untrustedOutput, true, `${external.namespace} must be untrusted`);
  const { endpointRef, engine: engineConnection } = await bound(hub, writes, owner, "notes");
  assert.equal(adapters.policy.decide(call(owner, "note_write", engineConnection)), "requires_approval");
  assert.equal(adapters.policy.decide(call(owner, "os_shell_exec", { id: osConnectionId(owner) })), "requires_approval");
  assert.deepEqual(await adapters.credentials.resolve(owner, engineConnection), { ok: true, credential: { kind: "none" } });
  assert.equal(adapters.resolveEndpoint({ transport: "streamable_http", endpointRef }).url, "http://127.0.0.1:7001/mcp");
  assert.throws(() => adapters.resolveEndpoint({ transport: "streamable_http", endpointRef: "https://evil.example/mcp" }));
});

test("MCP hub routes list, toggle, reload, and restrict mutations to owner sessions", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "viper-mcp-routes-"));
  await mkdir(path.join(tmpDir, "config"), { recursive: true });
  await writeFile(path.join(tmpDir, "config", "mcp-servers.json"), JSON.stringify({
    servers: [{ id: "notes", url: "http://127.0.0.1:7001/mcp", allow: ["note_list"], deny: ["note_drop"], readOnly: ["note_list"], enabled: true }],
  }));

  const { hub } = fakeHub();
  let changes = 0;
  let role = "owner";
  const app = Fastify();
  registerMcpRoutes(app, {
    store: { identify: async () => ({ id: "acc-1", actorId: "actor-1", onboarded: true, role }) },
    workspaceRoot: tmpDir,
    hub,
    onChanged: async () => { changes += 1; },
  });

  try {
    const headers = { authorization: "Bearer vps_owner" };
    const statusRes = await app.inject({ method: "GET", url: "/api/pro/integrations/mcp", headers });
    assert.equal(statusRes.statusCode, 200);
    assert.equal(statusRes.json().servers[0].id, "notes");
    assert.equal(statusRes.json().servers[0].enabled, true);

    const toggleRes = await app.inject({ method: "POST", url: "/api/pro/integrations/mcp/toggle", headers, payload: { id: "notes", enabled: false } });
    assert.equal(toggleRes.statusCode, 200);
    assert.equal(toggleRes.json().servers[0].enabled, false);
    assert.equal(changes, 1);

    const edit = await app.inject({ method: "POST", url: "/api/pro/integrations/mcp/save", headers,
      payload: { id: "notes", url: "http://127.0.0.1:7001/mcp", allow: ["note_list", "note_drop"], readOnly: ["note_list"] } });
    assert.equal(edit.statusCode, 200);
    const [edited] = await loadMcpHub(tmpDir);
    assert.equal(edited.enabled, false);
    assert.deepEqual(edited.deny, ["note_drop"]);

    const reloadRes = await app.inject({ method: "POST", url: "/api/pro/integrations/mcp/reload", headers });
    assert.equal(reloadRes.statusCode, 200);
    assert.equal(changes, 3);

    const saveRes = await app.inject({
      method: "POST",
      url: "/api/pro/integrations/mcp/save",
      headers,
      payload: { id: "docs", url: "https://mcp.example.com/docs", allow: ["doc_read"], readOnly: ["doc_read"] },
    });
    assert.equal(saveRes.statusCode, 200);
    assert.equal(saveRes.json().servers.length, 2);

    const concurrent = await Promise.all(["notes", "docs"].map(id => app.inject({
      method: "POST", url: "/api/pro/integrations/mcp/toggle", headers, payload: { id, enabled: false },
    })));
    assert.deepEqual(concurrent.map(result => result.statusCode), [200, 200]);
    assert.deepEqual((await loadMcpHub(tmpDir)).map(server => server.enabled), [false, false]);

    const badSave = await app.inject({
      method: "POST",
      url: "/api/pro/integrations/mcp/save",
      headers,
      payload: { id: "bad", url: "http://evil.example.com/mcp", allow: ["x"] },
    });
    assert.equal(badSave.statusCode, 400);

    const removeRes = await app.inject({ method: "POST", url: "/api/pro/integrations/mcp/remove", headers, payload: { id: "docs" } });
    assert.equal(removeRes.statusCode, 200);
    assert.equal(removeRes.json().servers.length, 1);

    role = "user";
    const forbidden = await app.inject({ method: "POST", url: "/api/pro/integrations/mcp/reload", headers });
    assert.equal(forbidden.statusCode, 403);
    assert.equal((await app.inject({ method: "GET", url: "/api/pro/integrations/mcp", headers })).statusCode, 403);
  } finally {
    await app.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
});
