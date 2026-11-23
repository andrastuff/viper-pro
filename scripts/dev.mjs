// Starts Viper Pro for development: core (:4400) + UI (:3100) in one terminal, then opens the browser.
//   npm run dev                 runs setup first when needed, reuses a core/UI that is already running
//   npm run dev -- --no-open    do not open the browser (also VIPER_NO_BROWSER=1)
// Ctrl+C stops what this script started (whole process trees, also on Windows); it never stops a server it reused.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import readline from "node:readline";
import path from "node:path";
import { LaunchError, ROOT, WINDOWS, ok, openBrowser, paint, probe, readEnv, run, setupDone, step, waitFor } from "./lib/launch.mjs";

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
    console.log(`${tint(label)} ${paint.red(`stopped unexpectedly (exit ${code}); stopping Viper Pro. Run the launcher again.`)}`);
    stopAll(1);
  });
  children.push(child);
  return child;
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

async function main() {
  if (!setupDone()) {
    step("First start: running setup");
    await run(process.execPath, [path.join(ROOT, "scripts", "setup.mjs")]);
  }
  const env = { ...readEnv(), ...process.env };
  const coreUrl = `http://127.0.0.1:${env.VIPER_PRO_PORT || 4400}`;
  const uiUrl = "http://localhost:3100";
  // /health/ready is public: 200 = ready, 503 = starting (401 = an older core that still wants a token: answering).
  const coreUp = async () => [200, 401].includes(await probe(`${coreUrl}/health/ready`));
  // The UI listens on 127.0.0.1 by default (VIPER_UI_HOST); the browser still opens localhost (one cookie origin).
  const uiUp = async () => (await probe("http://127.0.0.1:3100")) > 0;

  console.log(paint.bold("\nViper Pro\n"));
  let core, ui;
  if (await coreUp()) ok(`core already running at ${coreUrl} (reused)`);
  else {
    step("Starting core");
    await run("npm", ["--prefix", "apps/core", "run", "db:migrate", "--silent"]);
    core = start("core", "[core]", paint.cyan);
  }
  if (await uiUp()) ok(`UI already running at ${uiUrl} (reused)`);
  else { step("Starting UI"); ui = start("ui", "[ui]  ", paint.magenta); }

  // Stop waiting as soon as a server we started exits (e.g. port taken or another core holds the singleton lock).
  const exited = (child) => child !== undefined && child.exitCode !== null;
  await waitFor(async () => exited(core) || await coreUp(), 120_000);
  if (!(await coreUp())) throw new LaunchError(`core did not become ready at ${coreUrl}; see the [core] lines above.`);
  await waitFor(async () => exited(ui) || await uiUp(), 180_000);
  if (!(await uiUp())) throw new LaunchError(`UI did not start at ${uiUrl}; see the [ui] lines above.`);
  const target = await startPage(coreUrl, uiUrl);
  console.log(`\n${paint.green("Viper Pro is ready:")} ${paint.bold(target.url)}  ${paint.dim("(Ctrl+C to stop)")}`);
  if (target.code) console.log(`${paint.yellow("First start:")} create the owner account in the browser. Setup code: ${paint.bold(target.code)}`);
  console.log("");
  if (!process.argv.includes("--no-open") && !env.VIPER_NO_BROWSER) openBrowser(target.url);
  if (!children.length) process.exit(0); // everything was already running: nothing to supervise
}

/**
 * First start (no owner yet, PLAN-AUTH-ONBOARDING): open the setup wizard with the one-time code core wrote to
 * .viper/state/setup-code.json (URL fragment: never sent to a server). Otherwise the chat, which asks for sign-in.
 */
async function startPage(coreUrl, uiUrl) {
  try {
    const response = await fetch(`${coreUrl}/api/pro/setup/status`, { signal: AbortSignal.timeout(3000) });
    const status = response.ok ? await response.json() : {};
    if (!status.needsSetup) return { url: `${uiUrl}/chat` };
    // Owner exists, onboarding unfinished: sign in, then the wizard continues at the saved step.
    if (status.phase === "continue") return { url: `${uiUrl}/login?reason=continue&next=%2Fsetup` };
    const { code } = JSON.parse(fs.readFileSync(path.join(ROOT, ".viper", "state", "setup-code.json"), "utf8"));
    return { url: `${uiUrl}/setup#code=${encodeURIComponent(code)}`, code };
  } catch { return { url: `${uiUrl}/chat` }; }
}

main().catch((error) => {
  console.error(`\n${paint.red("Viper Pro did not start:")} ${error instanceof LaunchError ? error.message : error?.stack ?? error}\n`);
  children.forEach(killTree);
  process.exit(1);
});
