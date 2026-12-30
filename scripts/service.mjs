// Viper Pro service control (Windows, macOS, Linux):  viper <status|start|stop|restart> [core|ui|all] [options]
//   status            health of core (:4400) and UI (:3100) and which processes serve them
//   start             start what is not running, in the background (logs: .viper/logs/<app>.log)
//   stop              stop core/UI (only processes verified to be Viper: launcher state or matching command line)
//   restart           safe for Viper itself to call: a detached worker outside Viper's process tree waits
//                     --delay seconds (default 10, so the agent can finish its reply), stops, starts, waits for health
//   --wait-idle <s>   restart: before stopping core, wait up to <s> seconds for active runs; still busy = nothing is stopped
//   --dry-run         show what would be stopped/started, change nothing
// In a container the host cannot be managed from inside; see containerRestart() for what happens there.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ROOT, paint, readEnv } from "./lib/launch.mjs";
import { mergeServiceEnv } from "./lib/service-env.mjs";
import { databaseDriver, migrateDatabase, requireDatabaseDriver } from "./lib/database-config.mjs";
import { WINDOWS, alive, commandLine, inContainer, listeners, sleep, stopTree, unixParentPid } from "./lib/service-process.mjs";
import { PRODUCTION_PROCESS, buildBlocker, ensureBuild, productionCommand } from "./lib/production.mjs";
import { verifiedListener } from "./lib/process-match.mjs";
import { devCommand } from "./lib/dev-command.mjs";
import { countActiveRuns, waitUntilIdle } from "./lib/active-runs.mjs";
import { covers, requestRestart, runningSupervisor } from "./lib/supervisor-control.mjs";
import { listModelsCli, setModelCli, showModelStatus } from "./lib/model-cli.mjs";
import { restartUnit, scheduleSystemdWorker, viperUnit } from "./lib/systemd-unit.mjs";

const STATE_DIR = path.join(ROOT, ".viper", "state");
const STATE = path.join(STATE_DIR, "service.json");
const RESTART_MARKER = path.join(STATE_DIR, "restart.json");
const LOGS = path.join(ROOT, ".viper", "logs");
// Not `{ ...readEnv(), ...process.env }`: the restart worker inherits core's environment, which holds the OLD .env values.
const env = mergeServiceEnv(readEnv(), process.env);
const APPS = {
  core: { port: Number(env.VIPER_PRO_PORT || 4400), health: coreHealthy, ready: 120_000 },
  ui: { port: Number(env.VIPER_UI_PORT?.trim() || 3100), health: uiHealthy, ready: 180_000 },
};

const args = process.argv.slice(2);
const isGateway = args[0] === "gateway";
const command = isGateway ? (args[1] ?? "status") : (args[0] ?? "status");
const targetArg = isGateway ? args[2] : args[1];
const target = ["core", "ui", "all"].includes(targetArg) ? targetArg : "all";
const dryRun = args.includes("--dry-run");
// `--delay abc` used to become NaN: the restart then fired immediately (before the agent's reply was sent).
const delayOption = option("--delay");
const delay = delayOption === undefined ? 10 : Number(delayOption);
const delayValid = Number.isFinite(delay) && delay >= 0 && delay <= 3600;
// Default 0: `viper restart` in a terminal acts at once, also when core hangs. Viper's own self_restart passes a limit.
const waitIdleOption = option("--wait-idle");
const waitIdle = waitIdleOption === undefined ? 0 : Number(waitIdleOption);
const waitIdleValid = Number.isFinite(waitIdle) && waitIdle >= 0 && waitIdle <= 3600;
const apps = target === "all" ? ["core", "ui"] : [target];

/**
 * Who asked, for service.log: a restart that nobody remembers asking for (an agent, a script, another terminal) used
 * to be logged without any trace of its origin. `--by <text>` names the caller explicitly; otherwise the parent process
 * and whether this runs inside Viper (VIPER_JOB_ID or an agent shell) are recorded. Never secrets: names and pids only.
 */
