import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { publishManifest } from "../src/python/manifest.ts";
import { resolvePytestPython } from "../scripts/eval/benchmark-tasks.mjs";
import { projectCheck } from "../src/tools/os/project-check.ts";
import { resolveTargetedChecks } from "../src/tools/os/targeted-check.ts";
import { findManagedPytestFallback, resolvePrimaryPython, venvPythonPath } from "../src/tools/os/python-resolve.ts";
import { startOsMcpHttpServer } from "../src/server/os-mcp-server.ts";

async function createManagedFakeEnv(catalogDir, project, resolved, generation = "11111111-1111-4111-8111-111111111111", createdAt = Date.now()) {
  const projDir = path.join(catalogDir, project);
  const genDir = path.join(projDir, generation);
  await fs.mkdir(genDir, { recursive: true });
  const realPy = await resolvePytestPython();
  const exe = venvPythonPath(genDir);
  await fs.mkdir(path.dirname(exe), { recursive: true });
  if (process.platform === "win32" && path.isAbsolute(realPy)) {
    await fs.copyFile(realPy, exe).catch(() => fs.writeFile(exe, "stub"));
  } else {
    await fs.writeFile(exe, "#!/bin/sh\n");
  }
  await publishManifest(projDir, {
    version: 1,
    project,
    generation,
    backend: "native",
    identity: "id-1",
    pythonVersion: "3.13",
    requested: resolved.map(r => r.split("==")[0]),
    resolved,
    createdAt,
  });
  return { projDir, genDir, exe };
}

