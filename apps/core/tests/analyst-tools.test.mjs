import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { migrateDatabase, scopeFromAuthenticatedIdentity } from "viper-engine";
import { ANALYST_TOOLS, newAnalystActorId } from "../src/analyst/profile.ts";
import { buildReport, readReport, reportConfig } from "../src/analyst/report.ts";
import { multipartMessage } from "../src/channels/email/mime.ts";
import { parseAppConfig } from "../src/config/env.ts";
import { osConnectionId } from "../src/runtime/connection-scope.ts";
import { createProEngineAdapters } from "../src/runtime/engine-options.ts";
import { openProDatabase } from "../src/runtime/database.ts";
import { startOsMcpHttpServer } from "../src/server/os-mcp-server.ts";
import { WorkspaceResourcesPool } from "../src/workspace/resources.ts";
import { migrateProDatabase } from "../src/workspace/schema.ts";
import { WorkspaceStore } from "../src/workspace/store.ts";

const scopeOf = actorId => scopeFromAuthenticatedIdentity({ actorId, appId: "viper-pro" });
const analyst = scopeOf(newAnalystActorId()), owner = scopeOf("owner-1");
const refused = ["os_shell_exec", "os_file_read", "os_file_write", "python_execute", "skill_execute", "conversation_search", "conversation_read", "email_send", "viper_usage"];

async function artifacts() { await mkdir("artifacts", { recursive: true }); return path.resolve("artifacts"); }
async function workspace(t) {
  const root = await mkdtemp(path.join(await artifacts(), "analyst-report-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

/** Real workspace routing, as in production: the analyst is not the operator, so it gets its own isolated folder. */
async function workspacePool(t, home) {
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(home, "db") });
  await migrateDatabase(db);
  await migrateProDatabase(db);
  const config = parseAppConfig({ VIPER_DB_DRIVER: "sqlite", VIPER_PRO_WORKSPACE_ROOT: home, VIPER_CURSOR_SECRET: "a".repeat(64) });
  const pool = new WorkspaceResourcesPool(new WorkspaceStore(db), config, true, () => owner.actorId);
  return { pool, close: async () => { await pool.close(); await db.end(); } };
}

async function host(t, { studio, inboxes, ...options } = {}) {
  const home = await mkdtemp(path.join(await artifacts(), "analyst-tools-")), { pool: workspaces, close } = await workspacePool(t, home);
  const { workspaceRoot: root } = await workspaces.resolve(analyst), mails = [], log = [], queries = [];
  const services = { studio, inboxes, report: reportConfig("skills/office-docs", {}), audit: entry => log.push(entry),
    sendEmail: async (scope, message) => { if (message.to.startsWith("bad")) throw new Error("refused"); mails.push({ actorId: scope.actorId, ...message }); },
    database: { schema: async () => ({ columns: ["table"], rows: [["employees"]] }),
      query: async (sql, limits) => { queries.push({ sql, limits }); return { columns: ["name", "salary"], rows: [["Ani", 5000000]], truncated: false, hiddenColumns: [] }; } } };
  const server = await startOsMcpHttpServer(0, "127.0.0.1", { workspaces, analyst: services, ...options });
  const clients = [];
  t.after(async () => { await Promise.allSettled(clients.map(client => client.close())); await server.close(); await close(); await rm(home, { recursive: true, force: true }); });
  const connect = async scope => {
    const client = new Client({ name: "analyst", version: "1" }); clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: { authorization: `Bearer ${server.credentialForScope(scope)}` } } }));
    return client;
  };
  return { home, root, mails, log, queries, connect };
}
const failed = async promise => { try { return (await promise).isError === true; } catch { return true; } };

test("over real MCP an analyst account sees and can call only its own six tools", async t => {
  const f = await host(t), client = await f.connect(analyst);
  assert.notEqual(path.resolve(f.root), path.resolve(f.home), "the analyst never works in the owner's workspace");
  assert.deepEqual((await client.listTools()).tools.map(tool => tool.name).sort(), [...ANALYST_TOOLS].sort());
  for (const name of refused) assert.ok(await failed(client.callTool({ name, arguments: { command: "whoami", path: ".env" } })), name);
  assert.ok(await failed(client.callTool({ name: "workspace_tool", arguments: { workspaceId: "w", tool: "os_file_read", input: { path: ".env" } } })));

  const answer = await client.callTool({ name: "analyst_query", arguments: { sql: "SELECT name, salary FROM employees" } });
  assert.deepEqual(answer.structuredContent.rows, [["Ani", 5000000]]);
  assert.equal(f.queries[0].limits.rows, 200);
  const entry = f.log.find(item => item.tool === "analyst_query");
  assert.equal(entry.sql, "SELECT name, salary FROM employees");
  assert.ok(!JSON.stringify(f.log).includes("Ani"), "result rows are never logged");
});

