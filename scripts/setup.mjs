// One-time (and after `git pull`) setup for Viper Pro. Every step is idempotent: done steps are skipped.
//   npm run setup               install deps, .env, database, migrations, Python venv
//   npm run setup -- --force    reinstall dependencies even if the lockfiles did not change
// The database is PostgreSQL from .env (PLAN-SQLITE will make SQLite the zero-config default). Docker is never
// started here: `npm run db:up` is only for Docker-based installs.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { APPS, ENV_FILE, LaunchError, ROOT, SETUP_MARKER, depsCurrent, fail, markDeps, ok, paint, readEnv, run, step, versionOf, warn, workspaceRoot } from "./lib/launch.mjs";

const force = process.argv.includes("--force");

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

/** Creates .env from the template and fills a missing VIPER_CURSOR_SECRET; never overwrites values the user set. */
function prepareEnv() {
  step("Preparing .env");
  if (!fs.existsSync(ENV_FILE)) {
    fs.copyFileSync(path.join(ROOT, ".env.example"), ENV_FILE); ok("created .env from .env.example");
  }
  let text = fs.readFileSync(ENV_FILE, "utf8");
  if (!({ ...readEnv(), ...process.env }).VIPER_CURSOR_SECRET) {
    const secret = `VIPER_CURSOR_SECRET=${randomBytes(32).toString("hex")}`;
    text = /^VIPER_CURSOR_SECRET=.*$/m.test(text) ? text.replace(/^VIPER_CURSOR_SECRET=.*$/m, secret) : `${text.trimEnd()}\n${secret}\n`;
    fs.writeFileSync(ENV_FILE, text); ok("generated VIPER_CURSOR_SECRET");
  }
  const env = { ...readEnv(), ...process.env };
  const provider = (env.VIPER_MODEL_PROVIDER || "anthropic").toLowerCase();
  const keyName = { anthropic: "ANTHROPIC_API_KEY", gemini: "GEMINI_API_KEY", openai: "OPENAI_API_KEY" }[provider] ?? "ANTHROPIC_API_KEY";
  const missing = [["VIPER_DB_HOST", "database host"], ["VIPER_DB_NAME", "database name"], ["VIPER_DB_USER", "database user"]]
    .filter(([key]) => !env[key]);
  if (missing.length) {
    fail(`Fill these in ${ENV_FILE} and run setup again:\n${missing.map(([key, what]) => `    ${key}  (${what})`).join("\n")}`);
  }
  // The model API key is optional here: the setup wizard asks for it (stored encrypted), or it can go in .env later.
  if (env[keyName]) ok(`.env complete (model provider: ${provider}, API key in .env)`);
  else ok(`.env ready; the ${provider} API key will be asked in the setup wizard (or set ${keyName} in .env)`);
  return env;
}

/** Connects to PostgreSQL with the .env credentials and creates the database when it does not exist yet. */
async function prepareDatabase(env) {
  step("Checking PostgreSQL");
  const pg = createRequire(path.join(ROOT, "apps", "core", "package.json"))("pg");
  const name = env.VIPER_DB_NAME;
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name)) fail(`VIPER_DB_NAME "${name}" must be lowercase letters, digits or _.`);
  const config = { host: env.VIPER_DB_HOST, port: Number(env.VIPER_DB_PORT || 5432), user: env.VIPER_DB_USER, password: env.VIPER_DB_PASSWORD ?? "",
    ssl: env.VIPER_DB_SSL === "true" ? { rejectUnauthorized: false } : undefined, connectionTimeoutMillis: 5000 };
  const target = new pg.Client({ ...config, database: name });
  let missing = false;
  try {
    await target.connect();
    ok(`database ${name} exists (${config.host}:${config.port})`);
  } catch (error) {
    if (error.code === "3D000") missing = true;
    else fail(`Cannot connect to PostgreSQL database ${name} at ${config.host}:${config.port} as ${config.user}: ${error.message}\n` +
      "    Start PostgreSQL or fix VIPER_DB_* in .env. Docker installs: npm run db:up.");
  } finally { await target.end().catch(() => {}); }
  if (missing) {
    const admin = new pg.Client({ ...config, database: "postgres" });
    try {
      await admin.connect();
      try { await admin.query(`CREATE DATABASE "${name}"`); ok(`created database ${name}`); }
      catch (error) { if (error.code !== "42P04") throw error; ok(`database ${name} already created`); }
    } catch (error) {
      fail(`Database ${name} does not exist and could not be created: ${error.message}\n` +
        "    Create it with a PostgreSQL administrator or grant this user CREATEDB, then run setup again.");
    } finally { await admin.end().catch(() => {}); }
  }
  await run("npm", ["--prefix", "apps/core", "run", "db:migrate", "--silent"]);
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
  await prepareDatabase(env);
  await preparePython(hasPython, env);
  fs.mkdirSync(path.dirname(SETUP_MARKER), { recursive: true });
  fs.writeFileSync(SETUP_MARKER, JSON.stringify({ at: new Date().toISOString(), node: process.versions.node }, null, 2));
  console.log(`\n${paint.green("Setup complete.")} Start Viper with ${paint.bold("npm run dev")} (or the launch script).\n`);
} catch (error) {
  console.error(`\n${paint.red("Setup stopped:")} ${error instanceof LaunchError ? error.message : error?.stack ?? error}\n`);
  process.exitCode = 1;
}
