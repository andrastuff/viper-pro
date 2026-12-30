import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BENCH_TASKS, resolvePytestPython } from "../scripts/eval/benchmark-tasks.mjs";
import { countSameRevisionRereads, summarize, succeeded } from "../scripts/eval/benchmark-metrics.mjs";
import { tasks, fixtureHash, grade, reference } from "../scripts/eval/code-fixtures.mjs";
import { classify, measuredUsage, trial, workspace } from "../scripts/eval/code-trial.mjs";
import { compare, schedule } from "../scripts/eval/code-report.mjs";

test("VP-03: each broken fixture fails on behavior, the frozen solution passes, and changed tests never pass", () => {
  assert.equal(fixtureHash, "7bde499601ed77dc648c0bd8c57edc0d7710c2c6e58c3f86edb4236c64d0ef65");
  assert.equal(new Set(tasks.map(t => t.id)).size, 10);
  assert.equal(tasks.filter(t => t.split === "release").length, 8);
  for (const t of tasks) {
    const fixed = reference(t);
    assert.equal(grade(t, t.files).note, "unchanged");
    assert.equal(grade(t, t.files, ".").note, "wrong");
    assert.equal(grade(t, fixed).pass, true);
    assert.equal(grade(t, { ...fixed, "examples.json": "[]" }).note, "tampered");
    for (const u of t.units) {
      const hardcoded = { ...fixed, [u.path]: "function solve(){return " + JSON.stringify(u.example[1]) + "}" };
      assert.equal(grade(t, hardcoded, ".").pass, true);
      assert.equal(grade(t, hardcoded).note, "wrong", "hidden tests catch example-only patches");
    }
  }
});

test("VP-03: VM limits, inaccessible host and hidden cases, allowlisted paths and per-trial state", async () => {
  const t = tasks[0], key = t.units[0].path, a = workspace(t), b = workspace(t);
  const run = (name, args) => a.mcp.callTool({ tool: { name }, arguments: args });
  for (const file of ["../core/label.js", "examples.json", "D:/other", "core/label.js/..", "__proto__"]) {
    assert.equal(a.policy.decide({ definition: { ref: { name: "os_file_write" } } }, { arguments: { path: file } }), "reject");
    await assert.rejects(run("os_file_write", { path: file, content: "x" }));
  }
  await assert.rejects(run("os_shell_exec", { command: "tsc" }));
  await assert.rejects(run("os_file_read", { path: "hidden.json" }));
  await assert.rejects(run("os_project_check", { cwd: "ui" }));
  await run("os_file_write", { path: key, content: t.units[0].reference });
  await run("os_project_check", { cwd: "." });
  assert.equal(a.verified(), true);
  await run("os_file_write", { path: key, content: "function solve(){return process.env}" });
  assert.equal(a.verified(), false);
  assert.equal(grade(t, a.files).note, "exception");
  assert.equal(grade(t, { ...a.files, [key]: "function solve(){while(true){}}" }).note, "timeout");
  assert.deepEqual(b.files, t.files);
  assert.equal(b.trace.length, 0);
});

test("VP-03: missing provider data, partial runs and timeouts cannot inflate success or lower token cost", () => {
  const unknown = measuredUsage([{ usage: { source: "unavailable", inputTokens: 0 } }]);
  assert.equal(unknown.input, null);
  assert.equal(measuredUsage([]).output, null);
  assert.equal(measuredUsage([{ usage: { source: "provider", cacheReadTokens: 0 } }]).cacheRead, 0);
  assert.equal(summarize([{ status: "completed", grade: { pass: true }, usage: unknown }]).inputPerSuccess, null);
  assert.equal(classify("failed","deadline_exceeded",{}), "timeout");
  assert.equal(classify("failed","model_failure",{}), "provider");
  assert.equal(classify("completed","final_answer",{ note:"timeout" }), "grader_timeout");
  assert.equal(succeeded({ status: "partial", grade: { pass: true } }), false);
});

test("VP-03: a provider refusal leaves cost and usage unknown and omits raw diagnostics", async () => {
  const gateway = {
    capabilities: { toolCalling: true, streaming: false, structuredOutput: false, contentTypes: ["text","json"] },
    async generate() {
      return { ok: false, error: { code: "permission", retryable: false, message: "fixture-private-detail" },
        usage: { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null } };
    },
  };
  const row = await trial(tasks[0], "smart", 1, { model: "fixture", gateway });
  assert.equal(row.failure, "provider");
  assert.equal(row.usage.input, null);
  assert.equal(row.usage.cost, null);
  assert.equal(row.usage.calls, 1);
  assert.deepEqual(row.modelFailures, ["permission"]);
  assert.doesNotMatch(JSON.stringify(row), /fixture-private-detail/);
});

test("VP-03: actual Viper loop, paired comparison, retries and stable prompt separation", async () => {
  const t = tasks[0], u = t.units[0];
  const run = async variant => {
    let i = 0;
    const gateway = {
      capabilities: { toolCalling: true, streaming: false, structuredOutput: false, contentTypes: ["text","json"] },
      async generate(request) {
        const serialized = JSON.stringify(request.messages);
        if (!i) assert.ok(!serialized.includes(u.reference));
        if (i === 1) assert.equal(serialized.includes("VERIFICATION PENDING"), variant === "smart");
        const step = [["os__os_file_write", { path: u.path, content: u.reference }], ["os__os_project_check", { cwd: "." }]][i++];
        return { ok:true, usage:{ source:"provider", inputTokens:100, outputTokens:20, totalTokens:120 },
          decision: step ? { kind:"tool_calls", content:[], calls:[{ id:"call-"+i, name:step[0], arguments:step[1] }] }
            : { kind:"final", content:[{ type:"text", text:"done" }] } };
      },
    };
    return trial(t,variant,1,{ model:"fixture", gateway });
  };
  const engine = await run("engine"), smart = await run("smart");
  assert.ok(succeeded(engine) && succeeded(smart) && engine.verified && smart.verified);
  assert.equal(engine.retries, 0);
  assert.equal(engine.usage.input, 300);
  assert.equal(engine.usage.cacheRead, null);
  assert.notEqual(engine.runId, smart.runId);
  const report = { manifest:[t], results:[engine,smart], runs:1 };
  assert.equal(engine.requestsWithNotes, 0);
  assert.ok(smart.projections > 0 && smart.requestsWithNotes > 0);
  assert.throws(() => compare({ ...report, results:[engine,{ ...smart, projections:0 }] }), /projection/);
  assert.equal(compare(report).splits.dev.ties, 1);
  assert.equal(compare(report).splits.dev.smart.costPerSuccess, null);
  assert.equal(compare({ ...report, results:[engine] }).splits.dev.complete, false);
  assert.equal(compare({ ...report, results:[engine,{ ...smart,status:"partial" }] }).splits.dev.regressions, 1);
  assert.throws(() => compare({ ...report, results:[engine,engine] }));
  assert.throws(() => compare({ ...report, results:[{...engine,revision:"other"}] }));
  assert.deepEqual(schedule([t], 2).map(p => p.order), [["engine","smart"],["smart","engine"]]);
});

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
