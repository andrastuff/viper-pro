// Starts Viper Pro in production mode: compiled core (apps/core/dist) + the UI's standalone Next server.
//   npm start                 build when stale, migrate, start both, keep them running (restart on crash)
//   npm start -- --open       also open the browser (off by default: production usually runs on a server)
//   npm run build             build only (also: npm start -- --rebuild to force a fresh build before starting)
// Logs go to the terminal and to .viper/logs/<app>.log. Ctrl+C (or SIGTERM from systemd) stops both.
// `viper restart` (scripts/service.mjs) is recognized through .viper/state/restart.json and not treated as a crash.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { LaunchError, ROOT, WINDOWS, ok, openBrowser, paint, readEnv, run, setupDone, step, waitFor, warn } from "./lib/launch.mjs";
import { ensureBuild, productionCommand } from "./lib/production.mjs";

const LOGS = path.join(ROOT, ".viper", "logs");
const RESTART_MARKER = path.join(ROOT, ".viper", "state", "restart.json");
const MAX_CRASHES = 5;            // within CRASH_WINDOW_MS: give up instead of a restart loop
const CRASH_WINDOW_MS = 5 * 60_000;
const args = process.argv.slice(2);
let stopping = false;
const supervised = new Map();     // app -> { child, crashes: number[] }

const env = () => ({ ...readEnv(), ...process.env, NODE_ENV: "production" });

function launch(app, tint) {
  const spec = productionCommand(app, env());
  fs.mkdirSync(LOGS, { recursive: true });
  const file = fs.createWriteStream(path.join(LOGS, `${app}.log`), { flags: "a" });
  const child = spawn(spec.cmd, spec.args, { cwd: spec.cwd, env: spec.env, stdio: ["ignore", "pipe", "pipe"], detached: !WINDOWS, windowsHide: true });
  const label = tint(`[${app}]`.padEnd(6));
  for (const stream of [child.stdout, child.stderr]) {
    readline.createInterface({ input: stream }).on("line", (line) => { console.log(`${label} ${line}`); file.write(`${line}\n`); });
  }
  const entry = supervised.get(app) ?? { crashes: [] };
  entry.child = child;
  supervised.set(app, entry);
  child.on("exit", (code, signal) => { file.end(); onExit(app, tint, code ?? signal); });
  return child;
}

/** A crash is restarted after a growing pause; too many in a short time stops Viper Pro with a clear message. */
function onExit(app, tint, reason) {
  if (stopping) return;
  if (restartRequested()) { console.log(`${tint(`[${app}]`)} ${paint.yellow("stopped by `viper restart`")}`); return maybeDone(); }
  const entry = supervised.get(app);
  const now = Date.now();
  entry.crashes = [...entry.crashes.filter((at) => now - at < CRASH_WINDOW_MS), now];
  if (entry.crashes.length > MAX_CRASHES) {
    console.error(paint.red(`${app} crashed ${entry.crashes.length} times in 5 minutes (last: ${reason}); stopping. See .viper/logs/${app}.log`));
    return stopAll(1);
  }
  const pause = Math.min(30, 2 ** entry.crashes.length);
  console.error(paint.yellow(`${app} exited (${reason}); restarting in ${pause}s`));
  setTimeout(() => { if (!stopping) launch(app, tint); }, pause * 1000);
}

function restartRequested() {
  try { return Date.now() - Date.parse(JSON.parse(fs.readFileSync(RESTART_MARKER, "utf8")).at) < 120_000; } catch { return false; }
}

/** `viper restart` took over both apps (it runs them detached): nothing left to supervise here. */
function maybeDone() {
  if ([...supervised.values()].every(({ child }) => child.exitCode !== null || child.signalCode !== null)) {
    console.log(paint.dim("Both apps were handed to `viper restart`; this supervisor exits."));
    process.exit(0);
  }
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

async function healthy(url, check) {
  try { const response = await fetch(url, { signal: AbortSignal.timeout(3000) }); return response.ok && check(await response.json()); } catch { return false; }
}

async function main() {
  if (!setupDone()) throw new LaunchError("Viper Pro is not set up yet. Run the launcher once (npm run dev), finish onboarding, then use npm start.");
  const values = env();
  const corePort = values.VIPER_PRO_PORT || 4400;
  const coreUp = () => healthy(`http://127.0.0.1:${corePort}/health/ready`, (body) => body.ready === true);
  const uiUp = () => healthy("http://127.0.0.1:3100/api/health", (body) => body.service === "viper-pro-ui");
  console.log(paint.bold("\nViper Pro (production)\n"));
  if (args.includes("--build-only")) {
    const built = await ensureBuild(values, { force: args.includes("--rebuild") });
    // Next rewrites .next: a UI that was running (dev or production) can fail on pages it had not loaded yet.
    if (built && await uiUp()) warn("A UI was running during the build: run `viper restart` so it serves the new build.");
    return;
  }
  if (await coreUp() || await uiUp()) throw new LaunchError(`Viper Pro is already running (core :${corePort} or UI :3100). Stop it first (\`viper stop\`).`);
  await ensureBuild(values, { force: args.includes("--rebuild") });
  step("Migrating the database");
  await run("npm", ["--prefix", "apps/core", "run", "db:migrate:prod", "--silent"]);

  step("Starting core");
  launch("core", paint.cyan);
  if (!(await waitFor(coreUp, 120_000))) throw new LaunchError(`core did not become ready on :${corePort}; see .viper/logs/core.log`);
  ok(`core ready on 127.0.0.1:${corePort}`);
  step("Starting UI");
  launch("ui", paint.magenta);
  if (!(await waitFor(uiUp, 60_000))) throw new LaunchError("UI did not start on :3100; see .viper/logs/ui.log");
  const url = values.VIPER_PUBLIC_URL?.trim() || "http://localhost:3100";
  console.log(`\n${paint.green("Viper Pro is running:")} ${paint.bold(url)}  ${paint.dim("(Ctrl+C to stop)")}\n`);
  if (args.includes("--open")) openBrowser(url);
}

main().catch((error) => {
  console.error(`\n${paint.red("Viper Pro did not start:")} ${error instanceof LaunchError ? error.message : error?.stack ?? error}\n`);
  if (supervised.size) stopAll(1); else process.exit(1);
});
