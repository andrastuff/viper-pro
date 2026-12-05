import test from "node:test";
import assert from "node:assert/strict";
import { findShellPitfall, findShellReadBypass } from "../src/tools/os/shell-guard.ts";
import { checkToolLoop, resetToolLoopGuard } from "../src/tools/os/registry/loop-guard.ts";

test("P4 shell read-bypass guard blocks recursive listing and file-dump bypasses while allowing normal commands", () => {
  const gci = findShellReadBypass("cd D:\\repo; Get-ChildItem -Recurse -File -Include *.ts");
  assert.ok(gci);
  assert.match(gci.suggestion, /os_directory_list|os_grep/);

  const pyDump = findShellPitfall("win32", "powershell.exe", `cd D:\\repo; python -c "import sys; src=open('a.ts').read(); sys.stdout.write(src)"`);
  assert.ok(pyDump);
  assert.match(pyDump.suggestion, /os_file_read/);

  const catDump = findShellReadBypass("Get-Content apps/core/src/main.ts");
  assert.ok(catDump);
  assert.match(catDump.suggestion, /os_file_read/);

  // Legitimate commands must NOT be blocked
  assert.equal(findShellReadBypass("npm run build"), undefined);
  assert.equal(findShellReadBypass("git status --short"), undefined);
  assert.equal(findShellReadBypass(`python -c "import json; print(json.dumps({'ok': True}))"`), undefined);
  assert.equal(findShellReadBypass("Get-Content app.log | Select-String ERROR"), undefined);
  assert.equal(findShellReadBypass("python script.py"), undefined);
});

test("recursive listing is allowed only when its output is bounded", () => {
  // bounded: shallow depth, small head/tail, or a count
  assert.equal(findShellReadBypass("Get-ChildItem src -Recurse -Depth 2 -Directory"), undefined);
  assert.equal(findShellReadBypass("gci src -Recurse -Filter *.ts | Select-Object -First 20"), undefined);
  assert.equal(findShellReadBypass("Get-ChildItem -Recurse -File | Measure-Object"), undefined);
  assert.equal(findShellReadBypass("dir -Recurse | select -Last 50"), undefined);
  // unbounded: still blocked
  assert.ok(findShellReadBypass("Get-ChildItem -Recurse -Filter *.ts"));
  assert.ok(findShellReadBypass("Get-ChildItem -Recurse -Depth 8"));
  assert.ok(findShellReadBypass("gci -Recurse | Select-Object -First 5000"));
  assert.ok(findShellReadBypass("ls -Recurse | Where-Object Length -gt 0"));
  assert.match(findShellReadBypass("gci -Recurse").suggestion, /Select-Object -First N/);
  // not a listing: a folder that happens to be named dir/ls
  assert.equal(findShellReadBypass("Remove-Item build\\dir -Recurse -Force"), undefined);
  assert.equal(findShellReadBypass("Copy-Item ls -Destination out -Recurse"), undefined);
});

test("P2 loop guard blocks consecutive and alternating duplicate calls, and resets after mutating edits", () => {
  resetToolLoopGuard("test-scope");
  try {
    // Up to 2 consecutive identical calls are allowed (supports concurrent clients/subagents)
    checkToolLoop("test-scope", "os_shell_exec", { command: "npm test" });
    checkToolLoop("test-scope", "os_shell_exec", { command: "  npm   test " });
    // 3rd consecutive duplicate (with extra whitespace) is blocked
    assert.throws(
      () => checkToolLoop("test-scope", "os_shell_exec", { command: "npm test" }),
      /Duplicate tool call blocked/,
    );

    // Alternating A -> B -> A -> B -> A is blocked on 4th occurrence in window
    checkToolLoop("test-scope", "os_file_read", { path: "b.ts" });
    checkToolLoop("test-scope", "os_shell_exec", { command: "npm test" });
    checkToolLoop("test-scope", "os_file_read", { path: "b.ts" });
    assert.throws(
      () => checkToolLoop("test-scope", "os_shell_exec", { command: "npm test" }),
      /Duplicate tool call blocked/,
    );

    // Mutating tool clears history so re-running tests after an edit is allowed
    checkToolLoop("test-scope", "os_file_edit", { path: "a.ts" });
    checkToolLoop("test-scope", "os_shell_exec", { command: "npm test" });

    // Exempt polling tools are never blocked
    checkToolLoop("test-scope", "job_status", { id: "1" });
    checkToolLoop("test-scope", "job_status", { id: "1" });
    checkToolLoop("test-scope", "job_status", { id: "1" });
  } finally {
    resetToolLoopGuard("test-scope");
  }
});
