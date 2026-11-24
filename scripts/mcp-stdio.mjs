#!/usr/bin/env node
// Viper Pro MCP stdio server launcher for Claude Code, Claude Desktop, and MCP clients.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const tsx = path.join(root, "apps", "core", "node_modules", "tsx", "dist", "cli.mjs");
const entrypoint = path.join(root, "apps", "core", "src", "server", "mcp-stdio.ts");

const child = spawn(
  process.execPath,
  ["--env-file-if-exists=.env", tsx, entrypoint],
  {
    cwd: root,
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, VIPER_PRO_WORKSPACE_ROOT: root },
  }
);

process.stdin.pipe(child.stdin);
child.stdout.pipe(process.stdout);

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