function requester() {
  const by = option("--by")?.replace(/[^\w .:@/-]/g, "").slice(0, 80);
  const parts = [by ? `by "${by}"` : null, `parent pid ${process.ppid}`, process.env.VIPER_JOB_ID ? `job ${process.env.VIPER_JOB_ID}` : null,
    process.env.VIPER_AGENT_RUN_ID ? `run ${process.env.VIPER_AGENT_RUN_ID}` : null, `user ${process.env.USERNAME || process.env.USER || "unknown"}`];
  return parts.filter(Boolean).join(", ");
}

function option(name) { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; }
function log(message) {
  const line = `${new Date().toISOString()} ${message}`;
  // The detached worker's stdout already goes to service.log: printing too would write every line twice.
  if (command !== "__worker") console.log(line);
  fs.mkdirSync(LOGS, { recursive: true });
  fs.appendFileSync(path.join(LOGS, "service.log"), line + "\n");
}
const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, "utf8")); } catch { return {}; } };
const writeState = (state) => { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(state, null, 2)); };

async function coreHealthy() {
  try {
    const response = await fetch(`http://127.0.0.1:${APPS.core.port}/health/ready`, { signal: AbortSignal.timeout(3000) });
    const body = await response.json();
    return response.ok && body.ready === true;
  } catch { return false; }
}
async function uiHealthy() {
  try {
    const response = await fetch(`http://127.0.0.1:${APPS.ui.port}/api/health`, { signal: AbortSignal.timeout(3000), redirect: "error" });
    return response.status === 200 && (await response.json())?.service === "viper-pro-ui";
  } catch { return false; }
}

/**
 * Processes that may be stopped for an app: the launcher we recorded, plus port listeners verified by appMatches()
 * (this installation's own entry point, started by node). `foreign` collects listeners that are not (or cannot be
 * verified as) Viper's; stop() refuses to start then.
 */
function owned(app, foreign = [], units = []) {
  const found = [];
  const verify = (pid, line) => verifiedListener(ROOT, app, pid, line, {
    platform: process.platform, execPath: process.execPath, readParent: unixParentPid, readCommand: commandLine,
  });
  const recorded = readState()[app];
  if (recorded?.pid && alive(recorded.pid)) {
    const verified = verify(recorded.pid, commandLine(recorded.pid));
    if (verified && !verified.parent) found.push({ pid: recorded.pid, group: !WINDOWS, why: "started by viper service", production: PRODUCTION_PROCESS.test(verified.command) });
  }
  for (const pid of listeners(APPS[app].port)) {
    if (found.some((item) => item.pid === pid)) continue;
    const line = commandLineSettled(pid);
    if (line === null) continue; // exited while we looked: nothing to stop
    const verified = verify(pid, line);
    if (!verified) {
      const unit = viperUnit(ROOT, app, pid);
      if (unit) { units.push({ app, unit, pid }); continue; }
      foreign.push(`pid ${pid} on :${APPS[app].port} (${line.slice(0, 80) || "command line unavailable"})`);
      continue;
    }
    const production = PRODUCTION_PROCESS.test(verified.command);
    // Stop the verified launcher first so it cannot respawn the worker while the port is draining.
    if (verified.parent && !found.some((item) => item.pid === verified.parent)) {
      found.push({ pid: verified.parent, group: false, why: "verified UI launcher", production });
    }
    found.push({ pid, group: false, why: `listens on :${APPS[app].port}`, production });
  }
  return found;
}

/**
 * Everything to stop, checked before anything is stopped. Before, an unverifiable core was only logged and skipped:
 * the UI was already down, then "port 4400 still in use" left half a restart (or, if core happened to exit, a "done"
 * that had not restarted it).
 */
