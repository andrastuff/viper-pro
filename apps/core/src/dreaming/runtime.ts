import { parseId, scopeFromAuthenticatedIdentity, type TrustedScope } from "viper-engine";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { bearer } from "../auth/http.js";
import type { AuthStore } from "../auth/store.js";
import type { ProPool } from "../runtime/database.js";
import { hostTimezone } from "../runtime/os-clock.js";
import type { WorkspaceStore } from "../workspace/store.js";
import type { WorkspaceResourcesPool } from "../workspace/resources.js";
import type { DynamicModelManager } from "../models/dynamic.js";
import type { userModelSelection } from "../models/user-selection.js";
import { isProvider } from "../models/providers.js";
import type { DreamingAccess } from "./access.js";
import { foregroundActivity, installationActivity } from "./activity.js";
import { evaluateDreamingGate } from "./gate.js";
import { dreamingOwnerKey } from "./access.js";
import { activeDreamWindow } from "./window.js";
import { collectInstallationAudit } from "./audit.js";
import { DreamingEvidenceStore } from "./evidence.js";
import { dreamingOllamaOrigin } from "./ollama-http.js";
import { createOllamaDreamExtractor, eligibleOllamaDreamModel } from "./ollama.js";
import { createGatewayDreamExtractor } from "./antigravity.js";
import { createPersonalDreamRunner, type DreamingExtractor } from "./personal-runner.js";
import { acceptDreamingProposal, readDreamingProposals, readProposalEvidence, rejectDreamingProposal } from "./proposal-store.js";
import type { DreamingSettings } from "./contracts.js";
import { registerDreamingRoutes } from "./routes.js";
import { tickDreaming, type DreamingTickDeps } from "./scheduler.js";
import { DreamingStore } from "./store.js";
import { probeDreamModel } from "./probe.js";
import { triageAudit } from "./triage.js";

const BATCH_SIZE = 8;
const POLL_MS = 15_000;
const scopedKey = z.tuple([z.string(), z.null(), z.string(), z.uuid()]);

export type PersonalDreamRunner = (scope: TrustedScope, workspaceId: string,
  work: Parameters<DreamingTickDeps["run"]>[0]) => ReturnType<DreamingTickDeps["run"]>;

interface RuntimeDeps {
  readonly pool: ProPool;
  readonly appId: string;
  readonly accounts: Pick<AuthStore, "identify" | "byActorId"> & Partial<Pick<AuthStore, "owner">>;
  readonly workspaces: Pick<WorkspaceStore, "get" | "personal">;
  readonly operator: (scope: TrustedScope) => boolean;
  readonly modelAvailable: (provider: string, model: string, scope: TrustedScope) => boolean | Promise<boolean>;
  readonly probeModel?: (scope: TrustedScope, settings: DreamingSettings) => Promise<boolean>;
  readonly runPersonal?: PersonalDreamRunner;
  readonly extractPersonal?: DreamingExtractor;
  readonly now?: () => number;
  readonly pollMs?: number;
}

function parseOwner(key: string) {
  try {
    const [appId, , actorId, workspaceId] = scopedKey.parse(JSON.parse(key));
    return { scope: scopeFromAuthenticatedIdentity({ appId: parseId("app", appId), actorId: parseId("actor", actorId) }), workspaceId };
  } catch { return null; }
}

function accessFor(deps: RuntimeDeps) {
  return async (scope: TrustedScope, workspaceId: string | null): Promise<DreamingAccess> => {
    const workspace = workspaceId ? await deps.workspaces.get(scope, workspaceId).catch(() => null) : null;
    return { scope, workspaceId, operator: deps.operator(scope),
      canReadWorkspace: workspace?.kind === "private" && workspace.actor_id === scope.actorId };
  };
}

function consentFor(deps: RuntimeDeps) {
  return async (access: DreamingAccess, settings: DreamingSettings) => {
    if (settings.mode !== "personal" || !settings.enabled || !settings.model) return undefined;
    const model = settings.model;
    if (!await deps.modelAvailable(model.provider, model.model, access.scope)) return undefined;
    if (!sufficientEvidenceBudget(deps.extractPersonal, settings.maxTokensPerRun, model.provider)) return undefined;
    // The authenticated settings write is the explicit opt-in for this provider, model and workspace.
    return { ...model, backgroundAllowed: true, hardOutputLimit: true };
  };
}

