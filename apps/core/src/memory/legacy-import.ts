import { parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { isSqlite, type ProPool } from "../runtime/database.js";
import { WorkspaceStore } from "../workspace/store.js";
import { ProjectMemoryStore } from "./store.js";

/**
 * One-time move of notes from an unreleased build (`viper_pro.project_memories`, tools memory_save/search/list) into
 * the per-workspace `viper_pro.project_memory`. That build searched and deleted WITHOUT a workspace filter, so every
 * user saw every note. Only rows with a verified account owner are imported. Shared seeds and unknown owners
 * remain in the archive. Afterwards the legacy table is renamed to
 * `project_memories_legacy`, so nothing is lost and the import never runs twice.
 */
const KIND: Record<string, "fact" | "decision" | "lesson" | "pitfall"> = {
  learning: "lesson", lesson: "lesson", decision: "decision", pitfall: "pitfall", bug: "pitfall", architecture: "fact", fact: "fact",
};
const SHARED_OWNERS = new Set(["system", "default", ""]);

async function legacyTableExists(pool: ProPool) {
  const result = isSqlite(pool)
    ? await pool.query("SELECT 1 FROM viper_pro.sqlite_master WHERE type='table' AND name='project_memories'")
    : await pool.query("SELECT to_regclass('viper_pro.project_memories') IS NOT NULL AS present");
  return isSqlite(pool) ? result.rows.length > 0 : Reflect.get(Object(result.rows[0]), "present") === true;
}
async function knownActors(pool: ProPool) {
  const result = await pool.query("SELECT actor_id FROM viper_pro.accounts WHERE disabled_at IS NULL");
  return new Set(result.rows.map(row => (row as { actor_id: string }).actor_id));
}
function tags(value: unknown): string[] {
  const parsed: unknown = typeof value === "string" ? (() => { try { return JSON.parse(value); } catch { return []; } })() : value;
  return (Array.isArray(parsed) ? parsed : []).map(String).map(tag => tag.trim().slice(0, 40)).filter(Boolean).slice(0, 8);
}
function project(value: unknown) {
  const text = String(value ?? "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 48);
  return text || "default";
}

export interface LegacyImportReport { readonly found: boolean; readonly imported: number; readonly skipped: readonly { id: string; reason: string }[] }

function rowText(value: unknown, limit: number) {
  return String(value ?? "").trim().slice(0, limit);
}

/** Saves one legacy row into its actor's private workspace; returns a skip reason instead of throwing. */
async function importRow(pool: ProPool, workspaces: WorkspaceStore, appId: string, actors: ReadonlySet<string>, row: Record<string, unknown>) {
  const actor = String(row.workspace_id ?? "");
  if (SHARED_OWNERS.has(actor) || !actors.has(actor)) return "unverified legacy owner";
  try {
    const scope = scopeFromAuthenticatedIdentity({ appId: parseId("app", appId), actorId: parseId("actor", actor) });
    const store = new ProjectMemoryStore(pool, (await workspaces.personal(scope)).id);
    await store.save(scope, { project: project(row.project_id), kind: KIND[String(row.category)] ?? "fact",
      title: rowText(row.title, 160), body: rowText(row.content, 2000), tags: tags(row.tags) });
    return undefined;
  } catch (error) {
    if (error instanceof Error && (error.name === "ZodError" || error.message.startsWith("Project memory "))) return "note rejected by current store";
    throw error;
  }
}

export async function importLegacyMemories(pool: ProPool, appId: string): Promise<LegacyImportReport> {
  if (!await legacyTableExists(pool)) return { found: false, imported: 0, skipped: [] };
  const actors = await knownActors(pool), workspaces = new WorkspaceStore(pool), skipped: { id: string; reason: string }[] = [];
  const rows = (await pool.query("SELECT * FROM viper_pro.project_memories ORDER BY created_at")).rows as Record<string, unknown>[];
  for (const row of rows) {
    const reason = await importRow(pool, workspaces, appId, actors, row);
    if (reason) skipped.push({ id: String(row.id), reason });
  }
  await pool.query("ALTER TABLE viper_pro.project_memories RENAME TO project_memories_legacy");
  return { found: true, imported: rows.length - skipped.length, skipped };
}
