import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { inWorkSlice } from "../src/tools/os/work-slice.ts";
import { spawnShell } from "../src/tools/os/shell-runner.ts";

const SLICE = "viper-test-work.slice";
const scopes = existsSync("/usr/bin/systemd-run")
  && spawnSync("/usr/bin/systemd-run", ["--scope", "--quiet", "--collect", `--slice=${SLICE}`, "--", "/bin/true"]).status === 0;

async function withSlice(value, body) {
  const before = process.env.VIPER_WORK_SLICE;
  if (value === undefined) delete process.env.VIPER_WORK_SLICE; else process.env.VIPER_WORK_SLICE = value;
  try { return await body(); }
  finally { if (before === undefined) delete process.env.VIPER_WORK_SLICE; else process.env.VIPER_WORK_SLICE = before; }
}
const bash = (command, options = {}) => spawnShell("/bin/bash", ["-c", command], command, { cwd: "/tmp", ...options });

test("without the setting a child is started as before", () => withSlice(undefined, () => {
  assert.deepEqual(inWorkSlice("bash", ["-c", "x"]), { binary: "bash", args: ["-c", "x"] });
}));

test("an unusable slice falls back to a normal child", () => withSlice("a--b.slice", () => {
  assert.deepEqual(inWorkSlice("bash", ["-c", "x"]), { binary: "bash", args: ["-c", "x"] });
}));

test("a command runs in the slice with cwd, output, exit code and special characters intact", { skip: !scopes }, () => withSlice(SLICE, async () => {
  const result = await bash("cat /proc/self/cgroup; pwd; echo '$HOME %n \"q\"'; echo err >&2; exit 7");
  assert.match(result.stdout, /viper-test-work\.slice\/run-.*\.scope/);
  assert.match(result.stdout, /\/tmp\n\$HOME %n "q"/);
  assert.equal(result.stderr.trim(), "err");
  assert.equal(result.exitCode, 7);
}));

test("a timeout still stops the whole process tree in the slice", { skip: !scopes }, () => withSlice(SLICE, async () => {
  const result = await bash("sleep 300 & echo $!; wait", { timeoutMs: 700 });
  assert.equal(result.timedOut, true);
  const pid = Number(result.stdout.trim());
  assert.ok(pid > 1);
  await new Promise(resolve => setTimeout(resolve, 200));
  const state = existsSync(`/proc/${pid}/stat`) ? readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1][0] : "gone";
  assert.ok(["gone", "Z"].includes(state), `child ${pid} is still ${state}`);
}));
