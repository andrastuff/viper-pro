import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { TrustedScope } from "viper-engine";
import { z } from "zod";
import { dreamingOwnerKey, mayRunDreaming, type DreamingAccess, type DreamingModelConsent } from "./access.js";
import { defaultDreamingSettings, dreamingSettingsSchema, type DreamingSettings } from "./contracts.js";
import type { DreamingStore } from "./store.js";
import type { DreamingEvidenceStore, EvidenceOwner } from "./evidence.js";
import type { ProposalBody } from "./proposal-store.js";

type Mode = DreamingSettings["mode"];
export interface DreamingRouteDeps {
  readonly store: DreamingStore;
  readonly identify: (request: FastifyRequest) => Promise<TrustedScope | null>;
  readonly access: (scope: TrustedScope, workspaceId: string | null) => Promise<DreamingAccess>;
  readonly consent: (access: DreamingAccess, settings: DreamingSettings) => Promise<DreamingModelConsent | undefined>;
  readonly timezone: string;
  readonly available?: (mode: Mode) => boolean;
  readonly evidence?: DreamingEvidenceStore;
  readonly proposals?: (owner: EvidenceOwner, runId: string) => Promise<readonly ProposalBody[]>;
}

const sourceId = z.string().min(1).max(256).refine(value => !/[\p{Cc}\p{Cf}\s]/u.test(value));
const pathParams = z.object({ workspaceId: z.uuid().optional(), runId: z.uuid().optional(), conversationId: sourceId.optional() }).strict();
const sourceQuery = z.object({ after: sourceId.optional(), limit: z.coerce.number().int().min(1).max(50).default(20) }).strict();
const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  updatedAt: z.iso.datetime({ precision: 3 }).optional(),
  beforeId: z.uuid().optional(),
}).strict().refine(query => Boolean(query.updatedAt) === Boolean(query.beforeId));

function fail(reply: FastifyReply, status: number, code: string) {
  return reply.code(status).send({ error: { code } });
}

function authorized(mode: Mode, access: DreamingAccess, workspaceId: string | null) {
  return mode === "personal" ? access.canReadWorkspace && access.workspaceId === workspaceId
    : access.operator;
}

type Context = { readonly key: string; readonly access: DreamingAccess; readonly runId?: string | undefined;
  readonly conversationId?: string | undefined };
type Action = (request: FastifyRequest, reply: FastifyReply, context: Context) => Promise<unknown>;

function withAccess(deps: DreamingRouteDeps, mode: Mode, action: Action) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control", "private, no-store");
    const scope = await deps.identify(request);
    if (!scope) return fail(reply, 401, "AUTHENTICATION_REQUIRED");
    const parsed = pathParams.safeParse(request.params);
    if (!parsed.success) return fail(reply, 400, "INVALID_DREAMING_PATH");
    const { workspaceId = null, runId, conversationId } = parsed.data;
    const access = await deps.access(scope, workspaceId);
    if (!authorized(mode, access, workspaceId)) return fail(reply, mode === "personal" ? 404 : 403, "DREAMING_ACCESS_DENIED");
    return action(request, reply, { key: dreamingOwnerKey(mode, access), access, runId, conversationId });
  };
}

function settingsRoutes(app: FastifyInstance, prefix: string, mode: Mode, deps: DreamingRouteDeps) {
  app.get(prefix, withAccess(deps, mode, async (_request, _reply, { key }) =>
    ({ settings: await deps.store.settings(key) ?? defaultDreamingSettings(mode, deps.timezone) })));

  app.put(prefix, withAccess(deps, mode, async (request, reply, { key, access }) => {
    const parsed = dreamingSettingsSchema.safeParse(request.body);
    if (!parsed.success || parsed.data.mode !== mode) return fail(reply, 400, "INVALID_DREAMING_SETTINGS");
    const settings = parsed.data;
    if (settings.enabled && deps.available?.(mode) === false) return fail(reply, 409, "DREAMING_MODE_UNAVAILABLE");
    const consent = settings.enabled && mode === "personal" ? await deps.consent(access, settings) : undefined;
    if (settings.enabled && !mayRunDreaming(access, settings, consent)) return fail(reply, 409, "DREAMING_CONSENT_REQUIRED");
    const saved = await deps.store.saveSettings(key, settings);
    return saved ? { settings: saved } : fail(reply, 409, "DREAMING_REVISION_CONFLICT");
  }));
}

