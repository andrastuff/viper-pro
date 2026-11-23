// Starts Viper Pro for development: core (:4400) + UI (:3100) in one terminal, then opens the browser.
//   npm run dev                 runs setup first when needed, reuses a core/UI that is already running
//   npm run dev -- --no-open    do not open the browser (also VIPER_NO_BROWSER=1)
// Ctrl+C stops what this script started (whole process trees, also on Windows); it never stops a server it reused.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import readline from "node:readline";
import path from "node:path";
import { LaunchError, ROOT, WINDOWS, markSetupDone, ok, openBrowser, paint, readEnv, run, setupDone, step, waitFor, warn, workspaceRoot } from "./lib/launch.mjs";
import { databaseDriver, migrateDatabase, requireDatabaseDriver } from "./lib/database-config.mjs";
import { startDatabaseWizard } from "./lib/database-wizard.mjs";

const children = [];
let stopping = false;

/** Starts `npm run dev` of an app with prefixed, colored output lines. */
function start(app, label, tint) {
  const child = spawn("npm", ["--prefix", `apps/${app}`, "run", "dev"], {
    cwd: ROOT, shell: WINDOWS, detached: !WINDOWS, stdio: ["ignore", "pipe", "pipe"],
    // Keep colors through the pipe in a real terminal, but never fight an explicit NO_COLOR.
    env: process.stdout.isTTY && !process.env.NO_COLOR ? { ...process.env, FORCE_COLOR: "1" } : process.env,
  });
  for (const stream of [child.stdout, child.stderr]) {
    readline.createInterface({ input: stream }).on("line", (line) => console.log(`${tint(label)} ${line}`));
  }
  // A supervised server that dies on its own takes the rest down with a clear error (exit 1), so a launcher window
  // stays open on the message instead of looking like a normal stop.
  child.on("exit", (code) => {
    if (stopping) return;
    if (restartRequested()) {
      // Only this app is being restarted (by scripts/service.mjs); leave the other one running.
      console.log(`${tint(label)} ${paint.yellow("stopped by `viper restart`; it continues in the background (logs: .viper/logs).")}`);
      if (children.every((other) => other.exitCode !== null || other.signalCode !== null)) process.exit(0);
      return;
    }
    console.log(`${tint(label)} ${paint.red(`stopped unexpectedly (exit ${code}); stopping Viper Pro. Run the launcher again.`)}`);
    stopAll(1);
  });
  child.on("error", (error) => {
    if (!stopping) { console.error(`${label} could not start: ${error.message}`); stopAll(1); }
  });
  children.push(child);
  return child;
}

/** A restart requested via scripts/service.mjs in the last 2 minutes: the exit is intended, not a crash. */
function restartRequested() {
  try {
    const { at } = JSON.parse(fs.readFileSync(path.join(ROOT, ".viper", "state", "restart.json"), "utf8"));
    return Date.now() - Date.parse(at) < 120_000;
  } catch { return false; }
}

/** Kills a child and everything it started (npm → node → next/tsx workers). */
function killTree(child) {
  if (child.exitCode !== null || !child.pid) return;
  if (WINDOWS) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else { try { process.kill(-child.pid, "SIGTERM"); } catch { /* already gone */ } }
}

function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  if (children.length) console.log(paint.dim("\nStopping Viper Pro..."));
  children.forEach(killTree);
  setTimeout(() => process.exit(code), 300);
}
process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

async function prepareLaunch() {
  const initialEnv = { ...readEnv(), ...process.env };
  const driver = databaseDriver(initialEnv);
  const open = !process.argv.includes("--no-open") && !initialEnv.VIPER_NO_BROWSER;
  const setup = path.join(ROOT, "scripts", "setup.mjs");
  if (!driver) {
    step("Preparing first run");
    await run(process.execPath, [setup, "--prepare-only"]);
    const wizard = await startDatabaseWizard();
    console.log(`\nOpen database setup: ${wizard.url}\n`);
    if (open) openBrowser(wizard.url);
    await wizard.selected;
    markSetupDone();
    return { wizard, open, migrated: true };
  }
  requireDatabaseDriver(driver);
  if (!setupDone()) {
    step("First start: running setup");
    await run(process.execPath, [setup]);
    return { open, migrated: true };
  }
  return { open, migrated: false };
}

