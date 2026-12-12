import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { MAX_MCP_DISPLAY_CEILING_BYTES, MAX_MCP_RESULT_BYTES, boundMcpResult, resolveMcpResultLimit } from "../src/server/mcp-output.js";
import { parseAppConfig } from "../src/config/env.js";
import { CORE_PINNED_TOOLS } from "../src/config/core-tools.js";
import { findShellPitfall, rewritePowerShellAndChain, splitTopLevelAndChain } from "../src/tools/os/shell-guard.js";
import { executeShell } from "../src/tools/os/shell.js";
import { shellHint } from "../src/tools/os/shell-hints.js";
import { writeFileAtomic, editFilePrecision } from "../src/tools/os/files/write.js";

test("boundMcpResult caps large payloads to 12 KB with head+tail and saves overflow file", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-mcp-cap-"));
  try {
    const small = await boundMcpResult({ ok: true, msg: "hello" }, root);
    assert.deepEqual(small, { ok: true, msg: "hello" });

    const withinStandardLimit = { content: "known record\n".repeat(600) };
    assert.equal(await boundMcpResult(withinStandardLimit, root), withinStandardLimit);

    const bigText = `START_MARK_${"x".repeat(20_000)}_END_MARK`;
    const capped = await boundMcpResult({ stdout: bigText }, root);
    assert.equal(capped.truncated, true);
    assert.ok(Number(capped.totalBytes) > MAX_MCP_RESULT_BYTES);
    assert.match(String(capped.partialText), /START_MARK_/);
    assert.match(String(capped.partialText), /_END_MARK/);
    assert.match(String(capped.partialText), /bytes omitted/);
    assert.ok(typeof capped.fullOutputPath === "string");
    const saved = await fs.readFile(path.resolve(root, String(capped.fullOutputPath)), "utf8");
    assert.match(saved, /START_MARK_/);
    assert.match(saved, /_END_MARK/);

    const escaped = { stdout: `ESCAPED_START${'é🙂\n"\\'.repeat(5000)}ESCAPED_END` };
    const escapedPreview = await boundMcpResult(escaped, root);
    assert.ok(Buffer.byteLength(JSON.stringify(escapedPreview), "utf8") <= MAX_MCP_RESULT_BYTES);
    assert.match(String(escapedPreview.partialText), /ESCAPED_START.*ESCAPED_END/s);
    assert.doesNotMatch(String(escapedPreview.partialText), /\uFFFD/);
    const archived = await fs.readFile(path.resolve(root, String(escapedPreview.fullOutputPath)), "utf8");
    assert.deepEqual(JSON.parse(archived), escaped);

    assert.equal(resolveMcpResultLimit("os_file_read"), 20_480);
    assert.equal(resolveMcpResultLimit("os_file_read", { maxBytes: 14_000 }), 18_096);
    assert.equal(resolveMcpResultLimit("os_file_read", { maxBytes: 64_000 }), MAX_MCP_DISPLAY_CEILING_BYTES);
    const lines = Array.from({ length: 400 }, (_, i) => `${i + 1}| line ${i + 1} `.padEnd(90, "a")).join("\n");
    const largeChunk = { path: "audit.txt", startLine: 1, endLine: 400, totalLines: 400, truncated: false, sizeBytes: lines.length, content: lines };
    const defaultChunk = await boundMcpResult(largeChunk, root, resolveMcpResultLimit("os_file_read"));
    const cleanCut = await boundMcpResult(largeChunk, root, 18_096);
    assert.ok(Buffer.byteLength(JSON.stringify(defaultChunk)) <= resolveMcpResultLimit("os_file_read"));
    assert.ok(Number(defaultChunk.endLine) > Number(cleanCut.endLine));
    assert.equal(defaultChunk.nextStartLine, Number(defaultChunk.endLine) + 1);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(root, String(defaultChunk.fullOutputPath)), "utf8")), largeChunk);
    assert.equal(cleanCut.truncated, true);
    assert.equal(cleanCut.nextStartLine, Number(cleanCut.endLine) + 1);
    assert.ok(Number(cleanCut.endLine) > 100 && Number(cleanCut.endLine) < 400);
    assert.match(String(cleanCut.warning), new RegExp(`startLine=${cleanCut.nextStartLine}`));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("parseAppConfig activates lazy tool discovery by default and honors explicit override", () => {
  const base = { VIPER_CURSOR_SECRET: "ab".repeat(32) };
  const def = parseAppConfig(base);
  assert.equal(def.toolDiscovery.mode, "on");
  for (const pinned of CORE_PINNED_TOOLS) {
    assert.ok(def.toolDiscovery.pinned.includes(pinned));
  }
  const overridden = parseAppConfig({ ...base, VIPER_TOOL_DISCOVERY_MODE: "auto" });
  assert.equal(overridden.toolDiscovery.mode, "auto");
});

