import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { TrustedScope } from "viper-engine";
import { z } from "zod";
import { dreamingOwnerKey, mayRunDreaming, type DreamingAccess, type DreamingModelConsent } from "./access.js";
import { defaultDreamingSettings, dreamingSettingsSchema, type DreamingSettings } from "./contracts.js";
import type { DreamingStore } from "./store.js";
import type { DreamingEvidenceStore, EvidenceOwner } from "./evidence.js";
import type { ProposalBody } from "./proposal-store.js";
import { memoryInput } from "../memory/store.js";
import { nextDreamWindow } from "./window.js";
import { viaNetwork } from "../auth/http.js";

type Mode = DreamingSettings["mode"];
export interface DreamingRouteDeps {
  readonly store: DreamingStore;
  readonly identify: (request: FastifyRequest) => Promise<TrustedScope | null>;
  readonly access: (scope: TrustedScope, workspaceId: string | null) => Promise<DreamingAccess>;
  readonly consent: (access: DreamingAccess, settings: DreamingSettings) => Promise<DreamingModelConsent | undefined>;
  readonly timezone: string;
  readonly personalWorkspace?: (scope: TrustedScope) => Promise<string>;
  readonly available?: (mode: Mode) => boolean;
  readonly evidence?: DreamingEvidenceStore;
  readonly proposals?: (owner: EvidenceOwner, runId: string) => Promise<readonly ProposalBody[]>;
  readonly reject?: (owner: EvidenceOwner, runId: string, id: string, revision: number, reason: string) => Promise<ProposalBody | null>;
  readonly acknowledge?: (owner: EvidenceOwner, runId: string, id: string, revision: number, reason: string) => Promise<ProposalBody | null>;
  readonly accept?: (owner: EvidenceOwner, runId: string, id: string, revision: number, project?: string, title?: string) => Promise<ProposalBody | null>;
  readonly proposalEvidence?: (owner: EvidenceOwner, runId: string, id: string) => Promise<unknown[] | null>;
  readonly installationAudit?: (scope: TrustedScope) => Promise<unknown>;
  readonly installationTriage?: (scope: TrustedScope) => Promise<unknown>;
  readonly status?: (access: DreamingAccess, settings: DreamingSettings) => Promise<unknown>;
  readonly probe?: (access: DreamingAccess, settings: DreamingSettings) => Promise<boolean>;
}

const sourceId = z.string().min(1).max(256).refine(value => !/[\p{Cc}\p{Cf}\s]/u.test(value));
const pathParams = z.object({ workspaceId: z.uuid().optional(), runId: z.uuid().optional(), conversationId: sourceId.optional(),
  proposalId: z.uuid().optional() }).strict();
const reviewInput = z.object({ revision: z.number().int().nonnegative(), reason: z.string().trim().max(600).default("") }).strict();
const acceptInput = memoryInput.pick({ project: true, title: true }).partial()
  .extend({ revision: z.number().int().nonnegative() }).strict();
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
  readonly conversationId?: string | undefined; readonly proposalId?: string | undefined };
type Action = (request: FastifyRequest, reply: FastifyReply, context: Context) => Promise<unknown>;

async function settingsPermission(deps: DreamingRouteDeps, mode: Mode, access: DreamingAccess, settings: DreamingSettings) {
  if (!settings.enabled) return null;
  if (deps.available?.(mode) === false) return "DREAMING_MODE_UNAVAILABLE";
  const consent = mode === "personal" ? await deps.consent(access, settings) : undefined;
  if (!mayRunDreaming(access, settings, consent)) return "DREAMING_CONSENT_REQUIRED";
  if (mode === "personal" && deps.probe && !await deps.probe(access, settings)) return "DREAMING_MODEL_PROBE_FAILED";
  return null;
}

function withAccess(deps: DreamingRouteDeps, mode: Mode, action: Action) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control", "private, no-store");
    const scope = await deps.identify(request);
    if (!scope) return fail(reply, 401, "AUTHENTICATION_REQUIRED");
    const parsed = pathParams.safeParse(request.params);
    if (!parsed.success) return fail(reply, 400, "INVALID_DREAMING_PATH");
    const { workspaceId = null, runId, conversationId, proposalId } = parsed.data;
    const access = await deps.access(scope, workspaceId);
    if (!authorized(mode, access, workspaceId)) return fail(reply, mode === "personal" ? 404 : 403, "DREAMING_ACCESS_DENIED");
    return action(request, reply, { key: dreamingOwnerKey(mode, access), access, runId, conversationId, proposalId });
  };
}

