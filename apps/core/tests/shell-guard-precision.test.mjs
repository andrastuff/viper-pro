import test from "node:test";
import assert from "node:assert/strict";
import { findShellReadBypass } from "../src/tools/os/shell-guard.ts";
import { shellHint, missingPathHint, timeoutHint } from "../src/tools/os/shell-hints.ts";

test("A1: recursive-listing text inside here-strings or quoted strings is not a listing", () => {
  const hereString = "$q = @'\nR=[('A. Get-ChildItem -Recurse diblokir', 1)]\nprint(R)\n'@; $q | .\\.venv\\Scripts\\python.exe -";
  assert.equal(findShellReadBypass(hereString), undefined);
  assert.equal(findShellReadBypass(`Write-Output "tip: do not run Get-ChildItem -Recurse here"`), undefined);
  assert.equal(findShellReadBypass(`git commit -m 'guard: block gci -Recurse without bounds'`), undefined);
  // Real listings keep being blocked, also when the path is quoted or the listing follows a here-string
  assert.ok(findShellReadBypass(`Get-ChildItem 'C:\\Program Files' -Recurse`));
  assert.ok(findShellReadBypass("$x = @'\nhello\n'@\nGet-ChildItem -Recurse -Filter *.log"));
  assert.ok(findShellReadBypass(`gci "D:\\data" -Recurse -Include *.ts`));
});

test("C: missing script path gets a cwd hint and an existing candidate when one is found", () => {
  const stderr = "Error: Cannot find module 'D:\\Development\\App\\viper-pro\\apps\\core\\output\\audit.mjs'";
  const exists = p => p.replace(/\\/g, "/") === "D:/Development/App/viper-pro/output/audit.mjs";
  const hint = missingPathHint(stderr, exists);
  assert.match(hint, /D:[\\/]Development[\\/]App[\\/]viper-pro[\\/]output[\\/]audit\.mjs/);
  assert.match(hint, /cwd|working directory/i);
  const enoent = "Error: ENOENT: no such file or directory, open 'D:\\repo\\apps\\core\\data\\x.json'";
  assert.match(missingPathHint(enoent, () => false), /does not exist/);
  assert.equal(missingPathHint("all good", () => true), undefined);
});

test("D: broken quoting through ssh into remote bash gets a stdin hint", () => {
  const cmd = "& 'C:\\laragon\\bin\\git\\usr\\bin\\ssh.exe' -o BatchMode=yes root@1.2.3.4 'grep -E ^(A|B) /etc/x'";
  const hint = shellHint("win32", 2, "bash: -c: line 1: syntax error near unexpected token `('", cmd);
  assert.match(hint ?? "", /bash -s|stdin|ssh-remote-exec/);
  assert.equal(shellHint("win32", 2, "bash: -c: line 1: syntax error near unexpected token `('", "bash -c 'x'"), undefined);
});

test("B: timeouts point to background jobs", () => {
  assert.match(timeoutHint(true) ?? "", /job_start/);
  assert.equal(timeoutHint(false), undefined);
});