test("shell guard blocks unquoted && on powershell.exe while allowing quoted strings and executeShell reports active shell", async () => {
  const hit = findShellPitfall("win32", "powershell.exe", "npm run build && npm test");
  assert.ok(hit);
  assert.match(hit.stderr, /PowerShell 5\.1/);
  assert.match(hit.suggestion, /LASTEXITCODE/);

  assert.equal(findShellPitfall("win32", "powershell.exe", 'echo "a && b"'), undefined);
  assert.equal(findShellPitfall("win32", "pwsh.exe", "echo a && echo b"), undefined);
  assert.equal(findShellPitfall("linux", "/bin/bash", "echo a && echo b"), undefined);

  assert.deepEqual(splitTopLevelAndChain("git add . && git commit -m 'a && b' && git push"), ["git add .", "git commit -m 'a && b'", "git push"]);
  assert.equal(splitTopLevelAndChain("a && b || c"), undefined, "mixed || is never guessed");
  assert.equal(splitTopLevelAndChain("if ($x) { a && b }"), undefined, "&& inside a block is never guessed");
  assert.equal(splitTopLevelAndChain("echo a"), undefined);
  const rewritten = rewritePowerShellAndChain("win32", "powershell.exe", "npm run build && npm test");
  assert.match(rewritten, /npm run build\nif \(\$LASTEXITCODE\)[\s\S]*npm test/);
  assert.doesNotMatch(rewritten, /if \(-not \$\?\)/, "native stderr must not decide the chain");
  assert.equal(rewritePowerShellAndChain("win32", "pwsh.exe", "a && b"), undefined);
  assert.equal(rewritePowerShellAndChain("linux", "/bin/bash", "a && b"), undefined);
  if (process.platform === "win32") {
    const chained = await executeShell("node -e \"console.log('one')\" && node -e \"console.log('two')\"");
    if (chained.shell?.toLowerCase().endsWith("powershell.exe")) {
      assert.equal(chained.exitCode, 0); assert.match(chained.stdout, /one[\s\S]*two/); assert.match(chained.suggestion ?? "", /stop-on-failure/);
      const stopped = await executeShell("node -e \"process.exit(3)\" && node -e \"console.log('never')\"");
      assert.equal(stopped.exitCode, 3); assert.doesNotMatch(stopped.stdout, /never/);
      // native stderr on exit 0 (git fetch progress) continues the chain
      const noisy = await executeShell("node -e \"console.error('progress'); process.exit(0)\" && node -e \"console.log('after')\"");
      assert.equal(noisy.exitCode, 0); assert.match(noisy.stdout, /after/);
      // a failing cmdlet still stops it
      const cmdlet = await executeShell("Get-Item .\\viper-no-such-file-xyz && node -e \"console.log('never')\"");
      assert.notEqual(cmdlet.exitCode, 0); assert.doesNotMatch(cmdlet.stdout, /never/);
      // the read/listing guard also covers && chains (it used to be skipped by the rewrite path)
      const listing = await executeShell("cd src && Get-ChildItem -Recurse");
      assert.match(listing.stderr, /Recursive directory listing/i); assert.equal(listing.stdout, "");
      const reading = await executeShell("cd src && cat package.json");
      assert.match(reading.suggestion ?? reading.stderr, /os_file_read/);
    }
  }

  assert.match(shellHint("win32", 1, "head : The term 'head' is not recognized") ?? "", /os_file_read/);

  const res = await executeShell("node -e \"console.log('ok')\"");
  assert.equal(res.exitCode, 0);
  assert.ok(typeof res.shell === "string" && res.shell.length > 0);
  if (res.shell.toLowerCase().endsWith("powershell.exe")) {
    // Plain && chains are now rewritten and run; a mixed && / || chain is still rejected without spawning.
    const blocked = await executeShell("echo one && echo two || echo three");
    assert.equal(blocked.exitCode, 2);
    assert.equal(blocked.durationMs, 0);
    assert.match(blocked.suggestion ?? "", /LASTEXITCODE/);
  }
});

test("pre-write syntax check rejects invalid TS and JSON without altering files on disk", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-syntax-"));
  try {
    const newTs = path.join(root, "broken.ts");
    await assert.rejects(writeFileAtomic({ path: newTs, content: "export function oops( {", overwrite: true }), /Syntax check failed/);
    await assert.rejects(fs.stat(newTs));

    const tsFile = path.join(root, "valid.ts");
    const originalTs = "export const count = 1;\n";
    await writeFileAtomic({ path: tsFile, content: originalTs, overwrite: true });
    await assert.rejects(
      editFilePrecision({ path: tsFile, target: "1", replacement: "{ broken" }),
      /Syntax check failed/,
    );
    assert.equal(await fs.readFile(tsFile, "utf8"), originalTs);

    const jsonFile = path.join(root, "data.json");
    await assert.rejects(writeFileAtomic({ path: jsonFile, content: "{ invalid json", overwrite: true }), /invalid JSON/);
    const tsconfigFile = path.join(root, "tsconfig.json");
    await writeFileAtomic({ path: tsconfigFile, content: "{ /* jsonc comment */ \"compilerOptions\": {} }", overwrite: true });
    assert.match(await fs.readFile(tsconfigFile, "utf8"), /compilerOptions/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
