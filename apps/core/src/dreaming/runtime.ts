import { parseId, scopeFromAuthenticatedIdentity, type TrustedScope } from "viper-engine";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { bearer } from "../auth/http.js";
import type { AuthStore } from "../auth/store.js";
import type { ProPool } from "../runtime/database.js";
import type { WorkspaceStore } from "../workspace/store.js";
import type { WorkspaceResourcesPool } from "../workspace/resources.js";
import type { DynamicModelManager } from "../models/dynamic.js";
import type { DreamingAccess } from "./access.js";
import { foregroundActivity } from "./activity.js";
import { DreamingEvidenceStore } from "./evidence.js";
import { dreamingOllamaOrigin } from "./ollama-http.js";
import { createOllamaDreamExtractor, eligibleOllamaDreamModel } from "./ollama.js";
import { createAntigravityDreamExtractor } from "./antigravity.js";
import { createPersonalDreamRunner, type DreamingExtractor } from "./personal-runner.js";
import { readDreamingProposals } from "./proposal-store.js";
import type { DreamingSettings } from "./contracts.js";
import { registerDreamingRoutes } from "./routes.js";
import { tickDreaming, type DreamingTickDeps } from "./scheduler.js";
import { DreamingStore } from "./store.js";

const BATCH_SIZE = 8;
const POLL_MS = 15_000;
const scopedKey = z.tuple([z.string(), z.null(), z.string(), z.uuid()]);

export type PersonalDreamRunner = (scope: TrustedScope, workspaceId: string,
  work: Parameters<DreamingTickDeps["run"]>[0]) => ReturnType<DreamingTickDeps["run"]>;

interface RuntimeDeps {
  readonly pool: ProPool;
  readonly appId: string;
  readonly accounts: Pick<AuthStore, "identify" | "byActorId">;
  readonly workspaces: Pick<WorkspaceStore, "get">;
  readonly operator: (scope: TrustedScope) => boolean;
  readonly modelAvailable: (provider: string, model: string) => boolean;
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
  return async (_access: DreamingAccess, settings: DreamingSettings) => {
    if (settings.mode !== "personal" || !settings.enabled || !settings.model) return undefined;
    const model = settings.model;
    if (!deps.modelAvailable(model.provider, model.model)) return undefined;
    if (!sufficientEvidenceBudget(deps.extractPersonal, settings.maxTokensPerRun)) return undefined;
    // The authenticated settings write is the explicit opt-in for this provider, model and workspace.
    return { ...model, backgroundAllowed: true, hardOutputLimit: true };
  };
}

function sufficientEvidenceBudget(extract: DreamingExtractor | undefined, maxTokens: number) {
  return (extract?.maxEvidenceBytes?.(maxTokens) ?? Infinity) >= 512;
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

export function createDreamingRuntime(deps: RuntimeDeps) {
  const now = deps.now ?? Date.now;
  const store = new DreamingStore(deps.pool, now);
  const evidence = new DreamingEvidenceStore(deps.pool, now);
  const runner = deps.extractPersonal ? createPersonalDreamRunner(evidence, deps.extractPersonal, now) : deps.runPersonal;
  const runScope = scheduleScope(deps, store, now, runner);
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
  };
  const tick = () => {
    if (controller.signal.aborted) return;
    return active ??= batch().catch(() => console.warn(JSON.stringify({ event: "dreaming_scheduler_failed" })))
      .finally(() => { active = undefined; });
  };
  return {
    register(app: FastifyInstance) {
      registerDreamingRoutes(app, { store, evidence, proposals: (owner, id) => readDreamingProposals(deps.pool, evidence, owner, id),
        timezone: "UTC", identify: identifyFor(deps), access: accessFor(deps),
        consent: consentFor(deps), available: mode => mode === "personal" && runner !== undefined });
    },
    start() {
      if (!runner || interval || controller.signal.aborted) return;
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
  models: DynamicModelManager, runner?: PersonalDreamRunner) {
  const origin = dreamingOllamaOrigin(process.env);
  const antigravity = process.env.VIPER_DREAMING_ANTIGRAVITY === "true"
    ? createAntigravityDreamExtractor(models.resolveRunModel({ provider: "antigravity", model: "fixture" }).gateway) : undefined;
  const ollama = origin && process.env.VIPER_DREAMING_OLLAMA === "true" ? createOllamaDreamExtractor(origin) : undefined;
  const extractPersonal: DreamingExtractor | undefined = antigravity || ollama ? Object.assign(
    (request: Parameters<DreamingExtractor>[0]) => {
      const adapter = request.provider === "antigravity" ? antigravity : request.provider === "ollama" ? ollama : undefined;
      if (!adapter) throw new Error("Dreaming provider unavailable");
      return adapter(request);
    }, { maxEvidenceBytes: (tokens: number) => Math.min(antigravity?.maxEvidenceBytes?.(tokens) ?? Infinity,
      ollama?.maxEvidenceBytes?.(tokens) ?? Infinity) }) : undefined;
  return createDreamingRuntime({
    pool, appId, accounts, workspaces: workspaces.store, operator: scope => workspaces.operator(scope),
    modelAvailable: (provider, model) => provider === "antigravity" ? Boolean(antigravity) && models.isConfigured("antigravity", model)
      : Boolean(ollama) && provider === "ollama" && eligibleOllamaDreamModel(model) && models.isConfigured("ollama", model),
    ...(runner ? { runPersonal: runner } : extractPersonal ? { extractPersonal } : {}),
  });
}
