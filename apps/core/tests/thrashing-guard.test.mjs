import test from "node:test";
import assert from "node:assert/strict";
import { collectRecoveredPitfalls, detectThrashing, thrashingTimeline } from "../src/runtime/thrashing-guard.ts";
import { clearVerified, isVerificationCommand } from "../src/runtime/supersede.ts";

function step(index, name, args, logicalOk, text = "") {
  return {
    callIndex: index,
    msgIndex: index,
    call: { id: `tc-${index}`, name, arguments: args },
    result: { role: "tool", toolCallId: `tc-${index}`, content: text },
    text,
    logicalOk,
  };
}

test("timeline preserves every prefix alert and expires the oldest call after ten steps", () => {
  const steps = Array.from({ length: 12 }, (_, i) => step(i, "read", { path: String(i) }, true));
  steps[0] = step(0, "os__read", { path: "p", start: 1 }, true);
  steps[3] = step(3, "read", { start: 1, path: "p" }, true);
  steps[9] = step(9, "read", { path: "p", start: 1 }, true);
  const alerts = thrashingTimeline(steps);
  assert.deepEqual(alerts, steps.map((_, i) => detectThrashing(steps.slice(0, i + 1))));
  assert.match(alerts[9], /3x/);
  assert.equal(alerts[10], undefined);
  steps[3].call.arguments.path = "other";
  assert.equal(thrashingTimeline(steps)[9], undefined);
});

test("timeline ignores compacted arguments and preserves repeated failure priority", () => {
  const steps = Array.from({ length: 3 }, (_, i) => step(i, "read", { _compacted: true }, true));
  steps.push(step(3, "read", { path: "a" }, false), step(4, "read", { path: "a" }, false));
  const alerts = thrashingTimeline(steps);
  assert.deepEqual(alerts.slice(0, 4), Array(4).fill(undefined));
  assert.match(alerts[4], /2x failed/);
});

test("detectThrashing alerts on 3 consecutive shell failures even with different args and errors", () => {
  const steps = [
    step(1, "os_shell_exec", { command: "node -e 'a'" }, false, "SyntaxError: unexpected token"),
    step(2, "os_shell_exec", { command: "node -e 'b'" }, false, "ReferenceError: x is not defined"),
    step(3, "sandbox_exec", { command: "node -e 'c'" }, false, "ENOENT: no such file"),
  ];
  const alert = detectThrashing(steps);
  assert.ok(alert && alert.includes("failed 3x in a row"));
});

test("detectThrashing does not alert when an edit or success breaks the shell failure streak", () => {
  const withEdit = [
    step(1, "os_shell_exec", { command: "npm test -- a" }, false, "fail 1"),
    step(2, "os_file_edit", { path: "a.ts" }, true, "ok"),
    step(3, "os_shell_exec", { command: "npm test -- b" }, false, "fail 2"),
  ];
  assert.equal(detectThrashing(withEdit), undefined);

  const withSuccess = [
    step(1, "os_shell_exec", { command: "cmd1" }, false, "fail 1"),
    step(2, "os_shell_exec", { command: "cmd2" }, true, "ok"),
    step(3, "os_shell_exec", { command: "cmd3" }, false, "fail 2"),
  ];
  assert.equal(detectThrashing(withSuccess), undefined);
});

test("MCP-prefixed os__* tool names work uniformly in thrashing guard, pitfall collection, and supersede verification", () => {
  const thrashed = [
    step(1, "os__os_file_edit", { path: "src/a.ts", oldText: "1" }, true, "ok"),
    step(2, "os__os_project_check", { path: "a" }, false, "TS2322"),
    step(3, "os__os_file_edit", { path: "src/a.ts", oldText: "2" }, true, "ok"),
    step(4, "os__os_project_check", { path: "b" }, false, "TS2322"),
    step(5, "os__os_file_edit", { path: "src/a.ts", oldText: "3" }, true, "ok"),
  ];
  assert.match(detectThrashing(thrashed) ?? "", /edited 3x while verification failed 2x/);

  const pitfalls = collectRecoveredPitfalls([
    step(1, "os__os_shell_exec", { command: "bad" }, false, "Unexpected token"),
    step(2, "os__os_file_edit", { path: "src/a.ts" }, true, "edit breaks shell-only blame"),
    step(3, "os__os_shell_exec", { command: "good" }, true, "ok"),
    step(4, "os__os_grep", { query: "foo" }, false, "bad regex"),
    step(5, "os__os_project_check", {}, true, "ignore check"),
    step(6, "os__os_grep", { query: "bar" }, true, "ok"),
  ]);
  assert.equal(pitfalls.length, 1);
  assert.equal(pitfalls[0].tool, "os_grep");

  const dirty = new Set(["src/a.ts"]);
  const checkStep = step(7, "os__os_project_check", {}, true, "ok");
  assert.equal(isVerificationCommand(checkStep), true);
  clearVerified(dirty, checkStep);
  assert.equal(dirty.size, 0);
});