function stopPlan() {
  const foreign = [], units = [];
  const plan = [...apps].reverse().map((app) => ({ app, items: owned(app, foreign, units) }));
  if (units.length) {
    throw new Error(`managed by systemd (${units.map(({ app, unit }) => `${app}: ${unit}`).join(", ")}): use \`viper restart\` or systemctl. Nothing was stopped.`);
  }
  if (foreign.length) throw new Error(`not a verified Viper process: ${foreign.join("; ")}. Nothing was stopped.`);
  return plan;
}

/** Command line, retried briefly (a process that is just exiting may be unreadable); null once it has exited. */
function commandLineSettled(pid) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const line = commandLine(pid);
    if (line) return line;
    if (!alive(pid)) return null;
    spawnSleep(300);
  }
  return commandLine(pid);
}
function spawnSleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

async function status() {
  const report = {};
  for (const app of ["core", "ui"]) {
    const units = [];
    const processes = owned(app, [], units).map(({ pid, why }) => ({ pid, why }));
    report[app] = { port: APPS[app].port, healthy: await APPS[app].health(), processes,
      ...(units.length ? { systemd: units.map(({ unit, pid }) => ({ unit, pid })) } : {}) };
  }
  console.log(JSON.stringify({ container: inContainer(env), ...report }, null, 2));
  return report;
}

async function stop(plan) {
  // A supervisor would bring stopped apps straight back as crashes: stop it first (it stops its children).
  const supervisor = runningSupervisor();
  if (supervisor) {
    log(`${dryRun ? "[dry-run] would stop" : "stopping"} the ${supervisor.mode} supervisor pid ${supervisor.pid}`);
    if (!dryRun && !(await stopTree(supervisor.pid, { group: false }))) throw new Error(`could not stop the supervisor pid ${supervisor.pid}`);
    if (!dryRun) await sleep(1000);
  }
  for (const { app, items } of plan ?? stopPlan()) {
    for (const item of items) {
      log(`${dryRun ? "[dry-run] would stop" : "stopping"} ${app} pid ${item.pid} (${item.why})`);
      if (!dryRun && !(await stopTree(item.pid, { group: item.group }))) throw new Error(`could not stop ${app} pid ${item.pid}`);
    }
    if (!dryRun) {
      for (let i = 0; i < 120 && listeners(APPS[app].port).length; i += 1) await sleep(250);
      if (listeners(APPS[app].port).length) throw new Error(`port ${APPS[app].port} is still in use after stopping ${app}`);
    }
  }
}

/**
 * Dev servers or the production build (`npm start` mode, scripts/lib/production.mjs), detached so they outlive a
 * restart worker. On Windows through hidden-console.mjs: a detached process has no console, and every console program
 * below it would otherwise open its own visible window (and write there instead of the log).
 */
function spawnApp(app, production, out) {
  const spec = production ? productionCommand(app, env) : devCommand(app, env);
  const options = { cwd: spec.cwd, env: spec.env, detached: true, windowsHide: true, stdio: ["ignore", out, out] };
  if (!WINDOWS) return spawn(spec.cmd, spec.args, options);
  return spawn(process.execPath, [path.join(ROOT, "scripts", "lib", "hidden-console.mjs"), spec.cmd, ...spec.args], options);
}

