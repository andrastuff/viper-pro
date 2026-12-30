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
import { covers, pendingRestartTarget, registerSupervisor, runningSupervisor, takeRestartRequest } from "./lib/supervisor-control.mjs";
import { countActiveRuns, waitUntilIdle } from "./lib/active-runs.mjs";
import { prepareLaunch, startPage } from "./lib/first-start.mjs";

const LOGS = path.join(ROOT, ".viper", "logs");
const MAX_CRASHES = 5;            // within CRASH_WINDOW_MS: give up instead of a restart loop
const CRASH_WINDOW_MS = 5 * 60_000;
const TINTS = { core: paint.cyan, ui: paint.magenta };
const args = process.argv.slice(2);
let stopping = false;
let restarting = false;           // crash restarts are held back: the restart in flight launches the app itself
let handlingRequest = false;      // one `viper restart` at a time, including its wait for active runs
const supervised = new Map();     // app -> { child, crashes: number[], expected: boolean }
const pending = new Set();        // apps with a relaunch in flight, so two timers cannot start two copies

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
  setTimeout(() => retryLater(app), pause * 1000);
}

/**
 * Restarts a crashed app, but never twice and never while a restart is in flight. Before, a crash during `viper restart`
 * (a UI crash during a core restart, or the new core dying while its health check ran) was dropped and the app stayed
 * down while the supervisor looked healthy.
 */
function retryLater(app) {
  if (stopping) return;
  if (restarting) { setTimeout(() => retryLater(app), 5000); return; } // the restart in flight launches it itself
  const entry = supervised.get(app);
  if (!entry || entry.expected || running(entry.child)) return; // back already, or stopped on purpose meanwhile
  if (pending.has(app)) return;
  pending.add(app);
  relaunch(app)
    .catch((error) => { console.error(paint.red(`${app} restart failed: ${error.message}`)); onExit(app, "migration failed"); })
    .finally(() => pending.delete(app));
}

/** Stops one app on purpose and waits until it is gone (escalating when it ignores SIGTERM). */
async function stopApp(app) {
  const entry = supervised.get(app);
  const child = entry?.child;
  if (!running(child)) return;
  entry.expected = true;
  if (!(await terminate(child))) throw new Error(`${app} (pid ${child.pid}) did not stop`);
}

/**
 * `viper restart` (also called by Viper itself): rebuild while the old version still serves, then replace core first
 * and the UI second, each waited for. An app that was stopped for the restart is always started again: before, a
 * failing migration (or a slow health check) left that app down for good, because nothing else was going to start it.
 */
async function restart({ target, delaySeconds, waitIdleSeconds }) {
  handlingRequest = true;
  restarting = true;
  const apps = target === "all" ? ["core", "ui"] : [target];
  const stopped = [];
  let failure;
  try {
    console.log(paint.yellow(`\nrestart requested (${target}); starting in ${delaySeconds}s`));
    await sleep(delaySeconds * 1000);
    await ensureBuild(env(), { apps }); // only what restarts
    if (apps.includes("core") && waitIdleSeconds > 0 && !(await clearToStop(target, waitIdleSeconds))) return;
    for (const app of apps) {
      // Recorded before stopping: stopApp() marks the app expected and can throw when the process will not die.
      // Pushed afterwards, such an app was neither restarted here nor recovered below, and stayed down for good.
      stopped.push(app);
      await settlePending(app);
      await stopApp(app);
      await relaunch(app); // core: migrate after the old version stopped, before the new one starts
      if (!(await waitFor(HEALTH[app], app === "core" ? 120_000 : 60_000))) throw new Error(`${app} did not become healthy`);
      ok(`${app} restarted`);
    }
  } catch (error) {
    failure = error;
    console.error(paint.red(`restart failed: ${error.message}; see .viper/logs`));
  } finally {
    restarting = false;
    handlingRequest = false;
    // Migrations fail on a real problem (database down, newer schema): say so once and try again in the background,
    // where the crash protection (MAX_CRASHES) takes over instead of a silently dead app.
    const why = failure ? `after a failed restart: ${failure.message}` : "it did not come back";
    for (const app of stopped) await recover(app, why);
  }
}

/** Waits for active runs. Nothing is stopped yet, so an app that crashes meanwhile is restarted as usual. */
async function clearToStop(target, limitSeconds) {
  restarting = false;
  const outcome = await waitUntilIdle({ limitSeconds, count: () => countActiveRuns(env()), log: (line) => console.log(paint.yellow(line)),
    superseded: () => stopping || covers(pendingRestartTarget(), target) });
  restarting = true;
  if (outcome !== "idle") warn(`restart (${target}) skipped: ${outcome === "busy" ? `runs still active after ${limitSeconds}s` : "a newer restart took over"}; nothing was stopped`);
  return outcome === "idle";
}

/**
 * Waits for a crash-restart of `app` that is already running (retryLater) before touching it: two launches of the same
 * app would fight for the port and core's singleton lock.
 */
