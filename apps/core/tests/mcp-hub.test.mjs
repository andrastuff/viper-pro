import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { parseId } from "viper-engine";
import { allowsMcpTool, loadMcpHub, parseMcpHubConfig } from "../src/integrations/mcp/config.ts";
import { McpHub } from "../src/integrations/mcp/hub.ts";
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