async function start(production = env.VIPER_MODE === "production", { allowSupervised = false } = {}) {
  const driver = databaseDriver(env);
  if (!driver) throw new Error("Viper Pro is not set up yet. Run the launcher once (launch-windows.ps1 / ./launch.sh).");
  requireDatabaseDriver(driver);
  const state = readState();
  // A supervisor (`npm start`) owns its children: starting a core while it waits out a crash pause fights it for the
  // port and the core singleton lock, and its crash counter ends with everything stopped. `viper restart` handles that.
  const supervisor = allowSupervised ? null : runningSupervisor();
  for (const app of apps) {
    if (await APPS[app].health()) { log(`${app} already running on :${APPS[app].port}`); continue; }
    if (supervisor) {
      throw new Error(`${app} is not healthy, but Viper Pro is supervised (${supervisor.mode}, pid ${supervisor.pid}): `
        + `use \`viper restart ${app === "core" ? "core" : "ui"}\` instead of \`viper start\``);
    }
    if (dryRun) { log(`[dry-run] would start ${app}`); continue; }
    // Never start into an occupied port (e.g. an unverified process kept it): fail clearly instead of a half restart.
    for (let i = 0; i < 60 && listeners(APPS[app].port).length; i += 1) await sleep(250);
    if (listeners(APPS[app].port).length) {
      throw new Error(`port ${APPS[app].port} is still taken by pid ${listeners(APPS[app].port).join(",")} which is not a verified Viper ${app}; stop it manually`);
    }
    if (app === "core") await migrateDatabase(env);
    fs.mkdirSync(LOGS, { recursive: true });
    const out = fs.openSync(path.join(LOGS, `${app}.log`), "a");
    const child = spawnApp(app, production, out);
    child.unref();
    state[app] = { pid: child.pid, startedAt: new Date().toISOString() };
    writeState(state);
    log(`started ${app} (pid ${child.pid}), waiting for health`);
    const deadline = Date.now() + APPS[app].ready;
    while (!(await APPS[app].health())) {
      if (Date.now() > deadline || !alive(child.pid)) throw new Error(`${app} did not become healthy; see .viper/logs/${app}.log`);
      await sleep(1000);
    }
    log(`${app} healthy on :${APPS[app].port}`);
  }
}

/**
 * Runs restart in a detached process so stopping core (Viper's own process tree) does not kill the restarter.
 * Under a supervisor (`npm start`) it only asks: the supervisor restarts its own children and keeps guarding them.
 */
function scheduleRestart() {
  const supervisor = runningSupervisor();
  if (supervisor) {
    if (!dryRun) requestRestart(target, delay, waitIdle);
    log(`${dryRun ? "[dry-run] would ask" : "asked"} the ${supervisor.mode} supervisor (pid ${supervisor.pid}) to restart ${target} (${requester()})`);
    console.log(JSON.stringify({ scheduled: !dryRun, via: "supervisor", target, delaySeconds: delay, log: ".viper/logs/core.log",
      note: "The supervisor restarts Viper Pro in the background; this session's connection drops and the conversation can be continued once it is back." }));
    return;
  }
  const units = systemdTargets();
  if (units) return scheduleSystemd(units);
  if (dryRun) return worker();
  // Marker only for a real restart: it tells scripts/dev.mjs that the coming exit is intended, not a crash.
  const id = randomUUID();
  markRestart(id);
  fs.mkdirSync(LOGS, { recursive: true });
  const out = fs.openSync(path.join(LOGS, "service.log"), "a");
  log(`restart ${target} scheduled in ${delay}s (${requester()})`);
  const child = spawn(process.execPath, [path.join(ROOT, "scripts", "service.mjs"), "__worker", target, "--delay", String(delay), "--wait-idle", String(waitIdle), "--id", id],
    // stdout ignored: the worker writes service.log through log(); piping it there too doubled every line.
    { cwd: ROOT, detached: true, windowsHide: true, stdio: ["ignore", "ignore", out] });
  child.unref();
  console.log(JSON.stringify({ scheduled: true, target, delaySeconds: delay, worker: child.pid, log: ".viper/logs/service.log",
    note: "Viper restarts in the background; this session's connection drops and the conversation can be continued once it is back (about 30-90 s)." }));
}

const restartMarker = () => { try { return JSON.parse(fs.readFileSync(RESTART_MARKER, "utf8")); } catch { return null; } };
function markRestart(id) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(RESTART_MARKER, JSON.stringify({ at: new Date().toISOString(), target, id }));
}

