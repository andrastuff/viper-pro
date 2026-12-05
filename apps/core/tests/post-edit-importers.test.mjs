import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createOsMcpServerInstance } from "../src/server/os-mcp-server.ts";
import { sharedTsPool } from "../src/tools/os/code/language-service.ts";
import { beforeEdit } from "../src/tools/os/code/importer-diagnostics.ts";
import { editFilePrecision } from "../src/tools/os/files/write.ts";
import { PREVIOUS_FILE_SHA256 } from "../src/tools/os/files/edit-revision.ts";

test("MCP edits detect broken direct callers after a warm signature change", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-importers-"));
  const server = createOsMcpServerInstance({ workspaceRoot: root });
  const client = new Client({ name: "importer-fixture", version: "1" });
  try {
    await fs.writeFile(path.join(root, "tsconfig.json"), JSON.stringify({
      compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true },
      include: ["*.ts"],
    }));
    await fs.writeFile(path.join(root, "producer.ts"), "export function format(n: number) { return String(n); }\n");
    await fs.writeFile(path.join(root, "consumer.ts"), 'import { format } from "./producer.js"; export const value = format(1);\n');
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const call = (name, args) => client.callTool({ name, arguments: args });
    await call("os_code_navigate", { path: "consumer.ts", mode: "diagnostics" });
    const clean = await call("os_file_edit", { path: "producer.ts", target: "String(n)", replacement: "n.toString()" });
    assert.equal(clean.isError, false);
    assert.equal(clean.structuredContent.semanticDiagnostics, undefined);
    const broken = await call("os_file_edit", { path: "producer.ts", target: "n: number", replacement: "n: string" });
    assert.equal(broken.isError, false);
    assert.match(broken.structuredContent.sha256, /^[0-9a-f]{64}$/);
    assert.ok(broken.structuredContent.semanticDiagnostics.some(item => item.file === "consumer.ts" && item.code === "TS2345"));
    const fixed = await call("os_file_edit", { path: "producer.ts", target: "n: string", replacement: "n: number" });
    assert.equal(fixed.structuredContent.semanticDiagnostics, undefined);
    const [signature, body] = await Promise.all([
      call("os_file_edit", { path: "producer.ts", target: "n: number", replacement: "n: string" }),
      call("os_file_edit", { path: "producer.ts", target: "n.toString()", replacement: "String(n)" }),
    ]);
    assert.ok(signature.structuredContent.semanticDiagnostics.some(item => item.file === "consumer.ts" && item.code === "TS2345"));
    assert.equal(body.structuredContent.semanticDiagnostics, undefined);
    assert.notEqual(signature.structuredContent.sha256, body.structuredContent.sha256);
    const snapshot = await beforeEdit(root, path.join(root, "producer.ts"));
    await fs.writeFile(path.join(root, "producer.ts"), "export function format(n: boolean) { return String(n); }\n");
    const later = await editFilePrecision({ path: path.join(root, "producer.ts"), target: "n: boolean", replacement: "n: number" });
    assert.notEqual(snapshot.beforeSha256, later[PREVIOUS_FILE_SHA256]);
  } finally {
    await client.close();
    await server.close();
    sharedTsPool.clear();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("cold and non-TypeScript files do not initialize a TypeScript service for importer checks", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-cold-importers-"));
  try {
    await fs.writeFile(path.join(root, "tsconfig.json"), "{}");
    await fs.writeFile(path.join(root, "file.ts"), "export const n = 1;");
    assert.equal(await beforeEdit(root, path.join(root, "file.ts")), undefined);
    assert.equal(await beforeEdit(root, path.join(root, "notes.md")), undefined);
    assert.equal(sharedTsPool.peekProject(root), undefined);
  } finally { sharedTsPool.clear(); await fs.rm(root, { recursive: true, force: true }); }
});

test("operator diagnostics resolve projects outside the default workspace", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-owner-workspace-"));
  const project = await fs.mkdtemp(path.join(os.tmpdir(), "viper-owner-project-"));
  const server = createOsMcpServerInstance({ workspaceRoot: root, workspaceContext: { operator: true, workspace: { kind: "private" } } });
  const client = new Client({ name: "operator-fixture", version: "1" });
  try {
    await fs.writeFile(path.join(project, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ["*.ts"] }));
    const producer = path.join(project, "producer.ts");
    await fs.writeFile(producer, "export function format(n: number) { return String(n); }");
    await fs.writeFile(path.join(project, "consumer.ts"), 'import { format } from "./producer"; export const value = format(1);');
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    await client.callTool({ name: "os_code_navigate", arguments: { path: producer, mode: "diagnostics" } });
    const result = await client.callTool({ name: "os_file_edit", arguments: { path: producer, target: "n: number", replacement: "n: string" } });
    assert.equal(result.isError, false);
    assert.ok(result.structuredContent.semanticDiagnostics.some(item => item.file === "consumer.ts" && item.code === "TS2345"));
  } finally {
    await client.close();
    await server.close();
    sharedTsPool.clear();
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(project, { recursive: true, force: true });
  }
});
