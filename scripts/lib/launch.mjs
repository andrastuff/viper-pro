// Shared helpers for the root launcher scripts (setup.mjs, dev.mjs). Plain Node, no dependencies: these run before
// `npm ci`, on Windows, macOS and Linux.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const APPS = ["core", "ui"];
export const WINDOWS = process.platform === "win32";
export const ENV_FILE = path.join(ROOT, ".env");
export const SETUP_MARKER = path.join(ROOT, ".viper", "state", "setup.json");

const color = (code) => (text) => (process.stdout.isTTY ? `\x1b[${code}m${text}\x1b[0m` : text);
export const paint = { cyan: color(36), magenta: color(35), green: color(32), yellow: color(33), red: color(31), dim: color(2), bold: color(1) };

export const step = (text) => console.log(`${paint.bold("›")} ${text}`);
export const ok = (text) => console.log(`  ${paint.green("✓")} ${text}`);
export const warn = (text) => console.log(`  ${paint.yellow("!")} ${text}`);
export class LaunchError extends Error {}
export const fail = (text) => { throw new LaunchError(text); };

/**
 * Runs a command in the foreground (inherits the terminal). Rejects on a non-zero exit. A shell only for bare
 * commands such as `npm` (npm.cmd on Windows): a full path like C:\Program Files\nodejs\node.exe would be split at
 * the space by cmd.exe ("'C:\Program' is not recognized"), which broke the automatic first-start setup.
 */
export function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: ROOT, stdio: "inherit", shell: WINDOWS && !path.isAbsolute(command), ...options });
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new LaunchError(`${command} ${args.join(" ")} exited with ${code}`))));
  });
}

/** Version of an executable, or null when it is not installed. */
export function versionOf(command, args = ["--version"]) {
  const result = spawnSync(command, args, { encoding: "utf8", shell: WINDOWS && !path.isAbsolute(command), windowsHide: true });
  return result.status === 0 ? `${result.stdout}${result.stderr}`.trim() : null;
}

export const sha256 = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/** node_modules matches the lockfile it was installed from (marker written after a successful `npm ci`). */
export function depsCurrent(app) {
  const lock = path.join(ROOT, "apps", app, "package-lock.json");
  const marker = path.join(ROOT, "apps", app, "node_modules", ".viper-lock-sha256");
  return fs.existsSync(marker) && fs.readFileSync(marker, "utf8").trim() === sha256(lock);
}
export function markDeps(app) {
  fs.writeFileSync(path.join(ROOT, "apps", app, "node_modules", ".viper-lock-sha256"), sha256(path.join(ROOT, "apps", app, "package-lock.json")));
}

/** Reads KEY=value lines of the root .env (same rules as Node's --env-file: comments, quotes not needed). */
export function readEnv(file = ENV_FILE) {
  if (!fs.existsSync(file)) return {};
  return parseEnv(fs.readFileSync(file, "utf8"));
}

/** Same root resolution as core, whose process starts in apps/core. */
export function workspaceRoot(env) {
  return env.VIPER_PRO_WORKSPACE_ROOT?.trim()
    ? path.resolve(ROOT, "apps", "core", env.VIPER_PRO_WORKSPACE_ROOT.trim()) : ROOT;
}

export function setupDone() {
  return fs.existsSync(SETUP_MARKER) && fs.existsSync(ENV_FILE) && APPS.every(depsCurrent);
}

export function markSetupDone() {
  fs.mkdirSync(path.dirname(SETUP_MARKER), { recursive: true });
  fs.writeFileSync(SETUP_MARKER, JSON.stringify({ at: new Date().toISOString(), node: process.versions.node }, null, 2));
}

/** GET with a short timeout; resolves to the HTTP status, or 0 when nothing answers. */
export async function probe(url, headers = {}) {
  try { return (await fetch(url, { headers, signal: AbortSignal.timeout(3000) })).status; } catch { return 0; }
}

export async function waitFor(check, timeoutMs, intervalMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { if (await check()) return true; await new Promise((r) => setTimeout(r, intervalMs)); }
  return false;
}

export function openBrowser(url) {
  const [command, args] = WINDOWS ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  const child = spawn(command, args, { stdio: "ignore", detached: true, windowsHide: true });
  child.on("error", () => warn(`Open ${url} in your browser.`));
  child.on("exit", (code) => { if (code && code !== 0) warn(`Open ${url} in your browser.`); });
  child.unref();
}
