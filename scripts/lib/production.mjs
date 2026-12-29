// Production build for `npm start` (scripts/start.mjs) and `npm run build`: compiles core (dist/) and the UI (Next
// standalone server), and knows when that build is stale. Plain Node, no dependencies.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ROOT, ok, run, step } from "./launch.mjs";
import { CORE_INPUTS, coreInputsHash, hashSource, recordedInputs } from "../../apps/core/scripts/build-inputs.mjs";

export const UI_DIR = path.join(ROOT, "apps", "ui");
export const CORE_DIR = path.join(ROOT, "apps", "core");
const STANDALONE = path.join(UI_DIR, ".next", "standalone");
export const CORE_MAIN = path.join(CORE_DIR, "dist", "main.js");
const STAMP = path.join(ROOT, ".viper", "state", "build.json");
/**
 * The UI runs from a copy of each build (a "release"), not from .next/standalone: on Windows a running server locks
 * its folder, so `next build` could not replace it and a restart with a rebuild always failed (EBUSY). With releases
 * the next build writes .next freely while the old release keeps serving; the restart then switches over.
 */
const RELEASES = path.join(ROOT, ".viper", "releases");

/** server.js of the current UI release, or null when there is none yet. */
export function uiServer(stamp = readStamp()) {
  return stamp?.uiRelease ? path.join(RELEASES, stamp.uiRelease, "server.js") : null;
}

/**
 * Values Next bakes into the build: the /viper-api rewrite target, NEXT_PUBLIC_* for the browser, and next.config `env`.
 * When one changes the running UI would still use the old one, so it forces a rebuild.
 */
const BAKED = /^(VIPER_HOST_URL|VIPER_PRO_PORT|STANDALONE_AUTH|LAUNCHPAD_URL|LAUNCHPAD_ACCOUNT_TYPE|NEXT_PUBLIC_\w+)$/;
const SOURCES = [
  ["apps/core", CORE_INPUTS],
  ["apps/ui", ["src", "loader", "public", "package.json", "package-lock.json", "next.config.ts", "tsconfig.json", "postcss.config.mjs"]],
];
/** Written by the build itself (build:embed bundles loader/ into it): counting it would make every build stale. */
const GENERATED = new Set([path.join(ROOT, "apps", "ui", "public", "embed")]);

/** Newest modification time below `target` (file or directory), skipping build output and dependencies. */
function newest(target) {
  let stat;
  try { stat = fs.statSync(target); } catch { return 0; }
  if (!stat.isDirectory()) return stat.mtimeMs;
  let latest = 0;
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".next" || entry.name === "dist") continue;
    if (GENERATED.has(path.join(target, entry.name))) continue;
    latest = Math.max(latest, newest(path.join(target, entry.name)));
  }
  return latest;
}

/** What the current build has to match: Core inputs, UI change times and baked environment values. */
export function buildFingerprint(env) {
  const sources = Object.fromEntries(SOURCES.map(([app, entries]) => [app, Math.max(...entries.map((entry) => newest(path.join(ROOT, app, entry))))]));
  const baked = Object.fromEntries(Object.entries(env).filter(([key]) => BAKED.test(key)).sort(([a], [b]) => a.localeCompare(b)));
  const ui = createHash("sha256");
  for (const entry of SOURCES[1][1]) hashSource(ui, UI_DIR, entry, GENERATED);
  return { sources, core: coreInputsHash(CORE_DIR), ui: ui.digest("hex"), env: createHash("sha256").update(JSON.stringify(baked)).digest("hex").slice(0, 16) };
}

const APP_DIR = { core: "apps/core", ui: "apps/ui" };
const ALL_APPS = ["core", "ui"];

/** Why each of `apps` needs a rebuild ({ app: reasons }); apps that are current are left out. */
export function staleApps(env, apps = ALL_APPS, stamp = readStamp()) {
  const now = buildFingerprint(env);
  const stale = {};
  // What dist/ says about itself wins over the stamp of this machine: dist/ may have been built in another checkout.
  const recorded = recordedInputs(path.dirname(CORE_MAIN));
  for (const app of apps) {
    const reasons = [];
    const built = app === "core" ? fs.existsSync(CORE_MAIN) : Boolean(uiServer(stamp) && fs.existsSync(uiServer(stamp)));
    if (!built) reasons.push(`${app} is not built`);
    else if (!stamp?.sources && !(app === "core" && recorded)) reasons.push("no build record");
    else if (app === "core" && now.core !== (recorded ?? stamp.core)) reasons.push("Core build inputs changed since the last build");
    else if (app === "ui" && now.ui !== stamp.ui) reasons.push("UI build inputs changed since the last build");
    // Only the UI bakes .env values in (rewrite target, NEXT_PUBLIC_*); core reads its settings at start.
    else if (app === "ui" && now.env !== stamp.env) reasons.push("build-time settings in .env changed (core address, auth mode or NEXT_PUBLIC_*)");
    if (reasons.length) stale[app] = reasons;
  }
  return stale;
}

/** Why a rebuild is needed (empty = the build is current). */
export function staleReasons(env, stamp = readStamp()) { return Object.values(staleApps(env, ALL_APPS, stamp)).flat(); }

function readStamp() { try { return JSON.parse(fs.readFileSync(STAMP, "utf8")); } catch { return null; } }

