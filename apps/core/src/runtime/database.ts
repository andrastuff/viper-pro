import { lstat, mkdir, open } from "node:fs/promises";
import path from "node:path";
import { createDatabasePool, openSqliteDatabase } from "viper-engine";
import type { SqlitePool } from "viper-engine";
import type { ProDatabaseConfig } from "../config/database.js";
import { acquireSingleInstance } from "./single-instance.js";
import { acquireSqliteInstance } from "./sqlite-instance.js";

export type ProPool = ReturnType<typeof createDatabasePool> | SqlitePool;
export type ProQuery = Pick<SqlitePool, "query">;

export function isSqlite(pool: ProQuery): pool is SqlitePool {
  return "dialect" in pool && pool.dialect === "sqlite";
}

export async function openProDatabase(settings: ProDatabaseConfig): Promise<ProPool> {
  if (settings.driver === "postgres") return createDatabasePool(settings.config);
  const directory = await ensureLocalDirectory(settings.directory);
  const engine = path.join(directory, "engine.db");
  const pro = path.join(directory, "pro.db");
  await assertDatabasePair(engine, pro);
  await Promise.all([ensureLocalFile(engine), ensureLocalFile(pro)]);
  return openSqliteDatabase({ engine, pro }, process.env);
}

export async function lockProDatabase(settings: ProDatabaseConfig, appId: string, waitMs: number) {
  if (settings.driver === "sqlite") {
    const directory = await ensureLocalDirectory(settings.directory);
    const file = path.join(directory, "instance.db");
    await ensureLocalFile(file);
    return acquireSqliteInstance(file, { waitMs });
  }
  const pool = createDatabasePool({ ...settings.config, maxConnections: 1 });
  pool.on("error", () => undefined);
  try {
    const lock = await acquireSingleInstance(() => pool.connect(), appId, { waitMs });
    return { lost: lock.lost, release: async () => { try { await lock.release(); } finally { await pool.end(); } } };
  } catch (error) {
    await pool.end();
    throw error;
  }
}

async function ensureLocalDirectory(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const entry = await lstat(directory);
  if (!entry.isDirectory()) throw new Error("SQLite data directory must be a local directory without a symbolic link");
  if (process.platform !== "win32" && (entry.mode & 0o077) !== 0) {
    throw new Error("SQLite data directory must be private to its owner (chmod 700)");
  }
  return directory;
}

async function localEntry(file: string) {
  return lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
}

/** Avoid silently starting a new account or history database if half a deployment's data was lost. */
async function assertDatabasePair(engine: string, pro: string) {
  const files = [engine, pro];
  const entries = await Promise.all(files.map(localEntry));
  if (entries.every(Boolean)) return;
  const sidecars = await Promise.all(files.flatMap(file => [`${file}-wal`, `${file}-shm`, `${file}-journal`]).map(localEntry));
  if (entries.some(entry => entry && entry.size > 0) || sidecars.some(Boolean)) {
    throw new Error("Incomplete SQLite database directory. Restore engine.db and pro.db from the same backup.");
  }
}

async function ensureLocalFile(file: string) {
  try { await (await open(file, "wx", 0o600)).close(); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  const entry = await lstat(file);
  if (!entry.isFile() || entry.nlink !== 1) throw new Error("SQLite database path must be a regular local file");
  if (process.platform !== "win32" && (entry.mode & 0o077) !== 0) {
    throw new Error("SQLite database file must be private to its owner (chmod 600)");
  }
}

export async function proTransaction<T>(pool: ProPool, work: (db: ProQuery) => Promise<T>): Promise<T> {
  if (isSqlite(pool)) return pool.transaction(work);
  const connection = await pool.connect();
  let broken = false;
  try {
    await connection.query("BEGIN");
    const result = await work(connection);
    await connection.query("COMMIT");
    return result;
  } catch (error) {
    await connection.query("ROLLBACK").catch(() => { broken = true; });
    throw error;
  } finally { connection.release(broken); }
}
