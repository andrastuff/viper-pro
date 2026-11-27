import { spawn } from "node:child_process";

const server = process.argv[2];
if (!server) throw new Error("Missing standalone UI entry point");

const child = spawn(process.execPath, [server], { stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("error", error => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
