import test from "node:test";
import assert from "node:assert/strict";
import { collectRecoveredPitfalls, detectThrashing } from "../src/runtime/thrashing-guard.ts";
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
