import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

// The child is a whole host: only a real process shows whether a leftover server keeps Node alive after close().
const child = root => `
import http from "node:http";
import path from "node:path";
const { parseAppConfig } = await import(${JSON.stringify(new URL("../src/config/env.ts", import.meta.url).href)});
const { startPro } = await import(${JSON.stringify(new URL("../src/runtime/start.ts", import.meta.url).href)});
const { getClaudeBridge } = await import(${JSON.stringify(new URL("../src/integrations/claude/routes.ts", import.meta.url).href)});
const root = ${JSON.stringify(root)};
const config = parseAppConfig({ VIPER_MODEL_PROVIDER: "antigravity", VIPER_CURSOR_SECRET: "ab".repeat(32),
  VIPER_DB_DRIVER: "sqlite", VIPER_DB_DIR: path.join(root, "db"), VIPER_PRO_WORKSPACE_ROOT: root,
  VIPER_PRO_LISTEN_HOST: "127.0.0.1", VIPER_PRO_MCP_PORT: "0", VIPER_PRO_SINGLETON_WAIT_MS: "0" });
const host = await startPro({ ...config, listen: { host: "127.0.0.1", port: 0 } });
const url = new URL(await getClaudeBridge(root).bridge.start(0));
// A request whose body never finishes stands in for a model call that is still open at shutdown.
const held = http.request({ host: url.hostname, port: url.port, path: "/v1/messages", method: "POST", headers: { "content-length": "100" } });
held.on("error", () => {});
held.write("{");
await new Promise(resolve => setTimeout(resolve, 200));
await host.close();
console.log("CLOSED");
`;

test("the process exits after close() even with the Claude bridge listening and a request open", { timeout: 60_000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), "viper-bridge-stop-"));
  try {
    const proc = spawn(process.execPath, [...process.execArgv.filter(arg => !arg.startsWith("--test")), "--input-type=module", "-e", child(root)],
      { env: { ...process.env, HOME: root, VIPER_MODEL_PROVIDER: "antigravity" }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "", late = false, timer;
    proc.stderr.on("data", chunk => { err += chunk; });
    proc.stdout.on("data", chunk => {
      out += chunk;
      if (!timer && out.includes("CLOSED")) timer = setTimeout(() => { late = true; proc.kill("SIGKILL"); }, 5_000);
    });
    const guard = setTimeout(() => proc.kill("SIGKILL"), 45_000);
    const code = await new Promise(resolve => proc.once("close", resolve));
    clearTimeout(timer); clearTimeout(guard);
    assert.match(out, /CLOSED/, err.slice(-1500));
    assert.equal(late, false, "a leftover handle kept the process alive after close()");
    assert.equal(code, 0, err.slice(-1500));
  } finally { await rm(root, { recursive: true, force: true }); }
});
