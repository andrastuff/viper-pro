import { execFileSync } from "node:child_process";

/** npm supplies this entry path; avoid shell interpolation, including npm.cmd on Windows. */
export function npm(args, cwd, inherit = false) {
  const cli = process.env.npm_execpath;
  if (!cli) throw new Error("Run this script through npm run so npm_execpath is defined");
  return execFileSync(process.execPath, [cli, ...args], {
    cwd, encoding: "utf8", stdio: inherit ? "inherit" : ["ignore", "pipe", "inherit"],
  });
}
