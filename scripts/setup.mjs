// One-time (and after `git pull`) setup for Viper Pro. Every step is idempotent: done steps are skipped.
//   npm run setup               install deps, .env, database, migrations, Python venv
//   npm run setup -- --force    reinstall dependencies even if the lockfiles did not change
// Uses local SQLite by default or PostgreSQL explicitly configured in .env.
// Docker is started separately with `npm run db:up`.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { APPS, ENV_FILE, LaunchError, ROOT, depsCurrent, fail, markDeps, markSetupDone, ok, paint, readEnv, run, step, versionOf, warn, workspaceRoot } from "./lib/launch.mjs";
import { databaseDriver, migrateDatabase, postgresClient, prepareDatabaseWrite, requireDatabaseDriver } from "./lib/database-config.mjs";

const force = process.argv.includes("--force");
const prepareOnly = process.argv.includes("--prepare-only");

function checkTools() {
  step("Checking tools");
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 16)) fail(`Node ${process.versions.node} is too old: install Node 22.16 or newer (https://nodejs.org).`);
  ok(`Node ${process.versions.node}`);
  const python = versionOf(process.platform === "win32" ? "python" : "python3");
  if (python) ok(python); else warn("Python 3 not found: chat works, Python and skills stay disabled until it is installed.");
  return Boolean(python);
}

async function installDeps() {
  step("Installing dependencies");
  for (const app of APPS) {
    if (!force && depsCurrent(app)) { ok(`apps/${app}: up to date`); continue; }
    // Existing install without our marker (installed by hand before the launcher existed): verify instead of
    // `npm ci`, which deletes node_modules and fails on Windows while core/UI are running (locked binaries).
    if (!force && !fs.existsSync(path.join(ROOT, "apps", app, "node_modules", ".viper-lock-sha256")) && fs.existsSync(path.join(ROOT, "apps", app, "node_modules")) && versionOf("npm", ["--prefix", `apps/${app}`, "ls", "--depth=0"]) !== null) {
      markDeps(app); ok(`apps/${app}: already installed`); continue;
    }
    try { await run("npm", ["--prefix", `apps/${app}`, "ci", "--no-audit", "--no-fund"]); }
    catch (error) { fail(`npm ci in apps/${app} failed. If Viper is running, stop it first (files are locked on Windows).\n    ${error.message}`); }
    markDeps(app); ok(`apps/${app}: installed`);
  }
}

/** Creates .env from the template and fills missing VIPER_CURSOR_SECRET and endpoint URLs; never overwrites values the user set. */
const DEFAULT_ENDPOINT_ENV_LINES = [
  ["ANTHROPIC_BASE_URL", "https://api.anthropic.com"],
  ["GEMINI_BASE_URL", "https://generativelanguage.googleapis.com/v1beta/openai/"],
  ["OPENAI_BASE_URL", "https://api.openai.com/v1"],
  ["DASHSCOPE_BASE_URL", "https://dashscope-intl.aliyuncs.com/compatible-mode/v1"],
  ["DASHSCOPE_TOKEN_PLAN_BASE_URL", "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1"],
  ["OLLAMA_BASE_URL", "http://127.0.0.1:11434/v1"],
];

function upsertDefaultEndpointLines(text, currentEnv) {
  let next = text;
  let changed = false;
  for (const [key, fallback] of DEFAULT_ENDPOINT_ENV_LINES) {
    if (currentEnv[key]?.trim()) continue;
    const uncommented = new RegExp(`^#\\s*${key}=[^\\r\\n]*`, "m");
    const active = new RegExp(`^${key}=[^\\r\\n]*`, "m");
    if (active.test(next)) continue;
    if (uncommented.test(next)) next = next.replace(uncommented, `${key}=${fallback}`);
    else next = `${next.trimEnd()}\n${key}=${fallback}\n`;
    changed = true;
  }
  return { next, changed };
}