function sufficientEvidenceBudget(extract: DreamingExtractor | undefined, maxTokens: number, provider: string) {
  return (extract?.maxEvidenceBytes?.(maxTokens, provider) ?? Infinity) >= 512;
}

function identifyFor(deps: RuntimeDeps) {
  return async (request: FastifyRequest) => {
    const token = bearer(request);
    if (!token?.startsWith("vps_")) return null;
    const actor = await deps.accounts.identify(token);
    return actor?.onboarded ? scopeFromAuthenticatedIdentity({
      actorId: parseId("actor", actor.actorId), appId: parseId("app", deps.appId),
    }) : null;
  };
}

function gateStatus(deps: RuntimeDeps, store: DreamingStore, now: () => number) {
  const consent = consentFor(deps);
  return async (access: DreamingAccess, settings: DreamingSettings) => {
    const at = now();
    const window = activeDreamWindow(settings.schedule, at);
    const taken = window ? await store.windowTaken(dreamingOwnerKey(settings.mode, access), window.key) : false;
    const recent = at - settings.schedule.minIdleMinutes * 60_000;
    const activity = settings.mode === "personal" ? await foregroundActivity(deps.pool, access.scope, recent)
      : await installationActivity(deps.pool, access.scope.appId, recent);
    const allowed = await consent(access, settings);
    return evaluateDreamingGate({ settings, access, ...(allowed ? { consent: allowed } : {}),
      now: at, activity, allocatedSlots: () => Number(taken) });
  };
}

function scheduleScope(deps: RuntimeDeps, store: DreamingStore, now: () => number, runner?: PersonalDreamRunner) {
  const access = accessFor(deps);
  const consent = consentFor(deps);
  return async (key: string, signal: AbortSignal) => {
    const target = parseOwner(key);
    if (!target || target.scope.appId !== deps.appId || !runner) return;
    const readFacts = async () => {
      const account = await deps.accounts.byActorId(target.scope.actorId);
      const settings = await store.settings(key);
      if (!account?.onboarded || settings?.mode !== "personal") return null;
      const permission = await access(target.scope, target.workspaceId);
      const allowed = await consent(permission, settings);
      return { settings, access: permission, ...(allowed ? { consent: allowed } : {}),
        activity: await foregroundActivity(deps.pool, target.scope, now() - settings.schedule.minIdleMinutes * 60_000) };
    };
    await tickDreaming({ store, now, signal, readFacts,
      run: work => runner(target.scope, target.workspaceId, work) });
  };
}

function scheduleAudit(deps: RuntimeDeps, store: DreamingStore, now: () => number) {
  return async (signal: AbortSignal) => {
    const account = await deps.accounts.owner?.();
    if (!account?.onboarded) return;
    const scope = scopeFromAuthenticatedIdentity({ appId: parseId("app", deps.appId), actorId: parseId("actor", account.actorId) });
    const access: DreamingAccess = { scope, workspaceId: null, canReadWorkspace: false, operator: deps.operator(scope) };
    const key = JSON.stringify(["installation_audit", deps.appId]);
    const readFacts = async () => {
      const settings = await store.settings(key);
      const current = await deps.accounts.byActorId(scope.actorId);
      if (!current?.onboarded || settings?.mode !== "installation_audit") return null;
      return { settings, access: { ...access, operator: deps.operator(scope) },
        activity: await installationActivity(deps.pool, deps.appId, now() - settings.schedule.minIdleMinutes * 60_000) };
    };
    await tickDreaming({ store, now, signal, readFacts, run: async work => {
      const report = await collectInstallationAudit(deps.pool, deps.appId, now(), process.env.npm_package_version ?? "unknown");
      const findings = report.findings.map(({ recommendation: _recommendation, ...finding }) =>
        ({ ...finding, evidence: finding.evidence.slice(0, 1) }));
      const summary = JSON.stringify({ from: report.from, to: report.to, version: report.version, truncated: report.truncated,
        findings, limitations: report.limitations });
      return { runId: work.id, summary, candidateIds: [], finishedAt: new Date(now()).toISOString(), modelCalls: 0, tokens: 0 };
    } });
  };
}