async function settlePending(app) {
  const deadline = Date.now() + 120_000;
  while (pending.has(app) && Date.now() < deadline) await sleep(250);
  if (pending.has(app)) warn(`${app} is still being restarted by the crash handler; restarting it anyway`);
}

/** After a restart that did not end healthy: leave the app in the crash-protection path, never silently down. */
async function recover(app, why) {
  if (stopping) return;
  const entry = supervised.get(app);
  if (!entry) return;
  if (running(entry.child)) {
    if (await HEALTH[app]()) return; // healthy after all: nothing to do
    warn(`${app} is up but not healthy (${why}); stopping it`);
    entry.expected = true; // this exit is ours: counting it would push MAX_CRASHES towards stopping everything
    const gone = await terminate(entry.child);
    entry.expected = false;
    if (!gone) {
      console.error(paint.red(`${app} (pid ${entry.child.pid}) does not stop; see .viper/logs/${app}.log`));
      // Still not ours to start, but keep trying: a later attempt may find the process gone (or killable).
      setTimeout(() => retryLater(app), 60_000);
      return;
    }
  }
  // stopApp() marked it expected (our own stop); the app is wanted again now, so the crash path may start it.
  entry.expected = false;
  warn(`${app} is not running (${why}); restarting in 15s`);
  setTimeout(() => retryLater(app), 15_000);
}

function watchRestartRequests() {
  setInterval(() => {
    if (stopping || handlingRequest) return;
    const request = takeRestartRequest();
    if (request) void restart(request);
  }, 1000).unref();
}

const running = (child) => Boolean(child) && child.exitCode === null && child.signalCode === null;

/** Terminates a whole tree. Windows has no graceful signal for console apps, so taskkill /T /F is the only option. */
function killTree(child, signal = "SIGTERM") {
  if (!running(child) || !child.pid) return;
  if (WINDOWS) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else { try { process.kill(-child.pid, signal); } catch { /* gone */ } }
}

/**
 * Stops a tree and makes sure it is really gone: SIGTERM, then SIGKILL after `graceMs`. Without the second step a
 * child that ignores SIGTERM survived (as an orphan, once the supervisor exited) still holding the port and core's
 * singleton lock, and the next start came up unhealthy.
 */
async function terminate(child, graceMs = 15_000) {
  if (!running(child)) return true;
  killTree(child, "SIGTERM");
  const deadline = Date.now() + graceMs;
  while (running(child) && Date.now() < deadline) await sleep(200);
  if (running(child)) {
    warn(`${child.pid} ignored SIGTERM; killing it`);
    killTree(child, "SIGKILL");
    const hardDeadline = Date.now() + 5000;
    while (running(child) && Date.now() < hardDeadline) await sleep(100);
  }
  return !running(child);
}

function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  console.log(paint.dim("\nStopping Viper Pro..."));
  const children = [...supervised.values()].map(({ child }) => child).filter(running);
  killTreeAll(children).then(() => process.exit(code), () => process.exit(code));
}

/** SIGTERM to every tree at once, then wait (bounded) and SIGKILL what is left, so Ctrl+C leaves no orphans. */
async function killTreeAll(children) {
  for (const child of children) killTree(child, "SIGTERM");
  const deadline = Date.now() + 10_000;
  while (children.some(running) && Date.now() < deadline) await sleep(200);
  for (const child of children.filter(running)) killTree(child, "SIGKILL");
  const hardDeadline = Date.now() + 3000;
  while (children.some(running) && Date.now() < hardDeadline) await sleep(100);
}
process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

async function main() {
  if (args.includes("--build-only") && !setupDone()) {
    // Also after a git pull or engine repack: the lockfile changed, so installed dependencies no longer match it.
    throw new LaunchError(fs.existsSync(path.join(ROOT, "apps", "core", "node_modules"))
      ? "Dependencies are out of date (package-lock changed, e.g. after git pull). Run `npm run setup`, then start again."
      : "Viper Pro is not set up yet. Run the launcher once (npm run dev), finish onboarding, then use npm start.");
  }
  const open = args.includes("--open") && !args.includes("--no-open") && !env().VIPER_NO_BROWSER;
  const startup = args.includes("--build-only") ? undefined : await prepareLaunch(open);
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
  const uiUrl = (values.VIPER_PUBLIC_URL?.trim() || `http://localhost:${uiPort()}`).replace(/\/$/, "");
  const target = await startPage(`http://127.0.0.1:${corePort()}`, uiUrl, values);
  console.log(`\n${paint.green("Viper Pro is running:")} ${paint.bold(target.url)}  ${paint.dim("(Ctrl+C to stop; `viper restart` restarts it)")}\n`);
  if (target.code) console.log(`${paint.yellow("First start:")} create the owner account in the browser. Setup code: ${paint.bold(target.code)}`);
  if (startup?.wizard) startup.wizard.finish(target.url);
  else if (startup?.open) openBrowser(target.url);
}

main().catch((error) => {
  console.error(`\n${paint.red("Viper Pro did not start:")} ${error instanceof LaunchError ? error.message : error?.stack ?? error}\n`);
  if (supervised.size) stopAll(1); else process.exit(1);
});
