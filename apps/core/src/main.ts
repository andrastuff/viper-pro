import "./runtime/quiet-warnings.js"; // first: hides the node:sqlite ExperimentalWarning
import "./runtime/network-tuning.js"; // longer connect budget per address (see file)
import { runEngineHostUntilSignal } from "viper-engine";
import { parseAppConfig } from "./config/env.js";
import { startPro } from "./runtime/start.js";
import { compactionCalibrationEnabled, contextCalibration } from "./models/context-calibration.js";
import { FileCalibrationStore } from "./models/context-calibration-store.js";
import { appPath } from "./config/app-root.js";
import { CpuProfileTrigger, cpuProfilerEnabled } from "./runtime/cpu-profiler.js";
import { AdaptiveSandboxRunner } from "./sandbox/adaptive-runner.js";
import { workspaceIsolation } from "./sandbox/isolation.js";

/** Startup health: sandbox mode, Docker state and where each role's code would execute. */
async function sandboxHealth(config: ReturnType<typeof parseAppConfig>) {
  const docker = await new AdaptiveSandboxRunner(config.workspaceRoot).getDockerState();
  const engine = (operator: boolean) => workspaceIsolation({ mode: config.sandboxMode, operator, dockerRunning: docker.daemonRunning, containerized: config.container.isolates }).engine;
  return { event: "viper_pro_sandbox", mode: config.sandboxMode, container: config.container,
    docker: docker.daemonRunning ? "running" : docker.available ? "installed_not_running" : "not_available",
    access: config.access.mode, verifiedIdentities: config.access.identities.length, operators: config.access.operators.length,
    execution: { operator: engine(true), user: engine(false) } };
}

// Safety net: a stray rejected promise (e.g. a background cleanup) is logged instead of killing the whole server.
// Durable runs survive restarts anyway, but a crash drops every open stream and request.
process.on("unhandledRejection", reason => {
  console.error(JSON.stringify({ event: "viper_pro_unhandled_rejection", message: reason instanceof Error ? reason.message.slice(0, 300) : String(reason).slice(0, 300) }));
});

let runtime: Awaited<ReturnType<typeof startPro>> | undefined;
let profiler: CpuProfileTrigger | undefined;
try {
  const config = parseAppConfig(process.env);
  // Before the first run resolves its budget: remembered provider/estimate ratios decide the compaction target from call one (opt-in).
  if (compactionCalibrationEnabled()) contextCalibration.attachStore(FileCalibrationStore.forWorkspace(config.workspaceRoot));
  runtime = await startPro(config);
  if (cpuProfilerEnabled()) { profiler = new CpuProfileTrigger(appPath(".viper", "profile")); profiler.begin(); }
  console.log(JSON.stringify({ event: "viper_pro_listening", address: runtime.address, appId: config.appId,
    memory: config.userMemory, discovery: config.toolDiscovery.mode }));
  console.log(JSON.stringify(await sandboxHealth(config)));
  await runEngineHostUntilSignal(runtime);
} catch (error) {
  // The cause is needed to act on a failed start; messages are bounded and never include env values.
  const reason = error instanceof Error ? error.message.slice(0, 300) : undefined;
  console.error(JSON.stringify({ event: "viper_pro_failed", message: "Check Pro configuration, singleton lock and packaged schema readiness.", ...(reason ? { reason } : {}) }));
  process.exitCode = 1;
} finally {
  try { await profiler?.end(); await runtime?.close(); await contextCalibration.flush(); } catch { process.exitCode = 1; }
}
