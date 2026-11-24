// Starts Viper Pro in production mode: compiled core (apps/core/dist) + the UI's standalone Next server.
//   npm start                 build when stale, migrate, start both, keep them running (restart on crash)
//   npm start -- --open       also open the browser (off by default: production usually runs on a server)
//   npm run build             build only (also: npm start -- --rebuild to force a fresh build before starting)
// Logs go to the terminal and to .viper/logs/<app>.log. Ctrl+C (or SIGTERM from systemd) stops both.
// `viper restart` asks this supervisor to restart (scripts/lib/supervisor-control.mjs); it stays in charge afterwards.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { LaunchError, ROOT, WINDOWS, ok, openBrowser, paint, readEnv, run, setupDone, step, waitFor, warn } from "./lib/launch.mjs";
import { ensureBuild, productionCommand } from "./lib/production.mjs";
import { registerSupervisor, runningSupervisor, takeRestartRequest } from "./lib/supervisor-control.mjs";

const LOGS = path.join(ROOT, ".viper", "logs");
const MAX_CRASHES = 5;            // within CRASH_WINDOW_MS: give up instead of a restart loop
const CRASH_WINDOW_MS = 5 * 60_000;
const TINTS = { core: paint.cyan, ui: paint.magenta };
const args = process.argv.slice(2);
let stopping = false;
let restarting = false;
const supervised = new Map();     // app -> { child, crashes: number[], expected: boolean }

const env = () => ({ ...readEnv(), ...process.env, NODE_ENV: "production" });
const corePort = () => env().VIPER_PRO_PORT || 4400;
const uiPort = () => env().VIPER_UI_PORT?.trim() || "3100";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function healthy(url, check) {
  try { const response = await fetch(url, { signal: AbortSignal.timeout(3000) }); return response.ok && check(await response.json()); } catch { return false; }
}
const HEALTH = {
  core: () => healthy(`http://127.0.0.1:${corePort()}/health/ready`, (body) => body.ready === true),
  ui: () => healthy(`http://127.0.0.1:${uiPort()}/api/health`, (body) => body.service === "viper-pro-ui"),
};

function launch(app) {
  const spec = productionCommand(app, env());
  fs.mkdirSync(LOGS, { recursive: true });
  const file = fs.createWriteStream(path.join(LOGS, `${app}.log`), { flags: "a" });
  // A log write error (disk full, file locked) must never take the supervisor down with it.
  file.on("error", (error) => console.error(paint.yellow(`${app} log: ${error.message}`)));
  const child = spawn(spec.cmd, spec.args, { cwd: spec.cwd, env: spec.env, stdio: ["ignore", "pipe", "pipe"], detached: !WINDOWS, windowsHide: true });
  const label = TINTS[app](`[${app}]`.padEnd(6));
  for (const stream of [child.stdout, child.stderr]) {
    // Buffered output can still arrive after "exit" ended the log stream: writing then would throw.
    readline.createInterface({ input: stream }).on("line", (line) => { console.log(`${label} ${line}`); if (!file.writableEnded) file.write(`${line}\n`); });
  }
  const entry = supervised.get(app) ?? { crashes: [] };
  Object.assign(entry, { child, expected: false });
  supervised.set(app, entry);
  let ended = false;
  const end = (reason) => { if (ended) return; ended = true; file.end(); onExit(app, reason); };
  child.on("exit", (code, signal) => end(code ?? signal));
  // Spawn failure (binary missing after a pull) emits "error", often without "exit": unhandled, it crashed the supervisor.
  child.on("error", (error) => { console.error(paint.red(`${app} could not start: ${error.message}`)); end("spawn failed"); });
  return child;
}

/**
 * Every core launch migrates first, not only the first start: a restart can bring a new engine (repacked, git pull)
 * whose schema the database does not have yet, and core refuses to start on an older schema. Migrations are
 * idempotent and serialized by the engine, so an up-to-date database costs one quick check.
 */
async function migrate() {
  await run("npm", ["--prefix", "apps/core", "run", "db:migrate:prod", "--silent"]);
}

async function relaunch(app) {
  if (app === "core") await migrate();
  launch(app);
}

/** A crash is restarted after a growing pause; too many in a short time stops Viper Pro with a clear message. */
function onExit(app, reason) {
  const entry = supervised.get(app);
  if (stopping || entry.expected) return; // our own stop or restart
  const now = Date.now();
  entry.crashes = [...entry.crashes.filter((at) => now - at < CRASH_WINDOW_MS), now];
  if (entry.crashes.length > MAX_CRASHES) {
    console.error(paint.red(`${app} crashed ${entry.crashes.length} times in 5 minutes (last: ${reason}); stopping. See .viper/logs/${app}.log`));
    return stopAll(1);
  }
  const pause = Math.min(30, 2 ** entry.crashes.length);
  console.error(paint.yellow(`${app} exited (${reason}); restarting in ${pause}s`));
  setTimeout(() => {
    if (stopping || restarting) return;
    relaunch(app).catch((error) => { console.error(paint.red(`${app} restart failed: ${error.message}`)); onExit(app, "migration failed"); });
  }, pause * 1000);
}