export function createDreamingRuntime(deps: RuntimeDeps) {
  const now = deps.now ?? Date.now;
  const store = new DreamingStore(deps.pool, now);
  const evidence = new DreamingEvidenceStore(deps.pool, now);
  const runner = deps.extractPersonal ? createPersonalDreamRunner(evidence, deps.extractPersonal, now) : deps.runPersonal;
  const runScope = scheduleScope(deps, store, now, runner);
  const runAudit = scheduleAudit(deps, store, now);
  const controller = new AbortController();
  let after = "";
  let interval: ReturnType<typeof setInterval> | undefined;
  let active: Promise<void> | undefined;

  const batch = async () => {
    const owners = await store.enabledPersonal(after, BATCH_SIZE);
    for (const key of owners) {
      if (controller.signal.aborted) return;
      await runScope(key, controller.signal).catch(() => console.warn(JSON.stringify({ event: "dreaming_scope_failed" })));
    }
    after = owners.length === BATCH_SIZE ? owners.at(-1)! : "";
    await runAudit(controller.signal);
  };
  const tick = () => {
    if (controller.signal.aborted) return;
    return active ??= batch().catch(() => console.warn(JSON.stringify({ event: "dreaming_scheduler_failed" })))
      .finally(() => { active = undefined; });
  };
  return {
    register(app: FastifyInstance) {
      registerDreamingRoutes(app, { store, evidence, proposals: (owner, id) => readDreamingProposals(deps.pool, evidence, owner, id),
        personalWorkspace: async scope => (await deps.workspaces.personal(scope)).id,
        installationAudit: scope => collectInstallationAudit(deps.pool, scope.appId, now(), process.env.npm_package_version ?? "unknown"),
        installationTriage: async scope => ({ candidates: triageAudit((await collectInstallationAudit(deps.pool, scope.appId, now(),
          process.env.npm_package_version ?? "unknown")).findings) }),
        status: gateStatus(deps, store, now),
        ...(deps.probeModel ? { probe: (access: DreamingAccess, settings: DreamingSettings) => deps.probeModel!(access.scope, settings) } : {}),
        reject: (owner, run, id, revision, reason) => rejectDreamingProposal(deps.pool, evidence, owner, run, id, revision, reason, now),
        acknowledge: (owner, run, id, revision, reason) =>
          rejectDreamingProposal(deps.pool, evidence, owner, run, id, revision, reason, now, "acknowledged"),
        proposalEvidence: (owner, run, id) => readProposalEvidence(deps.pool, evidence, owner, run, id),
        accept: (owner, run, id, revision, project, title) =>
          acceptDreamingProposal(deps.pool, evidence, owner, run, id, revision, project, title, now),
        timezone: hostTimezone(), identify: identifyFor(deps), access: accessFor(deps),
        consent: consentFor(deps), available: mode => mode === "installation_audit" || runner !== undefined });
    },
    start() {
      if (interval || controller.signal.aborted) return;
      interval = setInterval(() => void tick(), deps.pollMs ?? POLL_MS);
      interval.unref();
      void tick();
    },
    async stop() {
      clearInterval(interval);
      controller.abort();
      await active;
    },
  };
}

export function createProDreaming(pool: ProPool, appId: string, accounts: AuthStore, workspaces: WorkspaceResourcesPool,
  models: DynamicModelManager, selection: ReturnType<typeof userModelSelection>, runner?: PersonalDreamRunner) {
  const origin = dreamingOllamaOrigin(process.env);
  const gateway = createGatewayDreamExtractor((provider, model) => models.resolveRunModel({ provider, model }).gateway);
  const ollama = origin ? createOllamaDreamExtractor(origin) : undefined;
  const extractPersonal: DreamingExtractor = Object.assign(
    (request: Parameters<DreamingExtractor>[0]) => {
      const adapter = request.provider === "ollama" ? ollama : gateway;
      if (!adapter) throw new Error("Dreaming provider unavailable");
      return adapter(request);
    }, { maxEvidenceBytes: (tokens: number, provider?: string) => {
      const adapter = provider === "ollama" ? ollama : gateway;
      return adapter?.maxEvidenceBytes?.(tokens) ?? 0;
    } });
  return createDreamingRuntime({
    pool, appId, accounts, workspaces: workspaces.store, operator: scope => workspaces.operator(scope),
    modelAvailable: async (provider, model, scope) => {
      if (!isProvider(provider) || provider === "ollama" && (!ollama || !eligibleOllamaDreamModel(model))) return false;
      try {
        if (provider === "ollama") await models.refreshCatalog();
        return await selection.isConfigured(scope, provider, model);
      } catch { return false; }
    },
    probeModel: (scope, settings) => probeDreamModel(extractPersonal, scope, settings),
    ...(runner ? { runPersonal: runner } : { extractPersonal }),
  });
}
