import type { executeProgram } from "../tools/os/shell.js";
export type CommandRunner = typeof executeProgram;
/** Absence must be confirmed by the daemon, not inferred from any failing rm command. */
export async function cleanupContainer(name: string, run: CommandRunner) {
  try {
    const removed = await run("docker", ["rm", "-f", name], { timeoutMs: 3000, maxBufferBytes: 1024 });
    if (removed.exitCode === 0) return true;
    const listed = await run("docker", ["ps", "-a", "--filter", "name=^/" + name + "$", "--format", "{{.ID}}"],
      { timeoutMs: 2000, maxBufferBytes: 1024 });
    return listed.exitCode === 0 && !listed.truncated && listed.stdout.trim() === "";
  } catch { return false; }
}