/** True when core may be stopped now; otherwise the restart is over and nothing was stopped. */
async function clearToStop(superseded) {
  if (dryRun || waitIdle === 0 || !apps.includes("core")) return true;
  const outcome = await waitUntilIdle({ limitSeconds: waitIdle, count: () => countActiveRuns(env), log, superseded });
  if (outcome === "idle") return true;
  log(`restart ${target}: skipped (${outcome === "busy" ? `runs still active after ${waitIdle}s` : "a newer restart took over"}); nothing was stopped`);
  return false;
}

async function worker() {
  const id = option("--id");
  const newer = () => { const marker = restartMarker(); return Boolean(marker?.id) && marker.id !== id && covers(marker.target, target); };
  if (!dryRun) await sleep(Math.max(0, delay) * 1000);
  log(`restart ${target}: begin`);
  try {
    let plan = stopPlan();
    // Keep the mode that is running: a production install must not come back as dev servers (or the reverse).
    const production = env.VIPER_MODE === "production" || plan.some(({ items }) => items.some((item) => item.production));
    log(`mode: ${production ? "production" : "development"}`);
    // Production: rebuild first, while the old version still serves, so code changes take effect with a short gap.
    if (production && !dryRun) await ensureBuild(env, { apps });
    if (!(await clearToStop(newer))) return;
    if (!dryRun && waitIdle > 0) {
      plan = stopPlan(); // the wait can be long: processes may have changed
      markRestart(id); // dev.mjs trusts the marker for two minutes only
    }
    const before = Object.fromEntries(plan.map(({ app }) => [app, listeners(APPS[app].port)]));
    await stop(plan);
    // Nothing else brings Viper back once the plan has run: a start that fails (migration, spawn, health) is retried
    // once, and only then reported. Before, the worker simply exited and left Viper Pro stopped.
    await startWithRecovery(production);
    if (!dryRun) verifyRestarted(before);
    log(`restart ${target}: done`);
  } catch (error) {
    log(`restart ${target}: failed (${error.message}); run "viper status" to check the services.`);
    throw error;
  } finally {
    if (!dryRun && restartMarker()?.id === id) fs.rmSync(RESTART_MARKER, { force: true }); // a failed restart must not hide a later real crash
  }
}

/**
 * Apps served by Viper's own systemd units (verified entry point), or null when none is. A mix of systemd and
 * self-launched/foreign processes is refused: half a restart is worse than none.
 */
function systemdTargets() {
  const foreign = [], units = [];
  const items = apps.flatMap((app) => owned(app, foreign, units));
  if (!units.length) return null;
  if (foreign.length || items.length) {
    throw new Error(`mixed service management (systemd: ${units.map(({ unit }) => unit).join(", ")}; other: ${[...foreign, ...items.map(({ pid }) => `pid ${pid}`)].join(", ")}). Nothing was stopped.`);
  }
  return units;
}

function scheduleSystemd(units) {
  // Checked before anything is scheduled: the worker's rebuild would fail out of sight, after "scheduled" was reported.
  const blocker = buildBlocker(env, apps);
  if (blocker) throw new Error(`restart not scheduled: ${blocker}`);
  const pairs = units.map(({ app, unit }) => `${app}=${unit}`);
  if (dryRun) {
    for (const { app, unit, pid } of units) log(`[dry-run] would restart ${app} via systemd unit ${unit} (pid ${pid})`);
    console.log(JSON.stringify({ scheduled: false, via: "systemd", target, units: pairs, delaySeconds: delay }));
    return;
  }
  const worker = scheduleSystemdWorker(ROOT, target, delay, pairs, waitIdle);
  log(`restart ${target} via systemd (${pairs.join(", ")}) scheduled in ${delay}s as ${worker} (${requester()})`);
  console.log(JSON.stringify({ scheduled: true, via: "systemd", target, units: pairs, delaySeconds: delay, worker, log: ".viper/logs/service.log",
    note: "systemd restarts Viper Pro in the background; this session's connection drops and the conversation can be continued once it is back (about 30-90 s)." }));
}

