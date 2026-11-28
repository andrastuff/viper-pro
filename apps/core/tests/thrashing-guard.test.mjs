import test from "node:test";
import assert from "node:assert/strict";
import { detectThrashing } from "../src/runtime/thrashing-guard.ts";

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
  assert.ok(alert && alert.includes("3x berturut-turut"));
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
