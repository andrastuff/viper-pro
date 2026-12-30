// Viper apps run as systemd units on Linux servers (e.g. /etc/systemd/system/viper-core.service, `ExecStart=node
// dist/main.js` with WorkingDirectory=apps/core). Such a process is not ours to kill: systemd would restart it
// (Restart=always) and fight the restart worker for the port. It is restarted through systemd instead. Plain Node.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const UNIT = /^0::\/(?:system|user)\.slice\/(?:.*\/)?(viper[\w@.-]*\.service)$/m;

/** The systemd unit owning `pid`, only for this installation's app; undefined elsewhere (or off Linux). */
export function viperUnit(root, app, pid, { platform = process.platform, readFile = fs.readFileSync, readLink = fs.readlinkSync } = {}) {
  if (platform !== "linux") return undefined;
  try {
    const unit = UNIT.exec(String(readFile(`/proc/${pid}/cgroup`, "utf8")))?.[1];
    if (!unit) return undefined;
    const cwd = readLink(`/proc/${pid}/cwd`);
    const argv = String(readFile(`/proc/${pid}/cmdline`, "utf8")).split("\0").filter(Boolean);
    return entryMatches(root, app, cwd, argv) ? unit : undefined;
  } catch { return undefined; }
}

/** node + this installation's entry point, relative paths resolved against the process's working directory. */
export function entryMatches(root, app, cwd, argv) {
  if (!argv.length || path.basename(argv[0]) !== "node") return false;
  const resolved = argv.slice(1).filter(arg => !arg.startsWith("-")).map(arg => path.resolve(cwd, arg));
  const entries = app === "core"
    ? [path.join(root, "apps/core/dist/main.js"), path.join(root, "apps/core/src/main.ts")]
    : [path.join(root, "apps/ui/scripts/next.mjs"), path.join(root, "apps/ui/node_modules/next/dist/bin/next")];
  return resolved.length > 0 && entries.includes(resolved[0]);
}

const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", timeout: 15_000 }).trim();

/** EnvironmentFile= entries of a unit, so the transient restart worker reads the same configuration as the app. */
export function unitEnvironmentFiles(unit) {
  try {
    return run("systemctl", ["show", "-p", "EnvironmentFiles", "--value", unit]).split("\n")
      .map(line => line.replace(/\s*\(ignore_errors=\w+\)\s*$/, "").trim()).filter(Boolean);
  } catch { return []; }
}

const unitName = (entry) => entry.slice(entry.lastIndexOf("=") + 1);

/**
 * Runs `node scripts/service.mjs __systemd <target>` as a transient unit after `delay` seconds. It lives outside the
 * app's cgroup, so stopping the app cannot kill it (an ordinary child of core would die with `systemctl restart`).
 * `units` are "app=unit" pairs (as the caller passes them); systemctl show only knows the bare unit name — passing the
 * pair made every EnvironmentFile lookup come back empty, so the worker ran with PATH only and could not open the
 * engine database to check for active runs (2026-12-31: restart waited 10 minutes, then was skipped).
 */
export function scheduleSystemdWorker(root, target, delay, units, waitIdle = 0, execPath = process.execPath) {
  const name = `viper-restart-${Date.now()}`;
  const env = [...new Set(units.map(unitName).flatMap(unitEnvironmentFiles))].map(file => `--property=EnvironmentFile=-${file}`);
  run("systemd-run", [`--unit=${name}`, `--on-active=${Math.max(1, delay)}s`, "--collect", `--working-directory=${root}`,
    `--setenv=PATH=${path.dirname(execPath)}:/usr/local/bin:/usr/bin:/bin`, ...env,
    execPath, path.join(root, "scripts", "service.mjs"), "__systemd", target, "--units", units.join(","), "--wait-idle", String(waitIdle)]);
  return name;
}

export function restartUnit(unit) { run("systemctl", ["restart", unit]); }