/** Runs in the transient unit: rebuild while the old version still serves, then `systemctl restart` and wait for health. */
async function systemdWorker() {
  const pairs = (option("--units") ?? "").split(",").map((pair) => pair.split("=")).filter(([app, unit]) => APPS[app] && /^viper[\w@.-]*\.service$/.test(unit ?? ""));
  if (!pairs.length) throw new Error("__systemd needs --units app=unit");
  log(`restart ${target} via systemd: begin`);
  try {
    await ensureBuild(env, { apps: pairs.map(([app]) => app) });
    if (!(await clearToStop())) return;
    for (const [app, unit] of pairs) {
      const old = listeners(APPS[app].port);
      restartUnit(unit);
      log(`systemctl restart ${unit}: requested`);
      const deadline = Date.now() + APPS[app].ready;
      while (!(await APPS[app].health()) || listeners(APPS[app].port).some((pid) => old.includes(pid))) {
        if (Date.now() > deadline) throw new Error(`${app} did not become healthy after restarting ${unit}; see journalctl -u ${unit}`);
        await sleep(1000);
      }
      log(`${app} healthy on :${APPS[app].port} (${unit})`);
    }
    log(`restart ${target} via systemd: done`);
  } catch (error) {
    log(`restart ${target} via systemd: failed (${error.message})`);
    throw error;
  }
}

/** `start()` for the restart worker, which is itself the owner: retried once before Viper Pro is reported as down. */
async function startWithRecovery(production) {
  try { await start(production, { allowSupervised: true }); return; }
  catch (error) {
    log(`start after stop failed (${error.message}); retrying once in 5s`);
    await sleep(5000);
    await start(production, { allowSupervised: true });
  }
}

/** "done" only when a new process serves each port; the old pid still answering means nothing was restarted. */
function verifyRestarted(before) {
  for (const [app, oldPids] of Object.entries(before)) {
    const still = listeners(APPS[app].port).filter((pid) => oldPids.includes(pid));
    if (still.length) throw new Error(`${app} was not restarted: old pid ${still.join(", ")} still serves :${APPS[app].port}`);
  }
}

/**
 * Inside a container processes of the host (or other containers) cannot be managed. The only safe self-restart is to
 * end the container's main process and let Docker's restart policy start it again, so it is opt-in: set
 * VIPER_CONTAINER_RESTART=exit in compose together with `restart: unless-stopped` (otherwise Viper would just stop).
 * Files changed inside the container survive a restart but not a re-create; deploy code changes by rebuilding the image
 * on the host (`docker compose up -d --build`).
 */
async function containerRestart() {
  if (command === "status") return status();
  if (command === "__container") {
    await sleep(delay * 1000);
    if (await clearToStop()) process.kill(1, "SIGTERM");
    return;
  }
  if (command !== "restart" || env.VIPER_CONTAINER_RESTART !== "exit") {
    throw new Error("Running in a container: start/stop are managed by Docker. From the host use `docker compose restart` "
      + "(or `docker compose up -d --build` to deploy code). Self-restart inside the container needs VIPER_CONTAINER_RESTART=exit "
      + "and `restart: unless-stopped` in compose.");
  }
  console.log(JSON.stringify({ scheduled: true, mode: "container-exit", delaySeconds: delay }));
  if (dryRun) return;
  const child = spawn(process.execPath, [path.join(ROOT, "scripts", "service.mjs"), "__container", target, "--delay", String(delay), "--wait-idle", String(waitIdle)],
    { cwd: ROOT, detached: true, stdio: "ignore" });
  child.unref();
}

