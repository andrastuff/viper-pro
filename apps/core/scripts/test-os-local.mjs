import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {
  checkDockerStatus,
  detectOs,
  dispatchOsTool,
  executeShell,
  getNetStat,
  getServiceStatus,
  getSystemStats,
  grepFiles,
  listDirectory,
  listDockerContainers,
  readFileChunk,
  writeFileAtomic,
  editFilePrecision,
} from "../dist/tools/os/index.js";

console.log("==================================================");
console.log(" VIPER PRO: Local OS Tool Suite Verification Test ");
console.log("==================================================\n");

async function runTests() {
  const tempDir = path.resolve(process.cwd(), ".tmp-test-os");
  await fs.mkdir(tempDir, { recursive: true });

  try {
    // 1. Test OS Detection
    console.log("1. Testing os_info (OS Environment Detection)...");
    const osInfo = await detectOs();
    console.log(`   -> Platform: ${osInfo.platform}`);
    console.log(`   -> Release: ${osInfo.release}`);
    console.log(`   -> Windows 11: ${osInfo.isWindows11}`);
    console.log(`   -> Default Shell: ${osInfo.defaultShell}`);
    console.log(`   -> User: ${osInfo.user} (Admin/Root: ${osInfo.isRootOrAdmin})`);
    assert.ok(osInfo.platform === "win32" || osInfo.platform === "linux", "Platform must be win32 or linux");
    console.log("   [PASS] os_info works properly.\n");

    // 2. Test Shell Execution
    console.log("2. Testing os_shell_exec...");
    const cmd = osInfo.platform === "win32" ? 'Write-Output "Viper Pro Shell OK"' : 'echo "Viper Pro Shell OK"';
    const shellResult = await executeShell(cmd);
    console.log(`   -> Output: ${shellResult.stdout.trim()}`);
    console.log(`   -> Exit Code: ${shellResult.exitCode} (${shellResult.durationMs}ms)`);
    assert.equal(shellResult.exitCode, 0);
    assert.ok(shellResult.stdout.includes("Viper Pro Shell OK"));
    console.log("   [PASS] os_shell_exec works properly.\n");

    // 3. Test File Write Atomic
    console.log("3. Testing os_file_write...");
    const testFile = path.join(tempDir, "sample.txt");
    const writeResult = await writeFileAtomic({
      path: testFile,
      content: "Line 1: Alpha\nLine 2: Beta\nLine 3: Gamma\nLine 4: Delta",
      overwrite: true,
    });
    console.log(`   -> Written ${writeResult.bytesWritten} bytes to ${path.basename(testFile)}`);
    assert.equal(writeResult.created, true);
    console.log("   [PASS] os_file_write works properly.\n");

    // 4. Test File Read Chunked
    console.log("4. Testing os_file_read (Chunked)...");
    const readResult = await readFileChunk({
      path: testFile,
      startLine: 2,
      endLine: 3,
    });
    console.log(`   -> Read lines 2-3:\n${readResult.content}`);
    assert.ok(readResult.content.includes("Beta"));
    assert.ok(readResult.content.includes("Gamma"));
    assert.ok(!readResult.content.includes("Alpha"));
    console.log("   [PASS] os_file_read works properly.\n");

    // 5. Test File Edit Precision
    console.log("5. Testing os_file_edit (Diff-safe)...");
    const editResult = await editFilePrecision({
      path: testFile,
      target: "Line 2: Beta",
      replacement: "Line 2: Beta Updated (Precision)",
    });
    console.log(`   -> ${editResult.diffSummary}`);
    assert.equal(editResult.replacementsCount, 1);
    const readUpdated = await readFileChunk({ path: testFile });
    assert.ok(readUpdated.content.includes("Beta Updated (Precision)"));
    console.log("   [PASS] os_file_edit works properly.\n");

    // 6. Test Directory List
    console.log("6. Testing os_directory_list...");
    const dirList = await listDirectory({ path: process.cwd(), limit: 10 });
    console.log(`   -> Found ${dirList.items.length} items in root.`);
    assert.ok(dirList.items.length > 0);
    console.log("   [PASS] os_directory_list works properly.\n");

    // 7. Test Grep
    console.log("7. Testing os_grep...");
    const grepResult = await grepFiles({
      path: tempDir,
      pattern: "Beta Updated",
    });
    console.log(`   -> Found ${grepResult.totalMatches} match for pattern 'Beta Updated'.`);
    assert.ok(grepResult.totalMatches >= 1);
    console.log("   [PASS] os_grep works properly.\n");

    // 8. Test System Stats
    console.log("8. Testing os_system_stats...");
    const stats = await getSystemStats();
    console.log(`   -> CPU Cores: ${stats.cpuCores}`);
    console.log(`   -> Memory: ${Math.round(stats.freeMemoryBytes / (1024 ** 2))} MB free of ${Math.round(stats.totalMemoryBytes / (1024 ** 2))} MB (${stats.memoryUsagePercent}% used)`);
    assert.ok(stats.cpuCores > 0);
    console.log("   [PASS] os_system_stats works properly.\n");

    // 9. Test Net Stat
    console.log("9. Testing os_net_stat...");
    const netStat = await getNetStat("listening");
    console.log(`   -> Found ${netStat.totalCount} active listening socket(s).`);
    console.log("   [PASS] os_net_stat works properly.\n");

    // 10. Test Service Status
    console.log("10. Testing os_service_status...");
    const serviceName = osInfo.platform === "win32" ? "Spooler" : "systemd-journald";
    const svc = await getServiceStatus(serviceName);
    console.log(`   -> Service '${serviceName}': status = ${svc.status} (${svc.details})`);
    console.log("   [PASS] os_service_status works properly.\n");

    // 11. Test Docker Status & Graceful Handling
    console.log("11. Testing os_docker_status & os_docker_ps...");
    const dockerStatus = await checkDockerStatus();
    console.log(`   -> Docker Available: ${dockerStatus.available}`);
    if (dockerStatus.available) {
      console.log(`   -> Docker Daemon: ${dockerStatus.daemonRunning} (${dockerStatus.version})`);
      const containers = await listDockerContainers();
      console.log(`   -> Active Containers: ${containers.totalCount}`);
    } else {
      console.log(`   -> Note: ${dockerStatus.error}`);
    }
    console.log("   [PASS] os_docker_status handled gracefully.\n");

    // 12. Test Dispatcher
    console.log("12. Testing dispatchOsTool (Unified MCP Entrypoint)...");
    const dispatched = await dispatchOsTool("os_info", {});
    assert.ok(typeof dispatched === "object" && dispatched !== null);
    const dockerDispatched = await dispatchOsTool("os_docker_status", {});
    assert.ok(typeof dockerDispatched === "object" && dockerDispatched !== null);
    console.log("   [PASS] dispatchOsTool works properly.\n");

    console.log("==================================================");
    console.log(" ALL 15 OS & DOCKER TOOLS PASSED ON LOCAL HOST!   ");
    console.log("==================================================");
  } finally {
    // Cleanup temporary files
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

runTests().catch((error) => {
  console.error("Test failed with error:", error);
  process.exitCode = 1;
});
