// Runs `next dev|start` on port 3100, bound to VIPER_UI_HOST from the monorepo root .env (default 127.0.0.1).
// Loopback by default: before the owner account exists the setup wizard must not be reachable from the network
// (PLAN-AUTH-ONBOARDING). Set VIPER_UI_HOST=0.0.0.0 to serve a team; the wizard then asks for the terminal code.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const rootEnv = path.resolve(process.cwd(), "..", "..", ".env");
if (fs.existsSync(rootEnv)) process.loadEnvFile(rootEnv); // never overrides values already set
const mode = process.argv[2] === "start" ? "start" : "dev";
const host = process.env.VIPER_UI_HOST?.trim() || "127.0.0.1";
const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
const child = spawn(process.execPath, [next, mode, "-p", "3100", "-H", host, ...process.argv.slice(3)], { stdio: "inherit" });
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