function settingsRoutes(app: FastifyInstance, prefix: string, mode: Mode, deps: DreamingRouteDeps) {
  app.get(prefix, withAccess(deps, mode, async (_request, _reply, { key, access }) => {
    const settings = await deps.store.settings(key) ?? defaultDreamingSettings(mode, deps.timezone);
    return { settings, available: deps.available?.(mode) ?? true, nextWindow: nextDreamWindow(settings.schedule, Date.now()),
      ...(deps.status ? { status: await deps.status(access, settings) } : {}) };
  }));

  app.put(prefix, withAccess(deps, mode, async (request, reply, { key, access }) => {
    const parsed = dreamingSettingsSchema.safeParse(request.body);
    if (!parsed.success || parsed.data.mode !== mode) return fail(reply, 400, "INVALID_DREAMING_SETTINGS");
    const settings = parsed.data;
    if (settings.enabled && settings.mode === "personal" && settings.model?.provider === "chatgpt" && viaNetwork(request))
      return fail(reply, 403, "DREAMING_MODEL_LOCAL_ONLY");
    const denied = await settingsPermission(deps, mode, access, settings);
    if (denied) return fail(reply, 409, denied);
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

function identityAndAuditRoutes(app: FastifyInstance, deps: DreamingRouteDeps) {
  const audit = deps.installationAudit;
  if (audit) app.get("/api/pro/operator/dreaming/audit", withAccess(deps, "installation_audit",
    async (_request, reply, { access, key }) => {
      const settings = await deps.store.settings(key);
      return settings?.enabled ? audit(access.scope) : fail(reply, 409, "DREAMING_AUDIT_DISABLED");
    }));
  const triage = deps.installationTriage;
  if (triage) app.get("/api/pro/operator/dreaming/evolution-candidates", withAccess(deps, "installation_audit",
    async (_request, reply, { access, key }) => {
      const settings = await deps.store.settings(key);
      return settings?.enabled ? triage(access.scope) : fail(reply, 409, "DREAMING_AUDIT_DISABLED");
    }));
  if (deps.personalWorkspace) {
    const workspace = deps.personalWorkspace;
    app.get("/api/pro/dreaming/workspace", async (request, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const scope = await deps.identify(request);
      return scope ? { workspaceId: await workspace(scope) } : fail(reply, 401, "AUTHENTICATION_REQUIRED");
    });
  }
}

function acknowledgeRoute(app: FastifyInstance, deps: DreamingRouteDeps) {
  const acknowledge = deps.acknowledge;
  if (!acknowledge) return;
  app.post("/api/pro/dreaming/runs/:workspaceId/:runId/proposals/:proposalId/acknowledge", withAccess(deps, "personal",
    async (request, reply, { access, runId, proposalId }) => {
      const input = reviewInput.safeParse(request.body);
      if (!input.success) return fail(reply, 400, "INVALID_DREAMING_REVIEW");
      const result = await acknowledge({ scope: access.scope, workspaceId: access.workspaceId! }, runId!, proposalId!,
        input.data.revision, input.data.reason);
      return result ? { proposal: result } : fail(reply, 409, "DREAMING_REVIEW_CONFLICT");
    }));
}

/** Explicit registration is deferred until the runtime can resolve workspace access and background consent. */
export function registerDreamingRoutes(app: FastifyInstance, deps: DreamingRouteDeps) {
  identityAndAuditRoutes(app, deps);
  acknowledgeRoute(app, deps);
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
  if (deps.reject) {
    const reject = deps.reject;
    app.post("/api/pro/dreaming/runs/:workspaceId/:runId/proposals/:proposalId/reject", withAccess(deps, "personal",
      async (request, reply, { access, runId, proposalId }) => {
        const input = reviewInput.safeParse(request.body);
        if (!input.success) return fail(reply, 400, "INVALID_DREAMING_REVIEW");
        const result = await reject({ scope: access.scope, workspaceId: access.workspaceId! }, runId!, proposalId!,
          input.data.revision, input.data.reason);
        return result ? { proposal: result } : fail(reply, 409, "DREAMING_REVIEW_CONFLICT");
      }));
  }
  if (deps.accept) {
    const accept = deps.accept;
    app.post("/api/pro/dreaming/runs/:workspaceId/:runId/proposals/:proposalId/accept", withAccess(deps, "personal",
      async (request, reply, { access, runId, proposalId }) => {
        const input = acceptInput.safeParse(request.body);
        if (!input.success) return fail(reply, 400, "INVALID_DREAMING_REVIEW");
        try {
          const result = await accept({ scope: access.scope, workspaceId: access.workspaceId! }, runId!, proposalId!,
            input.data.revision, input.data.project, input.data.title);
          return result ? { proposal: result } : fail(reply, 409, "DREAMING_REVIEW_CONFLICT");
        } catch (error) {
          if (error instanceof Error && error.message.startsWith("Project memory ")) return fail(reply, 400, "INVALID_DREAMING_MEMORY");
          throw error;
        }
      }));
  }
  if (deps.proposalEvidence) {
    const load = deps.proposalEvidence;
    app.get("/api/pro/dreaming/runs/:workspaceId/:runId/proposals/:proposalId/evidence", withAccess(deps, "personal",
      async (_request, reply, { access, runId, proposalId }) => {
        const items = await load({ scope: access.scope, workspaceId: access.workspaceId! }, runId!, proposalId!);
        return items ? { items } : fail(reply, 404, "DREAMING_EVIDENCE_UNAVAILABLE");
      }));
  }
}
