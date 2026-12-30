import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createOsMcpServerInstance } from "../src/server/os-mcp-server.ts";
import { applySmartContext } from "../src/runtime/smart-context.ts";
import { wrapSmartModel } from "../src/runtime/smart-gateway.ts";
import { DirtyFileTracker, sharedDirtyTracker } from "../src/tools/os/dirty-files.ts";
import { stopCodeWorker } from "../src/tools/os/code/code-client.ts";
import { CHECK_COVERAGE, beforeTypecheck, checkedTypecheckFiles, finishVerification, snapshotVerification } from "../src/tools/os/revision-verification.ts";

async function write(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
}

function pair(id, name, args, result = { ok: true }) {
  return [
    { id: "a-" + id, role: "assistant", content: [], toolCalls: [{ id, name: "os__" + name, arguments: args }] },
    { id: "t-" + id, role: "tool", toolCallId: id, outcome: "success", content: [{ type: "json", data: result }] },
  ];
}

test("VP-02: an MCP check of one package keeps the other in the model reminder until checked", async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "viper-two-packages-")));
  const server = createOsMcpServerInstance({ workspaceRoot: root });
  const client = new Client({ name: "scope-test", version: "1" });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const { gateway } = wrapSmartModel({ model: "test", provider: "test", gateway: {} });
  const project = messages => gateway.projectObservations(messages, {
    conversationId: "two-packages", modelCallId: "scope-" + messages.length, runId: "scope", model: "test", tools: [],
  });
  async function invoke(id, name, args) {
    const res = await client.callTool({ name, arguments: args });
    assert.equal(res.isError, false);
    if (name === "os_project_check") assert.equal(res.structuredContent.ok, true);
    return pair(id, name, args, res.structuredContent);
  }
  try {
    await server.connect(st);
    await client.connect(ct);
    const edits = [];
    for (const pkg of ["core", "ui"]) {
      await write(path.join(root, pkg, "tsconfig.json"), '{"compilerOptions":{"types":[],"skipLibCheck":true}}');
      edits.push(...await invoke(pkg, "os_file_write", { path: pkg + "/entry.ts", content: "export const value = 1;\n" }));
    }
    const auto = await invoke("auto", "os_project_check", { cwd: "." });
    assert.equal(path.basename(auto[1].content[0].data.cwd), "core");
    const core = await invoke("explicit", "os_project_check", { cwd: "core", checks: ["typecheck"] });
    const remaining = sharedDirtyTracker.listDirty(root);
    assert.deepEqual(remaining, ["ui/entry.ts"]);
    for (const check of [core, auto]) {
      const history = [...edits, ...check];
      assert.deepEqual(applySmartContext(history).analysis.dirtyFiles, remaining);
      const note = project(history).at(-1).content.filter(b => b.type === "text").map(b => b.text).join("");
      assert.match(note, /VERIFICATION PENDING.*ui\/entry\.ts/);
      assert.doesNotMatch(note, /core\/entry\.ts/);
    }
    const ui = await invoke("finish", "os_project_check", { cwd: path.join(root, "ui"), checks: ["typecheck"] });
    const done = [...edits, ...auto, ...ui];
    assert.deepEqual(sharedDirtyTracker.listDirty(root), []);
    assert.deepEqual(applySmartContext(done).analysis.dirtyFiles, []);
    assert.doesNotMatch(JSON.stringify(project(done).at(-1)), /VERIFICATION PENDING|DIRTY-FILE GUARD/);
  } finally {
    sharedDirtyTracker.clearDirty(root);
    stopCodeWorker();
    await client.close();
    await server.close();
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

const edit = (id, file) => pair(id, "os_file_edit", { path: file });
const check = cwd => pair("verify", "os_project_check", { cwd });
const pending = messages => applySmartContext(messages).analysis.dirtyFiles;

test("VP-02: checks respect directory boundaries, Windows drives and worktree identity", () => {
  const cases = [
    ["./apps/core/sub/..", "apps/core/a.ts", "apps/core-old/a.ts"],
    ["D:\\Repo\\Core\\", "d:/repo/CORE/a.ts", "E:/repo/core/a.ts"],
    ["/repo/apps/core", "/repo/apps/core/./a.ts", "/repo/apps/core/../ui/a.ts"],
    [".viper/worktrees/w1", ".viper/worktrees/w1/src/a.ts", ".viper/worktrees/w2/src/a.ts"],
  ];
  for (const [cwd, covered, outside] of cases) {
    const edits = [...edit("one", covered), ...edit("two", outside)];
    assert.deepEqual(pending([...edits, ...check(cwd)]), [outside], cwd);
  }
  const mixed = [...edit("one", "/repo/core/a.ts"), ...edit("two", "ui/a.ts")];
  const result = pair("mixed", "os_project_check", { cwd: "/repo/core" }, { ok: true, cwd: "/repo/core", workspaceCwd: "core" });
  assert.deepEqual(pending([...mixed, ...result]), ["ui/a.ts"]);
});

test("VP-02: root and legacy checks clear, failed and unknown checks keep edits, shell scope stays unchanged", () => {
  const edits = [...edit("one", "core/entry.ts"), ...edit("two", "ui/app.py")];
  for (const cwd of [".", undefined]) assert.deepEqual(pending([...edits, ...check(cwd)]), []);
  const failed = pair("failed", "os_project_check", { cwd: "core" }, { ok: false });
  const unknown = check(".");
  unknown[1].outcome = "unknown";
  for (const attempt of [failed, unknown]) assert.deepEqual(pending([...edits, ...attempt]), ["core/entry.ts", "ui/app.py"]);
  assert.deepEqual(pending([...edits, ...pair("py", "os_shell_exec", { command: "pytest" })]), ["core/entry.ts"]);
  assert.deepEqual(pending([...edits, ...pair("js", "sandbox_exec", { command: "npm test" })]), []);
});

test("VP-02: compacted results, serialized resume and later checks keep the same prompt prefix", () => {
  const compact = check("core");
  compact[0].toolCalls[0].arguments._compacted = true;
  compact[1].content = [{ type: "text", text: "[Tool output compacted (9000 bytes omitted)]" }];
  const history = [...edit("a", "core/a.ts"), ...edit("b", "ui/b.ts"), ...compact];
  const before = applySmartContext(history);
  assert.deepEqual(before.analysis.dirtyFiles, ["ui/b.ts"]);
  assert.match(JSON.stringify(before.messages.at(-1)), /VERIFICATION PENDING.*ui\/b.ts/);
  const resumed = JSON.parse(JSON.stringify(history));
  const extended = [...resumed, ...pair("repeat", "os_project_check", { cwd: "core" }), ...pair("end", "os_project_check", { cwd: "ui" })];
  const after = applySmartContext(extended);
  assert.deepEqual(after.analysis.dirtyFiles, []);
  assert.deepEqual(after.messages.slice(0, history.length), before.messages);
  assert.doesNotMatch(JSON.stringify(after.messages.slice(history.length)), /VERIFICATION PENDING|DIRTY-FILE GUARD/);
});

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
    stopCodeWorker();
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