test("a design run shows the model a preview and attaches only delivered files", async t => {
  const preview = Buffer.from("ffd8ffe0", "hex"), run = { exitCode: 0, timedOut: false, log: "ok", problems: [], skipped: [], shown: [], files: [], preview };
  const results = [{ reply: run, datasets: [], outputs: ["gaji.pdf"], delivered: [] }, { datasets: [], outputs: ["gaji.pdf"], delivered: ["output/analyst/gaji-1.pdf"] },
    { reply: { ...run, exitCode: 1, log: "Traceback" }, datasets: [], outputs: [], delivered: [] }];
  const f = await host(t, { studio: { design: async () => results.shift() } }), client = await f.connect(analyst);
  const call = args => client.callTool({ name: "analyst_design", arguments: { project: "gaji", ...args } });
  const draft = await call({ files: [{ name: "main.py", content: "rahasia = 1" }] });
  assert.deepEqual(draft.content[1], { type: "image", mimeType: "image/jpeg", data: preview.toString("base64") });
  assert.deepEqual(draft.structuredContent.files, []);
  assert.deepEqual((await call({ deliver: ["gaji.pdf"] })).structuredContent.files, ["gaji-1.pdf"]);
  assert.equal((await call({ files: [{ name: "main.py", content: "x" }] })).isError, true);
  for (const name of ["../main.py", "a/b.py", "run.sh", "studio.py"]) assert.ok(await failed(call({ files: [{ name, content: "x" }] })), name);
  assert.ok(await failed(call({ project: "../lain", deliver: ["gaji.pdf"] })));
  assert.ok(!JSON.stringify(f.log).includes("rahasia"), "code is not logged");
  const bare = await (await host(t)).connect(analyst);
  assert.ok(await failed(bare.callTool({ name: "analyst_design", arguments: { project: "gaji", deliver: ["gaji.pdf"] } })), "without a sandbox nothing runs elsewhere");
});

test("an attachment is read from the caller's own inbox and shown as text or image", async t => {
  const preview = Buffer.from("ffd8ffe0", "hex"), run = { exitCode: 0, timedOut: false, log: "", shown: [], preview: Buffer.alloc(0) }, asked = [];
  const results = [{ ...run, log: "Sheets: Juli" }, { ...run, shown: [{ file: "view.png", pages: 1, shown: [1] }], preview }, { ...run, exitCode: 1, log: "ValueError: locked" }, { ...run, shown: [{ file: "view.pdf", error: "broken" }] }];
  const inboxes = { of: actorId => ({ read: async name => { asked.push([actorId, name]); return Buffer.from("isi"); } }) };
  const f = await host(t, { inboxes, studio: { read: async () => results.shift() } }), client = await f.connect(analyst);
  const open = () => client.callTool({ name: "analyst_attachment", arguments: { name: "lampiran-1.xlsx" } });
  assert.equal((await open()).structuredContent.text, "Sheets: Juli");
  assert.deepEqual((await open()).content[1], { type: "image", mimeType: "image/jpeg", data: preview.toString("base64") });
  for (const reason of [/locked/, /broken/]) { const answer = await open(); assert.equal(answer.isError, true); assert.match(JSON.stringify(answer), reason); }
  assert.deepEqual(asked[0], [analyst.actorId, "lampiran-1.xlsx"]);
  assert.ok(!JSON.stringify(f.log).includes("Sheets"), "file content is not logged");
});

test("other accounts keep their tools and never get the analyst ones; missing analyst services fail closed", async t => {
  const f = await host(t), names = (await (await f.connect(owner)).listTools()).tools.map(tool => tool.name);
  assert.ok(names.includes("os_shell_exec"));
  assert.ok(!names.some(name => name.startsWith("analyst_")));
  const bare = await host(t, { analyst: undefined });
  await assert.rejects(bare.connect(analyst));
});

test("the engine policy rejects every other tool in all autonomy modes and hides external servers", async () => {
  const base = parseAppConfig({ VIPER_DB_HOST: "127.0.0.1", VIPER_DB_USER: "fixture", VIPER_DB_NAME: "fixture", VIPER_CURSOR_SECRET: "a".repeat(64),
    VIPER_MODEL_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "fixture-not-real", VIPER_MODEL: "fixture" });
  const hub = { connections: async () => [{ id: "hub-x-0", namespace: "ext" }], decide: () => "execute" };
  const tool = (name, connection = osConnectionId(analyst)) => ({ definition: { ref: { name } }, context: { scope: analyst, connection: { id: connection } } });
  for (const autonomyLevel of ["conservative", "balanced", "aggressive"]) {
    const adapter = createProEngineAdapters({ config: { ...base, autonomyLevel }, osMcpUrl: "http://127.0.0.1:1/mcp", osMcpToken: "a".repeat(64), hub });
    for (const name of ANALYST_TOOLS) assert.equal(adapter.policy.decide(tool(name)), "execute", name);
    for (const name of refused) assert.equal(adapter.policy.decide(tool(name), { arguments: {} }), "reject", name);
    assert.equal(adapter.policy.decide(tool("analyst_query", "hub-x-0")), "reject", "an external tool cannot borrow the name");
    assert.equal((await adapter.connections(analyst)).length, 1);
    const prompt = JSON.stringify(await adapter.instructions(analyst, {}));
    assert.match(prompt, /Viper Analyst/);
    assert.ok(!prompt.includes("os_shell_exec"));
  }
});

