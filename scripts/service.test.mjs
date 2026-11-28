// node --test scripts/service.test.mjs  (plain Node, no dependencies)
import assert from "node:assert/strict";
import test from "node:test";
import { commandLine, inContainer, parseLsof, parseNetstat, parseSs, unixParentPid } from "./lib/service-process.mjs";
import { appMatches, verifiedListener } from "./lib/process-match.mjs";
import { devCommand } from "./lib/dev-command.mjs";
import { ROOT as repoRoot } from "./lib/launch.mjs";

test("development launcher and restart use verifiable app entry points", () => {
  for (const app of ["core", "ui"]) {
    const spec = devCommand(app);
    const commandLine = [spec.cmd, ...spec.args].map((arg) => `"${arg}"`).join(" ");
    assert.equal(appMatches(repoRoot, app, commandLine), true);
  }
  assert.equal(appMatches(repoRoot, "core", "node --env-file-if-exists=../../.env --import tsx src/main.ts"), false);
});

test("parseNetstat finds LISTENING pids on the exact port (IPv4 and IPv6), ignores other ports and states", () => {
  const text = [
    "  Proto  Local Address          Foreign Address        State           PID",
    "  TCP    127.0.0.1:4400         0.0.0.0:0              LISTENING       23940",
    "  TCP    [::]:3100              [::]:0                 LISTENING       18000",
    "  TCP    127.0.0.1:44000        0.0.0.0:0              LISTENING       1",
    "  TCP    127.0.0.1:4400         127.0.0.1:52000        ESTABLISHED     23940",
    "  TCP    127.0.0.1:52000        127.0.0.1:4400         ESTABLISHED     555",
  ].join("\r\n");
  assert.deepEqual(parseNetstat(text, 4400), [23940]);
  assert.deepEqual(parseNetstat(text, 3100), [18000]);
  assert.deepEqual(parseNetstat(text, 5432), []);
});

test("parseSs reads pid= from ss -ltnpH on the exact port", () => {
  const text = [
    'LISTEN 0 511 0.0.0.0:4400 0.0.0.0:* users:(("node",pid=4321,fd=21))',
    'LISTEN 0 511 *:3100 *:* users:(("next-server",pid=99,fd=18),("node",pid=98,fd=18))',
    'LISTEN 0 511 0.0.0.0:44001 0.0.0.0:* users:(("x",pid=7,fd=3))',
  ].join("\n");
  assert.deepEqual(parseSs(text, 4400), [4321]);
  assert.deepEqual(parseSs(text, 3100), [99, 98]);
  assert.deepEqual(parseSs(text, 9999), []);
});

test("parseLsof dedupes pids and ignores noise", () => {
  assert.deepEqual(parseLsof("612\n612\n\n700\nabc\n"), [612, 700]);
});

const ROOT = "D:\\Development\\App\\viper-pro";
const win = { caseInsensitive: true };

test("appMatches accepts only this installation's own core and UI entry points", () => {
  const node = "C:\\Program Files\\nodejs\\node.exe";
  assert.equal(appMatches(ROOT, "core", `${node} ${ROOT}\\apps\\core\\dist\\main.js`, win), true);
  assert.equal(appMatches(ROOT, "core", `${node} --import tsx ${ROOT}\\apps\\core\\src\\main.ts`, win), true);
  assert.equal(appMatches(ROOT, "ui", `${node} ${ROOT}\\apps\\ui\\scripts\\next.mjs dev`, win), true);
  assert.equal(appMatches(ROOT, "ui", `${node} ${ROOT}\\.viper\\releases\\ui-1699999999999\\server.js`, win), true);
  // same paths, different install (a copy of the repository) or an unrelated app
  assert.equal(appMatches(ROOT, "core", `${node} C:\\Work\\viper-pro-copy\\apps\\core\\dist\\main.js`, win), false);
  assert.equal(appMatches(ROOT, "core", `${node} C:\\other\\api\\dist\\main.js`, win), false);
  assert.equal(appMatches(ROOT, "ui", `${node} C:\\other\\shop\\node_modules\\next\\dist\\bin\\next start`, win), false);
  // the marker alone must not be enough: a program that merely mentions the file in its arguments
  assert.equal(appMatches(ROOT, "core", `notepad.exe ${ROOT}\\apps\\core\\dist\\main.js`, win), false);
  // the UI's next.mjs spawns next itself; that child is still the same install
  assert.equal(appMatches(ROOT, "ui", `${node} ${ROOT}\\apps\\ui\\node_modules\\next\\dist\\bin\\next dev -p 3100`, win), true);
  assert.equal(appMatches(ROOT, "ui", "", win), false);
  assert.equal(appMatches(ROOT, "unknown", `${node} ${ROOT}\\apps\\core\\dist\\main.js`, win), false);
});