/** Stops one app on purpose and waits until it is gone. */
async function stopApp(app) {
  const entry = supervised.get(app);
  const child = entry?.child;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  entry.expected = true;
  const gone = new Promise((resolve) => child.once("exit", resolve));
  killTree(child);
  await Promise.race([gone, sleep(20_000)]);
}

/**
 * `viper restart` (also called by Viper itself): rebuild while the old version still serves, then replace core first
 * and the UI second, each waited for. A failure leaves the error in the log and the crash protection in charge.
 */
async function restart({ target, delaySeconds }) {
  restarting = true;
  try {
    console.log(paint.yellow(`\nrestart requested (${target}); starting in ${delaySeconds}s`));
    await sleep(delaySeconds * 1000);
    await ensureBuild(env(), { apps: target === "all" ? ["core", "ui"] : [target] }); // only what restarts
    for (const app of target === "all" ? ["core", "ui"] : [target]) {
      await stopApp(app);
      await relaunch(app); // core: migrate after the old version stopped, before the new one starts
      if (!(await waitFor(HEALTH[app], app === "core" ? 120_000 : 60_000))) throw new Error(`${app} did not become healthy`);
      ok(`${app} restarted`);
    }
  } catch (error) {
    console.error(paint.red(`restart failed: ${error.message}; see .viper/logs`));
  } finally { restarting = false; }
}

function watchRestartRequests() {
  setInterval(() => {
    if (stopping || restarting) return;
    const request = takeRestartRequest();
    if (request) void restart(request);
  }, 1000).unref();
}

function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  if (WINDOWS) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else { try { process.kill(-child.pid, "SIGTERM"); } catch { /* gone */ } }
}

function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  console.log(paint.dim("\nStopping Viper Pro..."));
  for (const { child } of supervised.values()) killTree(child);
  setTimeout(() => process.exit(code), 500);
}
process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

async function main() {
  if (!setupDone()) {
    // Also after a git pull or engine repack: the lockfile changed, so installed dependencies no longer match it.
    throw new LaunchError(fs.existsSync(path.join(ROOT, "apps", "core", "node_modules"))
      ? "Dependencies are out of date (package-lock changed, e.g. after git pull). Run `npm run setup`, then start again."
      : "Viper Pro is not set up yet. Run the launcher once (npm run dev), finish onboarding, then use npm start.");
  }
  const values = env();
  console.log(paint.bold("\nViper Pro (production)\n"));
  if (args.includes("--build-only")) {
    const built = await ensureBuild(values, { force: args.includes("--rebuild") });
    // Next rewrites .next: a UI that was running (dev or production) can fail on pages it had not loaded yet.
    if (built && await HEALTH.ui()) warn("A UI was running during the build: run `viper restart` so it serves the new build.");
    return;
  }
  // A health check alone misses a supervisor whose core is down (crash pause, restart): a second one would start a
  // core that fights the first for the singleton lock and leaves both unhealthy.
  const other = runningSupervisor();
  if (other && other.pid !== process.pid) {
    throw new LaunchError(`Viper Pro is already supervised (${other.mode}, pid ${other.pid}). Use \`viper restart\` or stop it first (\`viper stop\`).`);
  }
  if (await HEALTH.core() || await HEALTH.ui()) throw new LaunchError(`Viper Pro is already running (core :${corePort()} or UI :${uiPort()}). Stop it first (\`viper stop\`).`);
  await ensureBuild(values, { force: args.includes("--rebuild") });
  step("Migrating the database");
  await migrate();

  step("Starting core");
  launch("core");
  if (!(await waitFor(HEALTH.core, 120_000))) throw new LaunchError(`core did not become ready on :${corePort()}; see .viper/logs/core.log`);
  ok(`core ready on 127.0.0.1:${corePort()}`);
  step("Starting UI");
  launch("ui");
  if (!(await waitFor(HEALTH.ui, 60_000))) throw new LaunchError(`UI did not start on :${uiPort()}; see .viper/logs/ui.log`);
  registerSupervisor("production");
  watchRestartRequests();
  const url = values.VIPER_PUBLIC_URL?.trim() || `http://localhost:${uiPort()}`;
  console.log(`\n${paint.green("Viper Pro is running:")} ${paint.bold(url)}  ${paint.dim("(Ctrl+C to stop; `viper restart` restarts it)")}\n`);
  if (args.includes("--open")) openBrowser(url);
}

main().catch((error) => {
  console.error(`\n${paint.red("Viper Pro did not start:")} ${error instanceof LaunchError ? error.message : error?.stack ?? error}\n`);
  if (supervised.size) stopAll(1); else process.exit(1);
});
