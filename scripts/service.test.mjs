// node --test scripts/service.test.mjs  (plain Node, no dependencies)
import assert from "node:assert/strict";
import test from "node:test";
import { commandLine, inContainer, parseLsof, parseNetstat, parseSs, unixParentPid } from "./lib/service-process.mjs";
import { appMatches, verifiedListener } from "./lib/process-match.mjs";
import { devCommand } from "./lib/dev-command.mjs";
import { ROOT as repoRoot } from "./lib/launch.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";
import { startPage } from "./lib/first-start.mjs";
import { ENV_FILE_KEYS, mergeServiceEnv } from "./lib/service-env.mjs";
import { countActiveRuns, waitUntilIdle } from "./lib/active-runs.mjs";

test("a restart re-reads .env: values core inherited from an earlier .env no longer shadow edits, operator overrides still win", () => {
  // First start: nothing inherited, everything comes from the file and is remembered.
  const first = mergeServiceEnv({ VIPER_CONTEXT_TARGET_TOKENS: "250000", VIPER_MODE: "production" }, { PATH: "p", VIPER_MODE: "development" });
  assert.equal(first.VIPER_CONTEXT_TARGET_TOKENS, "250000");
  assert.equal(first.VIPER_MODE, "development", "a real process override beats the file");
  assert.equal(first[ENV_FILE_KEYS], "VIPER_CONTEXT_TARGET_TOKENS");
  // core runs with `first`; .env is edited; the restart worker inherits core's environment.
  const second = mergeServiceEnv({ VIPER_CONTEXT_TARGET_TOKENS: "32768", VIPER_MODE: "production" }, first);
  assert.equal(second.VIPER_CONTEXT_TARGET_TOKENS, "32768", "the edit is applied");
  assert.equal(second.VIPER_MODE, "development", "the override is still not shadowed by the file");
  assert.equal(second.PATH, "p");
  // A key removed from the file disappears instead of lingering.
  assert.equal(mergeServiceEnv({}, second).VIPER_CONTEXT_TARGET_TOKENS, undefined);
  assert.equal(mergeServiceEnv({}, { PATH: "p" })[ENV_FILE_KEYS], undefined);
});

test("OS launchers use production and the default environment selects production services", () => {
  const windows = fs.readFileSync(path.join(repoRoot, "launch-windows.ps1"), "utf8");
  const unix = fs.readFileSync(path.join(repoRoot, "launch.sh"), "utf8");
  for (const source of [windows, unix]) {
    assert.match(source, /node scripts\/start\.mjs --open/);
    assert.doesNotMatch(source, /node scripts\/dev\.mjs/);
  }
  const example = fs.readFileSync(path.join(repoRoot, ".env.example"), "utf8");
  assert.equal(parseEnv(example).VIPER_MODE, "production");
  assert.doesNotMatch(example, /VIPER_CONTEXT_TARGET_TOKENS|VIPER_RUN_(?:LOW|MEDIUM|HIGH|HARD)_MAX_TOTAL_TOKENS/);
});

test("first-run production and development share the setup redirect", async () => {
  fs.mkdirSync(path.join(repoRoot, "artifacts"), { recursive: true }); // absent in a fresh clone
  const root = fs.mkdtempSync(path.join(repoRoot, "artifacts", "onboarding-test-"));
  const previous = globalThis.fetch;
  try {
    fs.mkdirSync(path.join(root, ".viper", "state"), { recursive: true });
    fs.writeFileSync(path.join(root, ".viper", "state", "setup-code.json"), JSON.stringify({ code: "TEST-CODE" }));
    globalThis.fetch = async () => Response.json({ needsSetup: true, phase: "account" });
    assert.deepEqual(await startPage("http://localhost:4400", "http://localhost:3100", { VIPER_PRO_WORKSPACE_ROOT: root }),
      { url: "http://localhost:3100/setup#code=TEST-CODE", code: "TEST-CODE" });
    globalThis.fetch = async () => Response.json({ needsSetup: false });
    assert.deepEqual(await startPage("http://localhost:4400", "http://localhost:3100", {}), { url: "http://localhost:3100/chat" });
  } finally {
    globalThis.fetch = previous;
    if (path.dirname(root) === path.join(repoRoot, "artifacts") && path.basename(root).startsWith("onboarding-test-"))
      fs.rmSync(root, { recursive: true, force: true });
  }
});