test("appMatches is case-sensitive off Windows", () => {
  const root = "/opt/viper-pro";
  assert.equal(appMatches(root, "core", `/usr/bin/node ${root}/apps/core/dist/main.js`, { caseInsensitive: false }), true);
  assert.equal(appMatches(root, "core", `/usr/bin/node /opt/Viper-Pro/apps/core/dist/main.js`, { caseInsensitive: false }), false);
  assert.equal(appMatches(root, "core", `/usr/bin/node /opt/viper-pro-old/apps/core/dist/main.js`, { caseInsensitive: false }), false);
  // a path that merely starts with the same characters is a different install
  assert.equal(appMatches(root, "core", `/usr/bin/node ${root}-backup/apps/core/dist/main.js`, { caseInsensitive: false }), false);
  assert.equal(appMatches(root, "ui", `/usr/bin/node ${root}/apps/ui/node_modules/next/dist/bin/next start`, { caseInsensitive: false }), true);
});

test("macOS Next workers are verified through the dev CLI or production launcher of the same checkout", () => {
  const root = "/Users/aria/Viper Pro";
  const title = "next-server (v16.4.6)";
  const execPath = "/opt/homebrew/bin/node";
  const dev = `${execPath} ${root}/apps/ui/node_modules/next/dist/bin/next dev -p 3100`;
  const production = `${execPath} ${root}/scripts/lib/ui-production.mjs ${root}/.viper/releases/ui-123/server.js`;
  const verify = (parentCommand, readParent = () => 23, readListener = () => title) =>
    verifiedListener(root, "ui", 24, title, {
      platform: "darwin",
      execPath,
      readParent,
      readCommand: (pid) => pid === 23 ? parentCommand : readListener(),
    });
  assert.deepEqual(verify(dev), { command: dev, parent: 23 });
  assert.deepEqual(verify(production), { command: production, parent: 23 });
  assert.equal(verify(dev.replace(root, "/Users/aria/Other Next App")), null);
  assert.equal(verify(production.replace(`${root}/.viper`, "/tmp/unrelated/.viper")), null);
  assert.equal(verify(`${execPath} /tmp/other.js ${root}/apps/ui/node_modules/next/dist/bin/next dev`), null);
  assert.equal(verify(dev, () => 1), null);
  const parents = [23, 38];
  assert.equal(verify(dev, () => parents.shift()), null);
  assert.equal(verify(dev, () => 23, () => ""), null);
});

test("macOS ps can omit the quotes in a core entry path containing spaces", () => {
  const root = "/Users/aria/Viper Pro";
  const execPath = "/opt/homebrew/bin/node";
  const command = `${execPath} --env-file-if-exists=../../.env --import tsx ${root}/apps/core/src/main.ts`;
  const options = { platform: "darwin", execPath };
  assert.deepEqual(verifiedListener(root, "core", 25, command, options), { command });
  assert.equal(verifiedListener(root, "core", 25, command.replace(root, "/Users/aria/Viper Pro Copy"), options), null);
});

test("Unix ps can read the running test process and its parent PID", { skip: !["darwin", "linux"].includes(process.platform) }, () => {
  assert.equal(unixParentPid(process.pid), process.ppid);
  assert.match(commandLine(process.pid), /service\.test\.mjs/);
});

test("container detection matches core: marker files, overridable by VIPER_CONTAINER", () => {
  assert.equal(inContainer({}, (file) => file === "/.dockerenv"), true);
  assert.equal(inContainer({}, (file) => file === "/run/.containerenv"), true);
  assert.equal(inContainer({}, () => false), false);
  assert.equal(inContainer({ VIPER_CONTAINER: "false" }, () => true), false);
  assert.equal(inContainer({ VIPER_CONTAINER: "true" }, () => false), true);
});

test("setEnvLine updates existing keys or appends missing ones", async () => {
  const { setEnvLine } = await import("./lib/model-cli.mjs");
  const initial = "FOO=bar\nVIPER_MODEL_PROVIDER=anthropic\n";
  const updated = setEnvLine(initial, "VIPER_MODEL_PROVIDER", "qwen");
  assert.equal(updated, "FOO=bar\nVIPER_MODEL_PROVIDER=qwen\n");

  const appended = setEnvLine(updated, "VIPER_MODEL_EFFORT", "high");
  assert.match(appended, /VIPER_MODEL_EFFORT=high/);
});
