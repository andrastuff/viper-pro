import { randomUUID } from "node:crypto";
import { parseId, scopeFromAuthenticatedIdentity, type TrustedScope } from "viper-engine";
import type { ProQuery } from "../runtime/database.js";
import { hostLocalClock } from "../runtime/os-clock.js";
import type { FollowupView } from "./store.js";

export const owner = (scope: TrustedScope) => [scope.actorId, scope.appId, scope.tenantId ?? ""];
export const stamp = (ms: number) => new Date(ms).toISOString();
export const newId = <K extends string>(kind: K) => parseId(kind, `${kind}-${randomUUID()}`);
export const ACTIVE_RUN_STATUSES = "'queued','running','waiting_for_input','waiting_for_approval','waiting_for_agents'";

export async function lockFollowupOwner(tx: ProQuery, scope: TrustedScope, dialect: "sqlite" | "postgres") {
  if (dialect === "postgres") await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1))", [JSON.stringify(owner(scope))]);
}

export interface Row {
  id: string; actor_id: string; app_id: string; tenant_key: string; conversation_id: string; source_run_id: string | null;
  prompt: string; due_at: string; chain_depth: number | string; provider: string | null; model: string | null; effort: string | null;
  status: FollowupView["status"]; run_id: string; created_at: string; started_at: string | null; error: string | null; token_budget?: number;
}

export function view(row: Row): FollowupView {
  const clock = hostLocalClock(new Date(row.due_at));
  return { id: row.id, conversationId: row.conversation_id, status: row.status, dueAt: row.due_at, chainDepth: Number(row.chain_depth),
    dueAtLocal: clock.localTime, timezone: clock.timezone,
    prompt: row.prompt, runId: row.status === "started" ? row.run_id : null, createdAt: row.created_at, startedAt: row.started_at, error: row.error };
}

export function buildFollowupRow(scope: TrustedScope, caller: { conversationId: string; runId: string | undefined; effort: string | undefined },
  prompt: string, dueAt: number, at: number, depth: number, model: { provider: string; model: string } | undefined): Row {
  return { id: randomUUID(), actor_id: scope.actorId, app_id: scope.appId, tenant_key: scope.tenantId ?? "", conversation_id: caller.conversationId,
    source_run_id: caller.runId ?? null, prompt, due_at: stamp(dueAt), chain_depth: depth, provider: model?.provider ?? null, model: model?.model ?? null,
    effort: caller.effort ?? null, status: "pending", run_id: newId("run"), created_at: stamp(at), started_at: null, error: null };
}

export async function insertFollowupRow(tx: ProQuery, row: Row) {
  await tx.query(`INSERT INTO viper_pro.followups (id,actor_id,app_id,tenant_key,conversation_id,source_run_id,prompt,due_at,chain_depth,provider,model,effort,status,run_id,created_at,token_budget)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`, [row.id, row.actor_id, row.app_id, row.tenant_key, row.conversation_id, row.source_run_id,
    row.prompt, row.due_at, row.chain_depth, row.provider, row.model, row.effort, row.status, row.run_id, row.created_at, row.token_budget ?? null]);
}

export function scopeFromRow(row: Pick<Row, "actor_id" | "app_id" | "tenant_key">): TrustedScope {
  return scopeFromAuthenticatedIdentity({ actorId: parseId("actor", row.actor_id), appId: parseId("app", row.app_id),
    ...(row.tenant_key ? { tenantId: parseId("tenant", row.tenant_key) } : {}) });
}

export function buildRunCreateInput(row: Row, runId: ReturnType<typeof parseId<"run">>, conversationId: ReturnType<typeof parseId<"conversation">>, at: number) {
  const payload = { ...(row.provider && row.model ? { queuedModel: { provider: row.provider, model: row.model } } : {}),
    ...(row.token_budget ? { tokenBudget: row.token_budget } : {}) };
  const level = row.effort === "low" || row.effort === "medium" || row.effort === "high" ? (row.effort as "low" | "medium" | "high") : undefined;
  return { id: runId, conversationId, at, ...(level ? { effort: level } : {}),
    events: [{ eventId: newId("run_event"), type: "run.queued" as const, occurredAt: at, payload: payload as Record<string, never> }] };
}

export async function accountDisabled(db: ProQuery, scope: TrustedScope) {
  const result = await db.query("SELECT 1 FROM viper_pro.accounts WHERE actor_id=$1 AND disabled_at IS NOT NULL", [scope.actorId]);
  return result.rows.length > 0;
}