test("resolvePrimaryPython prioritizes explicit pythonProject, project .venv, slug match, never Viper internal .venv", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-pyres-"));
  try {
    const appInternalVenv = venvPythonPath(path.join(root, ".venv"));
    await fs.mkdir(path.dirname(appInternalVenv), { recursive: true });
    await fs.writeFile(appInternalVenv, "internal");

    const catalog = path.join(root, ".viper", "python", "native");
    await createManagedFakeEnv(catalog, "demo-proj", ["pytest==9.0.0"], "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", 100);
    await createManagedFakeEnv(catalog, "explicit-proj", ["pytest==9.0.0"], "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", 200);

    const cwdNoVenv = path.join(root, "projects", "demo-proj");
    await fs.mkdir(cwdNoVenv, { recursive: true });

    const bySlug = await resolvePrimaryPython({ cwd: cwdNoVenv, workspaceRoot: root });
    assert.equal(bySlug.source, "managed");
    assert.equal(bySlug.project, "demo-proj");

    const byExplicit = await resolvePrimaryPython({ cwd: cwdNoVenv, pythonProject: "explicit-proj", workspaceRoot: root });
    assert.equal(byExplicit.source, "managed");
    assert.equal(byExplicit.project, "explicit-proj");

    const cwdWithLocal = path.join(root, "custom-proj");
    const localPy = venvPythonPath(path.join(cwdWithLocal, ".venv"));
    await fs.mkdir(path.dirname(localPy), { recursive: true });
    await fs.writeFile(localPy, "local");
    const byLocal = await resolvePrimaryPython({ cwd: cwdWithLocal, workspaceRoot: root });
    assert.equal(byLocal.source, "project_venv");
    assert.equal(byLocal.python, localPy);

    // Tampered manifest revision must be rejected cleanly
    const tampered = path.join(catalog, "demo-proj", "current.json");
    const raw = JSON.parse(await fs.readFile(tampered, "utf8"));
    raw.revision = "0".repeat(64);
    await fs.writeFile(tampered, JSON.stringify(raw));
    const afterTamper = await resolvePrimaryPython({ cwd: cwdNoVenv, workspaceRoot: root });
    assert.equal(afterTamper.source, "system");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("findManagedPytestFallback picks newest validated pytest env and excludes non-pytest or app .venv", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-pyfb-"));
  try {
    const catalog = path.join(root, ".viper", "python", "native");
    await createManagedFakeEnv(catalog, "no-pytest", ["requests==2.32.0"], "11111111-1111-4111-8111-111111111111", 500);
    await createManagedFakeEnv(catalog, "older-pytest", ["pytest==8.0.0"], "22222222-2222-4222-8222-222222222222", 100);
    await createManagedFakeEnv(catalog, "newer-pytest", ["pytest==9.0.0"], "33333333-3333-4333-8333-333333333333", 300);

    const picked = await findManagedPytestFallback({ cwd: path.join(root, "work"), workspaceRoot: root });
    assert.ok(picked);
    assert.equal(picked.source, "managed");
    assert.equal(picked.project, "newer-pytest");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("resolveTargetedChecks targets pytest automatically when Python files are dirty without tsconfig", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-pyplan-"));
  try {
    await fs.writeFile(path.join(root, "task.py"), "def add(a, b): return a + b\n");
    await fs.writeFile(path.join(root, "test_task.py"), "def test_add(): pass\n");
    const plan = await resolveTargetedChecks(root, ["task.py"]);
    assert.deepEqual(plan.checks, ["pytest"]);
    assert.deepEqual(plan.tests, ["test_task.py"]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("projectCheck runs pytest using managed viper-bench Python env when available", async () => {
  const realPy = await resolvePytestPython();
  if (!path.isAbsolute(realPy)) return;
  const catalog = path.resolve("../../.viper/python/native");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-pyexec-"));
  try {
    await fs.writeFile(path.join(dir, "pytest.ini"), "[pytest]\naddopts = --basetemp=.pytest-agent-tmp -p no:cacheprovider\n");
    await fs.writeFile(path.join(dir, "calc.py"), "def double(x): return x * 2\n");
    await fs.writeFile(path.join(dir, "test_calc.py"), "from calc import double\ndef test_double(): assert double(3) == 6\n");
    const res = await projectCheck({ cwd: dir, checks: ["pytest"], pythonCatalogDir: catalog });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.checks[0].name, "pytest");
    assert.equal(res.checks[0].ok, true);
    assert.equal(res.checks[0].summary.passed, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("MCP os_project_check returns isError=false on diagnostic findings and isError=true on skipped/missing setup", async () => {
  const workspace = await fs.mkdtemp(path.resolve("artifacts/mcp-chk-"));
  const host = await startOsMcpHttpServer(0, "127.0.0.1", { workspaceRoot: workspace });
  const client = new Client({ name: "chk-diag", version: "1" });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(host.url), {
      requestInit: { headers: { authorization: "Bearer " + host.accessToken } },
    }));

    const missingTs = await client.callTool({ name: "os_project_check", arguments: { cwd: ".", checks: ["typecheck"] } });
    assert.equal(missingTs.isError, true, "unrunnable skipped check remains a tool failure");

    await fs.writeFile(path.join(workspace, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, skipLibCheck: true, types: [] }, include: ["*.ts"] }));
    await fs.writeFile(path.join(workspace, "bad.ts"), "export const x: number = 'oops';\n");
    const diagRun = await client.callTool({ name: "os_project_check", arguments: { cwd: ".", checks: ["typecheck"] } });
    assert.equal(diagRun.isError, false, `completed check reporting TS errors must not trigger tool_failures: ${JSON.stringify(diagRun)}`);
    assert.equal(diagRun.structuredContent.ok, false);
    assert.equal(diagRun.structuredContent.checks[0].diagnostics[0].code, "TS2322");

    const incomplete = await client.callTool({ name: "os_project_check", arguments: { cwd: ".", checks: ["typecheck", "test"] } });
    assert.equal(incomplete.isError, true, "an unrun check is still a failure alongside verified findings");

    await client.callTool({ name: "os_file_write", arguments: { path: "bad.ts", content: "export const x: number = 1;\n", overwrite: true } });
    const cleanRun = await client.callTool({ name: "os_project_check", arguments: { cwd: ".", checks: ["typecheck"] } });
    assert.equal(cleanRun.isError, false);
    assert.equal(cleanRun.structuredContent.ok, true);
  } finally {
    await client.close().catch(() => {});
    await host.close();
    await fs.rm(workspace, { recursive: true, force: true });
  }
});
