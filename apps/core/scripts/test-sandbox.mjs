import assert from "node:assert/strict";
import path from "node:path";
import { AdaptiveSandboxRunner } from "../dist/sandbox/adaptive-runner.js";

async function runTests() {
  console.log("=== Testing Phase 4: Containerized & Adaptive Dual-Engine Sandbox ===");

  const workspaceRoot = path.resolve(".");
  const sandbox = new AdaptiveSandboxRunner(workspaceRoot);

  // 1. Status inspection
  console.log("[1/5] Testing Sandbox Status & Detection...");
  const status = await sandbox.getStatus();
  console.log(`   -> Active Engine: ${status.activeEngine}`);
  console.log(`   -> Docker Available: ${status.dockerAvailable}`);
  console.log(`   -> Docker Daemon Running: ${status.dockerDaemonRunning}`);
  console.log(`   -> Workspace Root: ${status.workspaceRoot}`);
  assert.equal(status.workspaceRoot, workspaceRoot);
  assert(["docker", "native"].includes(status.activeEngine));

  // 2. Normal execution in Adaptive/Native mode
  console.log("[2/5] Testing Sandbox Command Execution (Adaptive Fallback)...");
  const isWindows = process.platform === "win32";
  const testCmd = isWindows ? 'Write-Output "Viper Sandbox OK"' : 'echo "Viper Sandbox OK"';

  const res = await sandbox.execute({
    command: testCmd,
    timeoutMs: 15000,
  });

  assert.equal(res.exitCode, 0, `Command failed with code ${res.exitCode}: ${res.stderr}`);
  assert(res.stdout.includes("Viper Sandbox OK"), `Expected stdout to contain 'Viper Sandbox OK', got: ${res.stdout}`);
  assert.equal(res.sandboxed, res.engine === "docker");
  console.log(`   -> Execution completed in ${res.durationMs}ms using [${res.engine}] engine.`);

  // 3. Workspace Path Containment Guard
  console.log("[3/5] Testing Workspace Path Containment (Directory Traversal Guard)...");
  await assert.rejects(
    async () => {
      await sandbox.execute({
        command: testCmd,
        cwd: isWindows ? "C:\\Windows\\System32" : "/etc",
      });
    },
    /Path is outside the configured workspace/,
  );
  console.log("   -> Correctly blocked execution outside workspace boundary.");

  // 4. Timeout Cancellation Handling
  console.log("[4/5] Testing Sandbox Timeout Cancellation...");
  const sleepCmd = isWindows ? "Start-Sleep -Seconds 5" : "sleep 5";
  const timeoutRes = await sandbox.execute({
    command: sleepCmd,
    timeoutMs: 1200,
  });

  assert.equal(timeoutRes.timedOut, true);
  console.log(`   -> Timeout caught properly after ${timeoutRes.durationMs}ms.`);

  // 5. Explicit Docker mode request when Docker unavailable
  console.log("[5/5] Testing Explicit Engine Selection...");
  if (!status.dockerDaemonRunning) {
    await assert.rejects(
      async () => {
        await sandbox.execute({
          command: testCmd,
          preferEngine: "docker",
        });
      },
      /Docker sandbox requested, but Docker daemon is not available/,
    );
    console.log("   -> Correctly rejected strict Docker preference when daemon is down.");
  }

  console.log("\n>>> ALL PHASE 4 SANDBOX TESTS PASSED SUCCESSFULLY! <<<\n");
}

runTests().catch((err) => {
  console.error("Test failure:", err);
  process.exit(1);
});
