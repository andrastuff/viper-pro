import fs from "node:fs/promises";
/** Fail before opening listeners/pools rather than advertising readiness with an unusable workspace. */
export async function assertWorkspace(root: string) {
  try {
    if (!(await fs.stat(root)).isDirectory()) throw new Error("Not a directory");
    await fs.access(root);
  } catch { throw new Error("Configured Pro workspace is unavailable; create the directory or correct VIPER_PRO_WORKSPACE_ROOT"); }
}
