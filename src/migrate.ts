import { createDatabasePool, migrateDatabase, parseDatabaseConfig } from "viper-engine";
import { migrateProDatabase } from "./workspace/schema.js";

/**
 * Applies the engine's database migrations to VIPER_DB_*.
 * Ensures schema `viper_engine` and all checkpoint/run tables are initialized in dedicated database.
 */
let pool: ReturnType<typeof createDatabasePool> | undefined;

try {
  const config = parseDatabaseConfig(process.env);
  pool = createDatabasePool(config);
  const report = await migrateDatabase(pool);
  await migrateProDatabase(pool);
  console.log(JSON.stringify({
    event: "viper_pro_migrated",
    database: config.database,
    applied: report.applied,
    current: report.current,
  }));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ event: "viper_pro_migration_failed", error: message }));
  process.exitCode = 1;
} finally {
  await pool?.end();
}
