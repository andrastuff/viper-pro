// node hidden-console.mjs <command> [args...]   (Windows; used by scripts/service.mjs for background apps)
//
// A background app is started detached so it outlives the process that started it (e.g. a restart worker launched from
// inside Viper). On Windows "detached" means: no console at all. Every console program it then starts (npm, node, the
// server process Next forks) gets a brand-new, visible console window, and its output goes there instead of the log.
// This wrapper is the detached process; it starts the real command with a hidden console (windowsHide), which all of
// that command's descendants share: no windows, output in the log. It stays as the parent (a child of a Node process is
// ended when that process exits) and exits with the command's code.
import { spawn } from "node:child_process";

const [command, ...args] = process.argv.slice(2);
if (!command) { console.error("usage: hidden-console.mjs <command> [args...]"); process.exit(2); }
const child = spawn(command, args, { stdio: "inherit", windowsHide: true });
child.on("error", (error) => { console.error(`could not start ${command}: ${error.message}`); process.exit(1); });
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
