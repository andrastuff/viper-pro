import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BENCH_TASKS, resolvePytestPython } from "../scripts/eval/benchmark-tasks.mjs";
import { countSameRevisionRereads, summarize, succeeded } from "../scripts/eval/benchmark-metrics.mjs";

test("python fixture isolates the agent's pytest temp directory, even in a path with spaces", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper bench "));
  try {
    const source = path.join(dir, "source");
    const fixture = path.join(dir, "fixture");
    await fs.mkdir(source);
    await fs.mkdir(fixture);
    for (const file of ["task.py", "test_task.py", "SPEC.md"]) await fs.writeFile(path.join(source, file), "fixture");
    await BENCH_TASKS.python.setup(fixture, source);
    const ini = await fs.readFile(path.join(fixture, "pytest.ini"), "utf8");
    assert.match(ini, /--basetemp=\.pytest-agent-tmp/);
    assert.match(ini, /-p no:cacheprovider/);
    assert.ok(BENCH_TASKS.python.prompt(fixture).includes(`--basetemp "${path.join(fixture, ".pytest-agent-tmp").replace(/\\/g, "/")}"`));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("fixture pass is not a successful run when the agent ended partial", () => {
  const usage = { calls: 1, input: 100, output: 5, cacheRead: 0, cacheWrite: 0 };
  const base = { grade: { pass: true }, usage, seconds: 1, toolCalls: 1, rereads: 0, prefixBreaks: 0 };
  const results = [{ ...base, status: "completed" }, { ...base, status: "partial" }];
  const summary = summarize(results);
  assert.equal(succeeded(results[0]), true);
  assert.equal(succeeded(results[1]), false);
  assert.equal(summary.passed, 1);
  assert.equal(summary.fixturePassed, 2);
  assert.deepEqual(summary.statuses, { completed: 1, partial: 1 });
  assert.equal(summary.inputPerSuccess, 200);
});

test("runner errors are not counted as zero-token measurements", () => {
  const base = { grade: { pass: true }, usage: { calls: 1, input: 100, output: 5, cacheRead: 0, cacheWrite: 0 },
    seconds: 1, toolCalls: 1, rereads: 0, prefixBreaks: 0 };
  const summary = summarize([{ ...base, status: "completed" }, { status: "error", grade: { pass: false } }]);
  assert.equal(summary.measuredRuns, 1);
  assert.equal(summary.input.median, 100);
  assert.equal(summary.inputPerSuccess, null);
  assert.equal(summarize([{ status: "error", grade: { pass: false } }]).input, null);
});

test("benchmark counts repeated file ranges separately from pagination and edits", () => {
  const first = { path: 'source.ts', sha256: 'original', startLine: 4, endLine: 5, content: 'source' };
  const result = fields => ({ content: [{ type: 'json', data: { ...first, ...fields } }] });
  const part = { startLine: 11, endLine: 11, truncated: true, nextRead: { startLine: 11, startColumn: 41 } };
  assert.equal(countSameRevisionRereads([
    result({}), result({ startLine: 6, endLine: 5 }), result({ startLine: 6, endLine: 8 }),
    result({ sha256: 'edited' }), result({}), result(part), result(part),
    result({ ...part, startColumn: 41, nextRead: { startLine: 11, startColumn: 81 } }),
    result({ ...part, nextRead: undefined }), result({ path: 'other.ts' }),
  ]), 2);
});

test("resolvePytestPython finds managed viper-bench python when global python lacks pytest", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-py-resolve-"));
  try {
    const sub = process.platform === "win32" ? path.join("Scripts", "python.exe") : path.join("bin", "python");
    const py = path.join(dir, ".viper", "python", "native", "viper-bench", "env1", sub);
    await fs.mkdir(path.dirname(py), { recursive: true });
    await fs.writeFile(py, "");
    const resolved = await resolvePytestPython(dir);
    assert.ok(resolved === "python" || resolved === py, `unexpected resolved python: ${resolved}`);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
