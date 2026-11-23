import "./runtime/quiet-warnings.js"; // first: hides the node:sqlite ExperimentalWarning
import { migrateDatabase } from "viper-engine";
import { parseProDatabaseConfig } from "./config/database.js";
import { lockProDatabase, openProDatabase } from "./runtime/database.js";
import type { ProPool } from "./runtime/database.js";
import type { SingleInstanceLock } from "./runtime/single-instance.js";
import { migrateProDatabase } from "./workspace/schema.js";

/** Applies engine and Pro migrations to the configured SQLite files or PostgreSQL database. */
let pool: ProPool | undefined;
let lock: SingleInstanceLock | undefined;

try {
  const config = parseProDatabaseConfig(process.env);
  if (config.driver === "sqlite") lock = await lockProDatabase(config, "viper-pro", 5000);
  pool = await openProDatabase(config);
  const report = await migrateDatabase(pool);
  await migrateProDatabase(pool);
  console.log(JSON.stringify({
    event: "viper_pro_migrated",
    database: config.driver === "sqlite" ? "sqlite" : config.config.database,
    applied: report.applied,
    current: report.current,
  }));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ event: "viper_pro_migration_failed", error: message }));
  process.exitCode = 1;
} finally {
  try { await pool?.end(); } finally { await lock?.release(); }
}