test("UI fingerprint detects deleted and backdated files without tracking generated embed output", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "viper-build-test-"));
  try {
    for (const dir of ["scripts/lib", "apps/ui/src", "apps/ui/public/embed", "apps/core/scripts", ".viper/releases/ui-1"]) fs.mkdirSync(path.join(root, dir), { recursive: true });
    fs.copyFileSync(path.join(repoRoot, "apps/core/scripts/build-inputs.mjs"), path.join(root, "apps/core/scripts/build-inputs.mjs"));
    for (const file of ["launch.mjs", "production.mjs"]) fs.copyFileSync(path.join(repoRoot, "scripts/lib", file), path.join(root, "scripts/lib", file));
    const ui = path.join(root, "apps/ui/src"), one = path.join(ui, "one.ts"), two = path.join(ui, "two.ts");
    fs.writeFileSync(one, "one"); fs.writeFileSync(two, "two");
    fs.utimesSync(one, new Date('2020-01-01'), new Date('2020-01-01'));
    fs.utimesSync(two, new Date('2021-01-01'), new Date('2021-01-01'));
    fs.writeFileSync(path.join(root, ".viper/releases/ui-1/server.js"), "fixture");
    const production = await import(pathToFileURL(path.join(root, "scripts/lib/production.mjs")).href);
    const before = production.buildFingerprint({});
    const stamp = { sources: before.sources, env: before.env, ui: before.ui, uiRelease: 'ui-1' };
    fs.writeFileSync(path.join(root, 'apps/ui/public/embed/v1.js'), 'generated');
    assert.equal(production.staleApps({}, ['ui'], stamp).ui, undefined);
    fs.unlinkSync(two);
    assert.ok(production.staleApps({}, ['ui'], stamp).ui);
    fs.writeFileSync(one, 'changed'); fs.utimesSync(one, new Date('2019-01-01'), new Date('2019-01-01'));
    assert.ok(production.staleApps({}, ['ui'], stamp).ui);
    assert.ok(production.staleApps({}, ['ui'], { ...stamp, ui: undefined }).ui);
  } finally {
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('viper-build-test-')) fs.rmSync(root, { recursive: true, force: true });
  }
});

test("model CLI validates provider and model before writing and stores bridge models under their own keys", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "viper-cli-test-"));
  try {
    fs.mkdirSync(path.join(root, 'scripts/lib'), { recursive: true });
    for (const file of ['launch.mjs', 'model-cli.mjs']) fs.copyFileSync(path.join(repoRoot, 'scripts/lib', file), path.join(root, 'scripts/lib', file));
    const envFile = path.join(root, '.env'), original = 'VIPER_MODEL_PROVIDER=anthropic\n';
    fs.writeFileSync(envFile, original);
    const cli = await import(pathToFileURL(path.join(root, 'scripts/lib/model-cli.mjs')).href);
    assert.throws(() => cli.setModelCli(['unknown', 'model'], {}), /Unsupported provider/);
    assert.throws(() => cli.setModelCli(['antigravity', 'bad\nmodel'], {}), /Invalid model/);
    assert.equal(fs.readFileSync(envFile, 'utf8'), original);
    cli.setModelCli(['antigravity', 'gemini-test'], {});
    const saved = fs.readFileSync(envFile, 'utf8');
    assert.match(saved, /VIPER_MODEL_PROVIDER=antigravity/);
    assert.match(saved, /VIPER_ANTIGRAVITY_MODEL=gemini-test/);
  } finally {
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('viper-cli-test-')) fs.rmSync(root, { recursive: true, force: true });
  }
});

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