/**
 * Builds the given apps (core: dist/; UI: Next standalone + a new release), and records their fingerprints. Per app,
 * so `viper restart ui` is not blocked by core code that does not compile at the moment (and does not rebuild core).
 */
export async function build(env, apps = ALL_APPS) {
  const fingerprint = buildFingerprint(env); // taken before building: edits made during the build count as changes
  const previous = readStamp() ?? {};
  const stamp = { ...previous, sources: { ...previous.sources }, builtAt: new Date().toISOString() };
  if (apps.includes("core")) {
    step("Building core");
    await run("npm", ["--prefix", "apps/core", "run", "build", "--silent"]);
    if (buildFingerprint(env).core !== fingerprint.core) throw new Error("Core inputs changed during compilation. Build again before restarting.");
    stamp.core = fingerprint.core;
    stamp.sources[APP_DIR.core] = fingerprint.sources[APP_DIR.core];
  }
  if (apps.includes("ui")) {
    step("Building UI (this takes a minute)");
    await run("npm", ["--prefix", "apps/ui", "run", "build", "--silent"]);
    if (buildFingerprint(env).ui !== fingerprint.ui) throw new Error("UI inputs changed during compilation. Build again before restarting.");
    Object.assign(stamp, { uiRelease: release(), env: fingerprint.env, ui: fingerprint.ui });
    stamp.sources[APP_DIR.ui] = fingerprint.sources[APP_DIR.ui];
  }
  fs.mkdirSync(path.dirname(STAMP), { recursive: true });
  fs.writeFileSync(STAMP, JSON.stringify(stamp, null, 2));
  if (apps.includes("ui")) pruneReleases(stamp.uiRelease);
  ok(`production build ready (${apps.join(" + ")}${apps.includes("ui") ? `, UI release ${stamp.uiRelease}` : ""})`);
}

/**
 * Copies the standalone server plus what it does not include (.next/static and public, served from next to
 * server.js) into a new release folder; returns its name.
 */
function release() {
  const name = `ui-${Date.now()}`;
  const target = path.join(RELEASES, name);
  fs.cpSync(STANDALONE, target, { recursive: true });
  fs.cpSync(path.join(UI_DIR, ".next", "static"), path.join(target, ".next", "static"), { recursive: true });
  if (fs.existsSync(path.join(UI_DIR, "public"))) fs.cpSync(path.join(UI_DIR, "public"), path.join(target, "public"), { recursive: true });
  return name;
}

/** Removes older releases; one still serving (locked on Windows) stays and goes on a later build. */
function pruneReleases(keep) {
  for (const name of fs.existsSync(RELEASES) ? fs.readdirSync(RELEASES) : []) {
    if (name !== keep) { try { fs.rmSync(path.join(RELEASES, name), { recursive: true, force: true }); } catch { /* in use */ } }
  }
}

/** Matches the command line of a production core or UI process (as opposed to `npm run dev`). */
export const PRODUCTION_PROCESS = /dist[\\/]main\.js|standalone[\\/]server\.js|releases[\\/]ui-\d+[\\/]server\.js/;

/**
 * How to run an app from the production build. The UI listens on VIPER_UI_HOST (default loopback; a reverse proxy goes
 * in front, see deploy/). Both get the merged .env values, since neither standalone server reads the root .env itself.
 */
export function productionCommand(app, env) {
  const values = { ...env, NODE_ENV: "production" };
  if (app === "core") return { cmd: process.execPath, args: [CORE_MAIN], cwd: CORE_DIR, env: values };
  const server = uiServer();
  if (!server) throw new Error("the UI has no production build yet: run npm run build");
  // Keep an identifiable parent when Next replaces the process title on Unix.
  const args = process.platform === "win32" ? [server] : [path.join(ROOT, "scripts", "lib", "ui-production.mjs"), server];
  return { cmd: process.execPath, args, cwd: path.dirname(server),
    env: { ...values, PORT: env.VIPER_UI_PORT?.trim() || "3100", HOSTNAME: env.VIPER_UI_HOST?.trim() || "127.0.0.1" } };
}

/** Why a needed Core rebuild cannot work here (a server installed without compiler packages); undefined when nothing is in the way. */
export function buildBlocker(env, apps = ALL_APPS) {
  if (!apps.includes("core") || fs.existsSync(path.join(CORE_DIR, "node_modules", "@types", "node"))) return undefined;
  const reasons = staleApps(env, ["core"]).core;
  return reasons && `Core needs a rebuild (${reasons.join("; ")}), but the compiler packages are not installed here. `
    + "Build in a checkout of the same commit with `npm ci && npm run build` and put its dist/ in apps/core, or use update.sh.";
}

/** Builds `apps` (default both) only when needed; returns whether it built. */
export async function ensureBuild(env, { force = false, apps = ALL_APPS } = {}) {
  const stale = force ? Object.fromEntries(apps.map((app) => [app, ["requested"]])) : staleApps(env, apps);
  const needed = apps.filter((app) => stale[app]);
  if (needed.length === 0) { ok(`production build is current (${apps.join(" + ")})`); return false; }
  step(`Production build needed: ${needed.flatMap((app) => stale[app]).join("; ")}`);
  await build(env, needed);
  return true;
}
