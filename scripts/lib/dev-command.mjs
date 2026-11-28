import path from "node:path";
import { ROOT } from "./launch.mjs";

// Use absolute entry points so service control can identify the listener from its command line.
export function devCommand(app, env = process.env) {
  const cwd = path.join(ROOT, "apps", app);
  const args = app === "core"
    ? ["--env-file-if-exists=../../.env", "--import", "tsx", path.join(cwd, "src", "main.ts")]
    : [path.join(cwd, "scripts", "next.mjs"), "dev"];
  return { cmd: process.execPath, args, cwd, env };
}