async function main() {
  const startup = await prepareLaunch();
  const env = { ...readEnv(), ...process.env };
  const coreUrl = `http://127.0.0.1:${env.VIPER_PRO_PORT || 4400}`;
  const uiPort = env.VIPER_UI_PORT?.trim() || "3100";
  const uiUrl = `http://localhost:${uiPort}`;
  const coreUp = async () => {
    try {
      const response = await fetch(`${coreUrl}/health/ready`, { signal: AbortSignal.timeout(3000) });
      const body = await response.json();
      return response.ok && body.ready === true && body.code === "ready";
    } catch { return false; }
  };
  // UI identity is independent of the setup page and core readiness.
  const uiUp = async () => {
    try {
      const response = await fetch(`http://127.0.0.1:${uiPort}/api/health`, {
        signal: AbortSignal.timeout(3000), redirect: "error",
      });
      return response.status === 200 && (await response.json())?.service === "viper-pro-ui";
    } catch { return false; }
  };

  console.log(paint.bold("\nViper Pro\n"));
  let core, ui;
  if (await coreUp()) ok(`core already running at ${coreUrl} (reused)`);
  else {
    step("Starting core");
    if (!startup.migrated) await migrateDatabase();
    core = start("core", "[core]", paint.cyan);
  }
  if (await uiUp()) ok(`UI already running at ${uiUrl} (reused)`);
  else { step("Starting UI"); ui = start("ui", "[ui]  ", paint.magenta); }

  // Stop waiting as soon as a server we started exits (e.g. port taken or another core holds the singleton lock).
  const exited = (child) => child !== undefined && (child.exitCode !== null || child.signalCode !== null);
  await waitFor(async () => exited(core) || await coreUp(), 120_000);
  if (!(await coreUp())) throw new LaunchError(`core did not become ready at ${coreUrl}; see the [core] lines above.`);
  await waitFor(async () => exited(ui) || await uiUp(), 180_000);
  if (!(await uiUp())) throw new LaunchError(`UI did not start at ${uiUrl}; see the [ui] lines above.`);
  const target = await startPage(coreUrl, uiUrl, env);
  console.log(`\n${paint.green("Viper Pro is ready:")} ${paint.bold(target.url)}  ${paint.dim("(Ctrl+C to stop)")}`);
  if (target.code) console.log(`${paint.yellow("First start:")} create the owner account in the browser. Setup code: ${paint.bold(target.code)}`);
  console.log("");
  if (startup.wizard) startup.wizard.finish(target.url);
  else if (startup.open) openBrowser(target.url);
}

/**
 * First start (no owner yet, PLAN-AUTH-ONBOARDING): open the setup wizard with the one-time code core wrote to
 * .viper/state/setup-code.json (URL fragment: never sent to a server). Otherwise the chat, which asks for sign-in.
 */
async function startPage(coreUrl, uiUrl, env) {
  try {
    const response = await fetch(`${coreUrl}/api/pro/setup/status`, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error(`setup status returned HTTP ${response.status}`);
    const status = await response.json();
    if (typeof status.needsSetup !== "boolean") throw new Error("invalid setup status");
    if (!status.needsSetup) return { url: `${uiUrl}/chat` };
    // Owner exists, onboarding unfinished: sign in, then the wizard continues at the saved step.
    if (status.phase === "continue") return { url: `${uiUrl}/login?reason=continue&next=%2Fsetup` };
    if (status.phase !== "account") throw new Error("unknown setup phase");
    try {
      const { code } = JSON.parse(fs.readFileSync(path.join(workspaceRoot(env), ".viper", "state", "setup-code.json"), "utf8"));
      if (typeof code !== "string" || !code) throw new Error("missing code");
      return { url: `${uiUrl}/setup#code=${encodeURIComponent(code)}`, code };
    } catch {
      warn("Could not read the setup code. Open the setup page and use the code in the core terminal if requested.");
      return { url: `${uiUrl}/setup` };
    }
  } catch (error) {
    throw new LaunchError(`Cannot determine onboarding status: ${error.message}. Check the core logs and run the launcher again.`);
  }
}

main().catch((error) => {
  console.error(`\n${paint.red("Viper Pro did not start:")} ${error instanceof LaunchError ? error.message : error?.stack ?? error}\n`);
  children.forEach(killTree);
  process.exit(1);
});
