// Production build for `npm start` (scripts/start.mjs) and `npm run build`: compiles core (dist/) and the UI (Next
// standalone server), and knows when that build is stale. Plain Node, no dependencies.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ROOT, ok, run, step } from "./launch.mjs";

export const UI_DIR = path.join(ROOT, "apps", "ui");
export const CORE_DIR = path.join(ROOT, "apps", "core");
export const UI_SERVER = path.join(UI_DIR, ".next", "standalone", "server.js");
export const CORE_MAIN = path.join(CORE_DIR, "dist", "main.js");
const STAMP = path.join(ROOT, ".viper", "state", "build.json");

/**
 * Values Next bakes into the build: the /viper-api rewrite target, NEXT_PUBLIC_* for the browser, and next.config `env`.
 * When one changes the running UI would still use the old one, so it forces a rebuild.
 */
const BAKED = /^(VIPER_HOST_URL|VIPER_PRO_PORT|STANDALONE_AUTH|LAUNCHPAD_URL|LAUNCHPAD_ACCOUNT_TYPE|NEXT_PUBLIC_\w+)$/;
const SOURCES = [
  ["apps/core", ["src", "package-lock.json", "tsconfig.json", "tsconfig.build.json"]],
  ["apps/ui", ["src", "loader", "public", "package-lock.json", "next.config.ts", "tsconfig.json", "postcss.config.mjs"]],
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

/** What the current build has to match: source change times and the baked environment values. */
export function buildFingerprint(env) {
  const sources = Object.fromEntries(SOURCES.map(([app, entries]) => [app, Math.max(...entries.map((entry) => newest(path.join(ROOT, app, entry))))]));
  const baked = Object.fromEntries(Object.entries(env).filter(([key]) => BAKED.test(key)).sort(([a], [b]) => a.localeCompare(b)));
  return { sources, env: createHash("sha256").update(JSON.stringify(baked)).digest("hex").slice(0, 16) };
}

/** Why a rebuild is needed (empty = the build is current). */
export function staleReasons(env, stamp = readStamp()) {
  const reasons = [];
  if (!fs.existsSync(CORE_MAIN)) reasons.push("core is not built");
  if (!fs.existsSync(UI_SERVER)) reasons.push("UI is not built");
  if (reasons.length) return reasons;
  if (!stamp) return ["no build record"];
  const now = buildFingerprint(env);
  for (const [app, at] of Object.entries(now.sources)) if (at > (stamp.sources?.[app] ?? 0)) reasons.push(`${app} changed since the last build`);
  if (now.env !== stamp.env) reasons.push("build-time settings in .env changed (core address, auth mode or NEXT_PUBLIC_*)");
  return reasons;
}

function readStamp() { try { return JSON.parse(fs.readFileSync(STAMP, "utf8")); } catch { return null; } }

/** Builds core and UI, copies the UI's static files next to the standalone server, records the fingerprint. */
export async function build(env) {
  const fingerprint = buildFingerprint(env); // taken before building: edits made during the build count as changes
  step("Building core");
  await run("npm", ["--prefix", "apps/core", "run", "build", "--silent"]);
  step("Building UI (this takes a minute)");
  await run("npm", ["--prefix", "apps/ui", "run", "build", "--silent"]);
  copyStatic();
  fs.mkdirSync(path.dirname(STAMP), { recursive: true });
  fs.writeFileSync(STAMP, JSON.stringify({ ...fingerprint, builtAt: new Date().toISOString() }, null, 2));
  ok("production build ready");
}

/** Next's standalone server does not include .next/static and public; it serves them from next to server.js. */
function copyStatic() {
  const standalone = path.dirname(UI_SERVER);
  fs.rmSync(path.join(standalone, ".next", "static"), { recursive: true, force: true });
  fs.cpSync(path.join(UI_DIR, ".next", "static"), path.join(standalone, ".next", "static"), { recursive: true });
  fs.rmSync(path.join(standalone, "public"), { recursive: true, force: true });
  if (fs.existsSync(path.join(UI_DIR, "public"))) fs.cpSync(path.join(UI_DIR, "public"), path.join(standalone, "public"), { recursive: true });
}

/** Matches the command line of a production core or UI process (as opposed to `npm run dev`). */
export const PRODUCTION_PROCESS = /dist[\\/]main\.js|standalone[\\/]server\.js/;

/**
 * How to run an app from the production build. The UI listens on VIPER_UI_HOST (default loopback; a reverse proxy goes
 * in front, see deploy/). Both get the merged .env values, since neither standalone server reads the root .env itself.
 */
export function productionCommand(app, env) {
  const values = { ...env, NODE_ENV: "production" };
  if (app === "core") return { cmd: process.execPath, args: [CORE_MAIN], cwd: CORE_DIR, env: values };
  return { cmd: process.execPath, args: [UI_SERVER], cwd: path.dirname(UI_SERVER),
    env: { ...values, PORT: "3100", HOSTNAME: env.VIPER_UI_HOST?.trim() || "127.0.0.1" } };
}

/** Builds only when needed; returns whether it built. */
export async function ensureBuild(env, { force = false } = {}) {
  const reasons = force ? ["requested"] : staleReasons(env);
  if (reasons.length === 0) { ok("production build is current"); return false; }
  step(`Production build needed: ${reasons.join("; ")}`);
  await build(env);
  return true;
}