function prepareEnv() {
  step("Preparing .env");
  if (!fs.existsSync(ENV_FILE)) {
    const template = fs.readFileSync(path.join(ROOT, ".env.example"));
    fs.writeFileSync(ENV_FILE, template, { flag: "wx", mode: 0o600 });
    ok("created .env from .env.example");
  }
  let text = fs.readFileSync(ENV_FILE, "utf8");
  const current = { ...readEnv(), ...process.env };
  if (!current.VIPER_CURSOR_SECRET) {
    const secret = `VIPER_CURSOR_SECRET=${randomBytes(32).toString("hex")}`;
    text = /^VIPER_CURSOR_SECRET=.*$/m.test(text) ? text.replace(/^VIPER_CURSOR_SECRET=.*$/m, secret) : `${text.trimEnd()}\n${secret}\n`;
    if (process.platform !== "win32") fs.chmodSync(ENV_FILE, 0o600);
    fs.writeFileSync(ENV_FILE, text); ok("generated VIPER_CURSOR_SECRET");
  }
  const ep = upsertDefaultEndpointLines(text, current);
  if (ep.changed) {
    fs.writeFileSync(ENV_FILE, ep.next);
    ok("ensured default provider endpoints in .env");
  }
  const env = { ...readEnv(), ...process.env };
  const provider = (env.VIPER_MODEL_PROVIDER || "anthropic").toLowerCase();
  const keyName = { anthropic: "ANTHROPIC_API_KEY", gemini: "GEMINI_API_KEY", openai: "OPENAI_API_KEY", qwen: "DASHSCOPE_API_KEY" }[provider] ?? "ANTHROPIC_API_KEY";
  // The model API key is optional here: the setup wizard asks for it (stored encrypted), or it can go in .env later.
  if (env[keyName]) ok(`.env complete (model provider: ${provider}, API key in .env)`);
  else ok(`.env ready; the ${provider} API key will be asked in the setup wizard (or set ${keyName} in .env)`);
  return env;
}

/** Migrates the selected database and creates a configured PostgreSQL database when missing. */
async function prepareDatabase(env) {
  const configured = databaseDriver(env);
  const driver = configured || "sqlite";
  requireDatabaseDriver(driver);
  if (driver === "sqlite") {
    step("Preparing local SQLite storage");
    const settings = { VIPER_DB_DRIVER: "sqlite" };
    const save = configured ? undefined : prepareDatabaseWrite(settings);
    await migrateDatabase({ ...process.env, ...settings });
    save?.();
    ok("SQLite migrations applied");
    return;
  }
  const missingKeys = ["VIPER_DB_HOST", "VIPER_DB_NAME", "VIPER_DB_USER"].filter(key => !env[key]?.trim());
  if (missingKeys.length) fail(`Fill in ${missingKeys.join(", ")} in ${ENV_FILE} and run setup again.`);
  step("Checking PostgreSQL");
  const name = env.VIPER_DB_NAME;
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name)) fail(`VIPER_DB_NAME "${name}" must be lowercase letters, digits or _.`);
  const address = `${env.VIPER_DB_HOST}:${env.VIPER_DB_PORT || 5432}`;
  const target = postgresClient(env);
  let missing = false;
  try {
    await target.connect();
    ok(`database ${name} exists (${address})`);
  } catch (error) {
    if (error.code === "3D000") missing = true;
    else fail(`Cannot connect to PostgreSQL database ${name} at ${address} as ${env.VIPER_DB_USER}: ${error.message}\n` +
      "    Start PostgreSQL or fix VIPER_DB_* in .env. Docker installs: npm run db:up.");
  } finally { await target.end().catch(() => {}); }
  if (missing) {
    const admin = postgresClient({ ...env, VIPER_DB_NAME: "postgres" });
    try {
      await admin.connect();
      try { await admin.query(`CREATE DATABASE "${name}"`); ok(`created database ${name}`); }
      catch (error) { if (error.code !== "42P04") throw error; ok(`database ${name} already created`); }
    } catch (error) {
      fail(`Database ${name} does not exist and could not be created: ${error.message}\n` +
        "    Create it with a PostgreSQL administrator or grant this user CREATEDB, then run setup again.");
    } finally { await admin.end().catch(() => {}); }
  }
  await migrateDatabase();
  ok("migrations applied");
}

async function preparePython(hasPython, env) {
  step("Python for skills");
  const venv = path.join(workspaceRoot(env), ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  if (fs.existsSync(venv) && versionOf(venv, ["-I", "-c", "import numpy,pandas,matplotlib,scipy"]) !== null) { ok(".venv ready"); return; }
  if (!hasPython && !fs.existsSync(venv)) { warn("skipped (Python not installed)"); return; }
  try { await run("npm", ["--prefix", "apps/core", "run", "setup:python"]); ok(".venv created"); }
  catch { warn("Python setup failed: chat works; run `npm run setup:python` later for skills."); }
}

try {
  console.log(paint.bold("\nViper Pro setup\n"));
  const hasPython = checkTools();
  await installDeps();
  const env = prepareEnv();
  if (!prepareOnly) await prepareDatabase(env);
  await preparePython(hasPython, env);
  if (!prepareOnly) {
    markSetupDone();
    console.log(`\n${paint.green("Setup complete.")} Start Viper with ${paint.bold("npm run dev")} (or the launch script).\n`);
  }
} catch (error) {
  console.error(`\n${paint.red("Setup stopped:")} ${error instanceof LaunchError ? error.message : error?.stack ?? error}\n`);
  process.exitCode = 1;
}
