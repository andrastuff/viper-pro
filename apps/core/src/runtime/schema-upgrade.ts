import { migrateDatabase } from "viper-engine";
import type { ProPool } from "./database.js";
import { migrateProDatabase } from "../workspace/schema.js";
import { importLegacyMemories } from "../memory/legacy-import.js";

/**
 * Self-upgrade at start: every way of starting core (npm run dev, npm start, dev:core, service restart, Docker)
 * brings an existing database up to date after a git pull, so users never have to remember `npm run db:migrate`.
 * Safe to run concurrently: PostgreSQL migrations take advisory locks; SQLite runs inside the singleton lock that
 * startPro already holds. Idempotent: an up-to-date database applies nothing.
 * VIPER_AUTO_MIGRATE=false keeps the old behaviour (refuse to start until an operator migrates), e.g. when the
 * runtime database user has no DDL rights.
 */
export async function upgradeSchema(pool: ProPool, enabled: boolean, appId = "viper-pro") {
  if (!enabled) return { auto: false as const };
  try {
    const report = await migrateDatabase(pool);
    await migrateProDatabase(pool);
    const applied = Array.isArray(report.applied) ? report.applied : [];
    if (applied.length) console.log(JSON.stringify({ event: "viper_pro_auto_migrated", applied, current: report.current }));
    const legacy = await importLegacyMemories(pool, appId); // data fix: unscoped notes from an unreleased build
    if (legacy.found) console.log(JSON.stringify({ event: "viper_pro_legacy_memory_imported", imported: legacy.imported, skipped: legacy.skipped.length }));
    return { auto: true as const, applied: applied.length, ...(legacy.found ? { legacyMemories: legacy.imported } : {}) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Automatic database migration failed (${reason}). Run npm run db:migrate with a database user that may change the schema, or set VIPER_AUTO_MIGRATE=false and migrate manually.`);
  }
}
