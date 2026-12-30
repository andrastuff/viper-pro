import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { scopeFromAuthenticatedIdentity, type TrustedScope } from "viper-engine";
import { AGENT_PROFILES } from "./profiles.js";
import { checkProfiles, KNOWN_TOOLS, loadCustomProfiles, saveCustomProfiles } from "./custom-profiles.js";
import { skillProfiles } from "./skill-profiles.js";
import { usageByRun, usageSummary } from "../usage/summary.js";
import { noPartials, partialByProfile } from "../usage/partial-outcome.js";
import { registerWaitingRoute } from "../conversations/waiting.js";

interface Queryable { query(sql: string, values?: readonly unknown[]): Promise<{ rows: readonly unknown[] }> }
type Identify = (request: FastifyRequest) => Promise<Parameters<typeof scopeFromAuthenticatedIdentity>[0] | undefined>;

/** Settings → Tim agen (PLAN-SUBAGENTS P3): profiles, custom profile edits and per-profile metrics. */
export function registerAgentRoutes(app: FastifyInstance, db: Queryable, identify: Identify, enabled: () => boolean) {
  registerWaitingRoute(app, db, identify); // sidebar "Menunggu jawaban" (PLAN-ASK-USER P3), same owner scope
  const actor = async (request: FastifyRequest, reply: FastifyReply) => {
    const identity = await identify(request);
    if (!identity) { await reply.code(401).send(); return undefined; }
    return scopeFromAuthenticatedIdentity(identity);
  };
  app.get("/api/v1/agents/profiles", async (request, reply) => {
    if (!await actor(request, reply)) return reply;
    return { enabled: enabled(), builtin: AGENT_PROFILES, custom: loadCustomProfiles(), skills: skillProfiles(), tools: KNOWN_TOOLS };
  });
  app.put("/api/v1/agents/profiles", async (request, reply) => {
    if (!await actor(request, reply)) return reply;
    const checked = checkProfiles(request.body);
    if (!checked.ok) return reply.code(400).send({ error: { code: "INVALID_PROFILES", message: checked.message } });
    await saveCustomProfiles(checked.profiles);
    return { custom: checked.profiles };
  });
  app.get("/api/v1/agents/metrics", async (request, reply) => {
    const scope = await actor(request, reply);
    if (!scope) return reply;
    return { profiles: await profileMetrics(db, scope) };
  });
  // Tokens per model of the caller's own runs (?days=1..90, default 7): is the quota spent on Opus, on cache misses...?
  app.get("/api/v1/usage", async (request, reply) => {
    const scope = await actor(request, reply);
    if (!scope) return reply;
    const days = Number((request.query as { days?: unknown } | undefined)?.days);
    return usageSummary(db, scope, { days });
  });
  // Most expensive runs (?days=1..90, ?limit=1..50): per-call input size shows context bloat vs. simply many calls.
  app.get("/api/v1/usage/runs", async (request, reply) => {
    const scope = await actor(request, reply);
    if (!scope) return reply;
    const query = (request.query as { days?: unknown; limit?: unknown } | undefined) ?? {};
    return usageByRun(db, scope, { days: Number(query.days), limit: Number(query.limit) });
  });
}

/**
 * Sub-agent runs of this user per profile: how many, how many completed, average tokens. A partial run never counts as
 * completed; `partial` says why those runs are partial, because one that answered is not the same as one that was cut off.
 */
export async function profileMetrics(db: Queryable, scope: TrustedScope) {
  const [result, partial] = await Promise.all([db.query(`SELECT r.agent_profile AS profile, count(*) AS runs,
      sum(CASE WHEN r.status = 'completed' THEN 1 ELSE 0 END) AS completed,
      sum(CASE WHEN r.status IN ('failed', 'partial', 'cancelled') THEN 1 ELSE 0 END) AS unsuccessful,
      avg(t.tokens) AS avg_tokens
    FROM viper_engine.runs r
    LEFT JOIN (SELECT run_id, sum(total_tokens) AS tokens FROM viper_engine.model_calls GROUP BY run_id) t ON t.run_id = r.id
    WHERE r.agent_profile IS NOT NULL AND r.actor_id = $1 AND r.app_id = $2 AND r.tenant_key = $3
    GROUP BY r.agent_profile ORDER BY count(*) DESC`, [scope.actorId, scope.appId, scope.tenantId ?? ""]), partialByProfile(db, scope)]);
  return result.rows.map(value => {
    const row = value as Record<string, unknown>;
    const runs = Number(row.runs);
    return { profile: String(row.profile), runs, completed: Number(row.completed), unsuccessful: Number(row.unsuccessful),
      successRate: runs > 0 ? Number(row.completed) / runs : 0,
      avgTokens: row.avg_tokens === null || row.avg_tokens === undefined ? null : Math.round(Number(row.avg_tokens)),
      partial: partial.get(String(row.profile)) ?? noPartials() };
  });
}