function showHelp() {
  console.log(`\n${paint.bold("Viper CLI")} - Service control, model setup, and gateway daemon\n
${paint.bold("Usage:")} viper <command> [options]  (or ./viper <command>)\n
${paint.bold("Commands:")}
  ${paint.cyan("setup")}                      Run initial setup wizard / install dependencies
  ${paint.cyan("gateway restart")} [target]   Restart background gateway services (core, ui, all)
  ${paint.cyan("gateway status")}             Check health & running processes of gateway
  ${paint.cyan("gateway start")} [target]     Start gateway in the background
  ${paint.cyan("gateway stop")} [target]      Stop background gateway processes
  ${paint.cyan("model")}                      Show active AI model configuration & status
  ${paint.cyan("model list")} [provider]      List available models from provider API
  ${paint.cyan("model set")} <prov> <mod>     Set active model and provider
  ${paint.cyan("mcp")}                        Run Model Context Protocol (MCP) stdio server
  ${paint.cyan("connect claude")}             Connect Viper Pro MCP tools to Claude Code
  ${paint.cyan("status | start | stop | restart")} Direct service operations\n`);
}

async function runMcp() {
  const child = spawn(process.execPath, [path.join(ROOT, "scripts", "mcp-stdio.mjs")], { stdio: "inherit" });
  return new Promise((resolve) => child.on("exit", (code) => { if (code) process.exit(code); resolve(); }));
}

async function runConnectClaude() {
  const mcpConfigPath = path.join(ROOT, ".mcp.json");
  const mcpConfig = {
    mcpServers: {
      viper: {
        command: "node",
        args: ["scripts/mcp-stdio.mjs"]
      }
    }
  };
  fs.writeFileSync(mcpConfigPath, JSON.stringify(mcpConfig, null, 2) + "\n");
  console.log(`\n${paint.bold("✓ Claude Code MCP Configuration connected successfully!")}`);
  console.log(`File configured: ${paint.cyan(".mcp.json")}\n`);
  console.log(`To use Viper Pro tools with Claude Code:`);
  console.log(`  1. Run ${paint.cyan("claude")} in this directory — Claude Code will auto-discover Viper Pro tools.`);
  console.log(`  2. Or register globally: ${paint.cyan(`claude mcp add viper node ${path.join(ROOT, "scripts", "mcp-stdio.mjs")}`)}`);
  console.log(`  3. Verify with: ${paint.cyan("claude mcp list")}\n`);
}

async function runSetup() {
  const child = spawn(process.execPath, [path.join(ROOT, "scripts", "setup.mjs"), ...args.slice(1)], { stdio: "inherit" });
  return new Promise((resolve) => child.on("exit", (code) => { if (code) process.exit(code); resolve(); }));
}

async function runModel() {
  const sub = isGateway ? args[2] : args[1];
  const subArgs = isGateway ? args.slice(3) : args.slice(2);
  if (sub === "list") return listModelsCli(subArgs[0], env);
  if (sub === "set") return setModelCli(subArgs, env);
  return showModelStatus(env);
}

async function main() {
  if (["help", "--help", "-h"].includes(command)) return showHelp();
  if (command === "setup") return runSetup();
  if (command === "model") return runModel();
  if (command === "mcp") return runMcp();
  if (command === "connect") return runConnectClaude();
  // A restart delay is a promise to the caller (an agent that still has to send its reply): never run on NaN.
  if ((command === "restart" || command === "__worker") && !delayValid) {
    throw new Error(`--delay must be a number of seconds between 0 and 3600 (got "${delayOption}")`);
  }
  if (!waitIdleValid) throw new Error(`--wait-idle must be a number of seconds between 0 and 3600 (got "${waitIdleOption}")`);
  if (inContainer(env)) return containerRestart();
  if (command === "status") return status();
  if (command === "stop") return stop();
  if (command === "start") return start();
  if (command === "restart") return scheduleRestart();
  if (command === "__worker") return worker();
  if (command === "__systemd") return systemdWorker();
  throw new Error(`unknown command "${command}". Run viper --help for available commands.`);
}

main().catch((error) => { log(`error: ${error.message}`); process.exit(1); });