// 2026-12-30: a restart scheduled at 01:11:22 stopped core at 01:12:10 and cut a run that had started at 01:11:27.
const idleWait = (counts, extra = {}) => {
  let clock = 0;
  const logs = [];
  const count = async () => { const next = counts.length > 1 ? counts.shift() : counts[0]; if (next instanceof Error) throw next; return next; };
  const sleep = async (ms) => { clock += ms; };
  return { logs, elapsed: () => clock, run: () => waitUntilIdle({ count, limitSeconds: 60, sleep, now: () => clock, log: (line) => logs.push(line), ...extra }) };
};

test("a restart waits until no run is active, then goes ahead", async () => {
  const wait = idleWait([2, 1, 1, 0]);
  assert.equal(await wait.run(), "idle");
  assert.ok(wait.elapsed() > 0);
  assert.equal(wait.logs.length, 2, "one line per change, not per poll");
  const free = idleWait([0]);
  assert.equal(await free.run(), "idle");
  assert.equal(free.elapsed(), 0, "an idle Viper restarts at once");
});

test("a restart gives up when runs stay active or cannot be read, and yields to a newer restart", async () => {
  const busy = idleWait([1]);
  assert.equal(await busy.run(), "busy");
  assert.equal(busy.elapsed(), 60_000);
  const broken = idleWait([new Error("database is locked")]);
  assert.equal(await broken.run(), "busy", "an unreadable database is not proof that nothing runs");
  assert.match(broken.logs.join("\n"), /database is locked/);
  assert.equal(await idleWait([new Error("busy once"), 0]).run(), "idle");
  assert.equal(await idleWait([1], { superseded: () => true }).run(), "superseded");
});

test("active runs are the running ones whose worker is still alive", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "viper-active-"));
  try {
    const { DatabaseSync } = await import("node:sqlite");
    fs.mkdirSync(path.join(root, "db"));
    const db = new DatabaseSync(path.join(root, "db", "engine.db"));
    db.exec("CREATE TABLE runs (id TEXT, app_id TEXT, status TEXT, lease_expires_at_ms INTEGER)");
    const add = db.prepare("INSERT INTO runs VALUES (?, ?, ?, ?)");
    const later = Date.now() + 30_000;
    add.run("a", "viper-pro", "running", later);
    add.run("crashed", "viper-pro", "running", Date.now() - 1000);
    add.run("approval", "viper-pro", "waiting_for_approval", null);
    add.run("done", "viper-pro", "completed", null);
    add.run("other-app", "other", "running", later);
    const env = { VIPER_DB_DRIVER: "sqlite", VIPER_DB_DIR: path.join(root, "db") };
    assert.equal(await countActiveRuns(env), 1);
    db.exec("UPDATE runs SET status = 'completed' WHERE id = 'a'");
    assert.equal(await countActiveRuns(env), 0);
    db.close();
    await assert.rejects(countActiveRuns({ ...env, VIPER_DB_DIR: path.join(root, "missing") }));
    // Production keeps the data outside the install: a relative VIPER_DB_DIR belongs to VIPER_PRO_WORKSPACE_ROOT.
    const workspace = path.join(root, "workspace");
    fs.mkdirSync(path.join(workspace, ".viper", "db"), { recursive: true });
    fs.copyFileSync(path.join(root, "db", "engine.db"), path.join(workspace, ".viper", "db", "engine.db"));
    const prod = { VIPER_DB_DRIVER: "sqlite", VIPER_DB_DIR: ".viper/db", VIPER_PRO_WORKSPACE_ROOT: workspace };
    const clean = new DatabaseSync(path.join(workspace, ".viper", "db", "engine.db"));
    clean.exec("UPDATE runs SET status = 'completed'");
    clean.close();
    assert.equal(await countActiveRuns(prod), 0, "a relative database dir resolves against the workspace root");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