function runRoutes(app: FastifyInstance, prefix: string, mode: Mode, deps: DreamingRouteDeps) {
  app.get(prefix, withAccess(deps, mode, async (request, reply, { key }) => {
    const parsed = querySchema.safeParse(request.query);
    if (!parsed.success) return fail(reply, 400, "INVALID_DREAMING_CURSOR");
    const { limit, updatedAt, beforeId } = parsed.data;
    return deps.store.runs(key, limit, updatedAt && beforeId ? { updatedAt, id: beforeId } : undefined);
  }));
  app.get(`${prefix}/:runId`, withAccess(deps, mode, async (_request, reply, { key, runId }) => {
    const run = await deps.store.run(key, runId!);
    return run ? { run, digest: await deps.store.digest(key, run.id) } : fail(reply, 404, "DREAMING_RUN_NOT_FOUND");
  }));
  app.post(`${prefix}/:runId/cancel`, withAccess(deps, mode, async (_request, reply, { key, runId }) => {
    const run = await deps.store.run(key, runId!);
    if (!run) return fail(reply, 404, "DREAMING_RUN_NOT_FOUND");
    return await deps.store.cancel(key, run.id) ? reply.code(204).send() : fail(reply, 409, "DREAMING_RUN_NOT_ACTIVE");
  }));
}

function sourceRoutes(app: FastifyInstance, deps: DreamingRouteDeps, evidence: DreamingEvidenceStore) {
  const prefix = "/api/pro/dreaming/sources/:workspaceId";
  app.get(prefix, withAccess(deps, "personal", async (request, reply, { access }) => {
    const parsed = sourceQuery.safeParse(request.query);
    if (!parsed.success) return fail(reply, 400, "INVALID_DREAMING_CURSOR");
    const { limit, after } = parsed.data;
    const rows = await evidence.snapshots({ scope: access.scope, workspaceId: access.workspaceId! }, after ?? null, limit + 1);
    const items = rows.slice(0, limit).map(row => ({ conversationId: row.conversationId }));
    return { items, next: rows.length > limit ? items.at(-1)?.conversationId : null };
  }));
  app.put(`${prefix}/:conversationId`, withAccess(deps, "personal", async (_request, reply, { access, conversationId }) => {
    const granted = await evidence.grant({ scope: access.scope, workspaceId: access.workspaceId! }, conversationId!);
    return granted ? reply.code(204).send() : fail(reply, 404, "DREAMING_SOURCE_NOT_FOUND");
  }));
  app.delete(`${prefix}/:conversationId`, withAccess(deps, "personal", async (_request, reply, { access, conversationId }) => {
    await evidence.revoke({ scope: access.scope, workspaceId: access.workspaceId! }, conversationId!);
    return reply.code(204).send();
  }));
}

/** Explicit registration is deferred until the runtime can resolve workspace access and background consent. */
export function registerDreamingRoutes(app: FastifyInstance, deps: DreamingRouteDeps) {
  settingsRoutes(app, "/api/pro/dreaming/settings/:workspaceId", "personal", deps);
  settingsRoutes(app, "/api/pro/operator/dreaming/settings", "installation_audit", deps);
  runRoutes(app, "/api/pro/dreaming/runs/:workspaceId", "personal", deps);
  runRoutes(app, "/api/pro/operator/dreaming/runs", "installation_audit", deps);
  if (deps.evidence) sourceRoutes(app, deps, deps.evidence);
  if (deps.proposals) {
    const read = deps.proposals;
    app.get("/api/pro/dreaming/runs/:workspaceId/:runId/proposals", withAccess(deps, "personal",
      async (_request, reply, { key, access, runId }) => {
        const run = await deps.store.run(key, runId!);
        return run ? { items: await read({ scope: access.scope, workspaceId: access.workspaceId! }, run.id) }
          : fail(reply, 404, "DREAMING_RUN_NOT_FOUND");
      }));
  }
}
