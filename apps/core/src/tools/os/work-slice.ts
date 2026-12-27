import { spawnSync } from "node:child_process";

const SYSTEMD_RUN = "/usr/bin/systemd-run";
let checked: { slice: string; usable: boolean } | undefined;

function scopeArgs(slice: string) { return ["--scope", "--quiet", "--collect", `--slice=${slice}`, "--"]; }

function usable(slice: string) {
  if (checked?.slice !== slice) {
    const probe = spawnSync(SYSTEMD_RUN, [...scopeArgs(slice), "/bin/true"], { stdio: "ignore", timeout: 5000 });
    checked = { slice, usable: probe.status === 0 };
    if (!checked.usable) console.warn(JSON.stringify({ event: "viper_work_slice_unavailable", slice }));
  }
  return checked.usable;
}

/**
 * Runs a child under its own memory and CPU limits (VIPER_WORK_SLICE), so a heavy command cannot stall this process.
 * systemd-run --scope replaces itself with the command: PID, process group, cwd, environment and pipes stay the same.
 */
export function inWorkSlice(binary: string, args: readonly string[]): { binary: string; args: string[] } {
  const slice = process.env.VIPER_WORK_SLICE;
  if (!slice || process.platform !== "linux" || !usable(slice)) return { binary, args: [...args] };
  return { binary: SYSTEMD_RUN, args: [...scopeArgs(slice), binary, ...args] };
}
