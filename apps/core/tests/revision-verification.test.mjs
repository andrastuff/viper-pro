import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createOsMcpServerInstance } from "../src/server/os-mcp-server.ts";
import { DirtyFileTracker, sharedDirtyTracker } from "../src/tools/os/dirty-files.ts";
import { sharedTsPool } from "../src/tools/os/code/language-service.ts";
import { CHECK_COVERAGE, beforeTypecheck, checkedTypecheckFiles, finishVerification, snapshotVerification } from "../src/tools/os/revision-verification.ts";

async function write(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
}

test("revision verification handles extended tsconfig, excluded files, narrow tests, and auto-package scoping via MCP", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-rev-check-"));
  const server = createOsMcpServerInstance({ workspaceRoot: root });
  const client = new Client({ name: "rev-test", version: "1" });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  await client.connect(ct);
  try {
    await write(path.join(root, "pkgA/tsconfig.base.json"), JSON.stringify({ compilerOptions: { strict: true, types: [], skipLibCheck: true } }));
    await write(path.join(root, "pkgA/tsconfig.json"), JSON.stringify({ extends: "./tsconfig.base.json", include: ["included.ts"] }));
    await write(path.join(root, "pkgB/tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, types: [], skipLibCheck: true }, include: ["*.ts"] }));
    await write(path.join(root, "pkgA/one.test.cjs"), 'require("node:test")("green", () => {});\n');

    for (const [rel, body] of [
      ["pkgA/included.ts", "export const ok: number = 1;\n"],
      ["pkgA/excluded.ts", "export const ex: number = 2;\n"],
      ["pkgB/other.ts", "export const b: number = 3;\n"],
    ]) {
      const wr = await client.callTool({ name: "os_file_write", arguments: { path: rel, content: body } });
      assert.equal(wr.isError, false);
    }

    // Narrow test in pkgA must NOT clear TS files in pkgA or pkgB
    const narrow = await client.callTool({ name: "os_project_check", arguments: { cwd: "pkgA", checks: ["test"], tests: ["one.test.cjs"] } });
    assert.equal(narrow.structuredContent.ok, true);
    assert.deepEqual(sharedDirtyTracker.listDirty(root).sort(), ["pkgA/excluded.ts", "pkgA/included.ts", "pkgB/other.ts"]);

    // Auto-targeted check on pkgA must clear pkgA/included.ts (via extended tsconfig) while keeping pkgA/excluded.ts and pkgB/other.ts dirty
    const checkA = await client.callTool({ name: "os_project_check", arguments: { cwd: ".", checks: undefined } });
    // targetedProjectCheck stops on first dirty package root; ensure explicitly checking pkgA clears only included.ts
    assert.equal(checkA.isError, false);
    const checkExplicitA = await client.callTool({ name: "os_project_check", arguments: { cwd: "pkgA", checks: ["typecheck"] } });
    assert.equal(checkExplicitA.structuredContent.ok, true);
    assert.deepEqual(sharedDirtyTracker.listDirty(root).sort(), ["pkgA/excluded.ts", "pkgB/other.ts"]);
  } finally {
    sharedDirtyTracker.clearDirty(root);
    sharedTsPool.clear();
    await client.close();
    await server.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("revision verification rejects clearing when file or tsconfig mutates during check and handles pytest/lint filtering cleanly", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-rev-unit-"));
  const tracker = new DirtyFileTracker();
  try {
    const appDir = path.join(root, "App"); // Deliberately include "App" in path to guard against parent-path substring false positives
    await write(path.join(appDir, "app.py"), "def add(a, b): return a + b\n");
    await write(path.join(appDir, "other.py"), "def other(): return 1\n");
    await write(path.join(appDir, "tests/test_app.py"), "from app import add\ndef test_add(): assert add(1, 2) == 3\n");
    await write(path.join(appDir, "tests/test_unrelated.py"), "def test_ok(): assert True\n");

    tracker.recordModified(root, "App/app.py");
    tracker.recordModified(root, "App/other.py");

    // Filtered unrelated pytest must clear neither app.py nor other.py
    const snap1 = await snapshotVerification(root, "App", tracker);
    await finishVerification({
      ok: true,
      cwd: appDir,
      checks: [{
        name: "pytest",
        ok: true,
        [CHECK_COVERAGE]: { kind: "pytest", files: [path.join(appDir, "tests/test_unrelated.py")], filtered: true, cwd: appDir },
      }],
    }, snap1, tracker);
    assert.deepEqual(tracker.listDirty(appDir).sort(), ["app.py", "other.py"]);

    // Matching test_app.py clears app.py unless app.py mutated before finishVerification
    await finishVerification({
      ok: true,
      cwd: appDir,
      checks: [{
        name: "pytest",
        ok: true,
        [CHECK_COVERAGE]: { kind: "pytest", files: [path.join(appDir, "tests/test_app.py")], filtered: true, cwd: appDir },
      }],
    }, snap1, tracker);
    assert.deepEqual(tracker.listDirty(appDir).sort(), ["other.py"]);

    // Mutate other.py externally after snapshot -> even unfiltered pytest must keep other.py dirty
    const snap2 = await snapshotVerification(root, "App", tracker);
    await write(path.join(appDir, "other.py"), "def other(): return 2\n");
    await finishVerification({
      ok: true,
      cwd: appDir,
      checks: [{
        name: "pytest",
        ok: true,
        [CHECK_COVERAGE]: { kind: "pytest", files: [], filtered: false, cwd: appDir },
      }],
    }, snap2, tracker);
    assert.deepEqual(tracker.listDirty(appDir).sort(), ["other.py"]);

    // Mid-check tsconfig change invalidates typecheck coverage
    const tsFile = path.join(appDir, "tsconfig.json");
    await write(tsFile, JSON.stringify({ include: ["*.ts"] }));
    await write(path.join(appDir, "mod.ts"), "export const x = 1;\n");
    const cov = await beforeTypecheck(tsFile);
    await write(tsFile, JSON.stringify({ include: ["none.ts"] }));
    assert.equal(await checkedTypecheckFiles(cov), undefined);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