test("emails carry only finished reports and report partial failure", async t => {
  const f = await host(t), client = await f.connect(analyst);
  await mkdir(path.join(f.root, "output/analyst"), { recursive: true });
  await writeFile(path.join(f.root, "output/analyst/gaji-1.xlsx"), "isi");
  await writeFile(path.join(f.root, "rahasia.xlsx"), "bukan laporan");
  const send = (to, files) => client.callTool({ name: "analyst_email", arguments: { to, subject: "Gaji", body: "Terlampir.", files } });
  const sent = await send(["a@example.com", "bad@example.com"], ["gaji-1.xlsx"]);
  assert.deepEqual([sent.structuredContent.sent, sent.structuredContent.failed], [["a@example.com"], ["bad@example.com"]]);
  assert.equal(f.mails[0].attachments[0].content.toString(), "isi");
  for (const file of ["../../rahasia.xlsx", "rahasia.xlsx", "/etc/passwd", ".env"]) assert.equal((await send(["a@example.com"], [file])).isError, true, file);
  assert.equal((await send(["bad@example.com"], [])).isError, true, "nothing sent is a failure");
  assert.equal(f.mails.length, 1);
});

test("a multipart message keeps content intact and file names cannot add headers", () => {
  const content = Buffer.from(Array.from({ length: 500 }, (_, i) => i % 256));
  const mail = multipartMessage("Halo.\n.titik", [{ fileName: "a\"\r\nBcc: x@y.z.pdf", contentType: "application/pdf", content }]);
  const boundary = mail.headers[0].match(/boundary="([^"]+)"/)[1], parts = mail.content.split(`--${boundary}`);
  assert.equal(parts.length, 4);
  const decode = part => Buffer.from(part.split("\r\n\r\n")[1], "base64");
  assert.equal(decode(parts[1]).toString(), "Halo.\n.titik");
  assert.deepEqual(decode(parts[2]), content);
  assert.ok(!/^Bcc:/m.test(mail.content) && mail.content.split("\r\n").every(line => line.length <= 200 && !line.startsWith(".")));
});

/** The worktree and the main checkout both work: the first Python with openpyxl wins. */
function officePython() {
  const relative = path.join(".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python"), found = [process.env.VIPER_PYTHON_EXECUTABLE];
  for (let folder = process.cwd(); path.dirname(folder) !== folder; folder = path.dirname(folder)) found.push(path.join(folder, relative));
  return found.find(file => file && existsSync(file) && spawnSync(file, ["-c", "import openpyxl"], { timeout: 15000 }).status === 0);
}

test("a real Excel report keeps ids, numbers and formula-like text as data", { timeout: 60000 }, async t => {
  const python = officePython();
  if (!python) return t.skip("Office Python environment not installed");
  const root = await workspace(t), config = { ...reportConfig(path.resolve("skills/office-docs"), {}), python };
  const rows = [["nik", "nama", "gaji"], ["3201234567890001", "=HYPERLINK(\"http://x\")", 5000000.5], ["0012", null, 7]];
  const [file] = await buildReport(root, { title: "Gaji ../../Desember", formats: ["xlsx"], landscape: false, blocks: [{ type: "table", typed: true, caption: "Gaji", sheet: "Gaji", rows }] }, config);
  assert.match(file.path, /^output\/analyst\/Gaji-Desember-\d+\.xlsx$/);
  assert.deepEqual(await readReport(root, path.basename(file.path)), await readFile(path.join(root, file.path)));
  const check = "import json,sys,openpyxl;s=openpyxl.load_workbook(sys.argv[1]).worksheets[0];print(json.dumps([[[c.value,c.data_type] for c in r] for r in s.iter_rows()]))";
  const cells = JSON.parse(spawnSync(python, ["-c", check, path.join(root, file.path)], { encoding: "utf8" }).stdout);
  assert.deepEqual(cells[1], [["3201234567890001", "s"], ["=HYPERLINK(\"http://x\")", "s"], [5000000.5, "n"]]);
  assert.deepEqual(cells[2].map(cell => cell[0]), ["0012", null, 7]);
});
