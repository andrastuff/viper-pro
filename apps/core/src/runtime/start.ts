import { assertSchemaReady, createEngineLearning, createEngineRecall, runEffortFromDatabase } from "viper-engine";
import { ProcedureBank } from "../procedures/bank.js";
import { ProcedureEvidenceReader } from "../procedures/evidence.js";
import { createProModelBinding } from "../models/binding.js";
import { DynamicModelManager } from "../models/dynamic.js";
import { PUBLIC_HOST_ROUTES, startProEngineHost } from "./host.js";
import { AuthStore } from "../auth/store.js";
import { prepareAccounts, setupExposed } from "../auth/bootstrap.js";
import { PUBLIC_AUTH_ROUTES } from "../auth/routes.js";
import type { AppConfig } from "../config/env.js";
import { createProEngineAdapters, createProHttpOptions } from "./engine-options.js";
import { registerGoogleSummaryRoute } from "../models/google-summary-route.js";
import { authentication, type Authenticate } from "./authentication.js";
import { ensureOsConnectionForActor, ensureOsMcpServer, touchConnectionRevision } from "./provisioning.js";
import { lockProDatabase, openProDatabase } from "./database.js";
import { startOsMcpHttpServer } from "../server/os-mcp-server.js";
import { createScheduleDelivery, FollowupStore } from "../followups/store.js";
import { registerFollowupRoutes } from "../followups/routes.js";
import { registerUsageRoutes } from "../usage/conversation-usage.js";
import { loadOptimizationSettings, registerOptimizationRoutes } from "./optimization-settings.js";
import { startupFingerprint } from "./fingerprint.js";
import { assertWorkspace } from "./workspace.js";
import { WorkspaceStore } from "../workspace/store.js";
import { WorkspaceResourcesPool } from "../workspace/resources.js";
import { assertProSchema } from "../workspace/schema.js";
import { EvolutionStore } from "../evolution/store.js";
import { EvolutionService } from "../evolution/service.js";
import { selectEvolutionEvaluator } from "../evolution/evaluation.js";
import { AdaptiveSandboxRunner } from "../sandbox/adaptive-runner.js";
import { closeSharedBrowserPool } from "../browser/pool.js";
import { artifactSigner } from "../artifacts/links.js";
import { registerArtifactRoute } from "../artifacts/route.js";
import { SkillLoader } from "../skills/loader.js";
import { BUILTIN_SKILLS, registerSkillsRoutes } from "../skills/route.js";
import { registerGitHubSkillRoutes } from "../skills/github-route.js";
import { recommendSkills } from "../skills/recommend.js";
import { telegramLiveStatus } from "./telegram-status.js";
import { initClaudeIntegration } from "../integrations/claude/routes.js";
import { userModelSelection } from "../models/user-selection.js";
import type { TrustedScope } from "viper-engine";
import { upgradeSchema } from "./schema-upgrade.js";
import { loadMcpHub } from "../integrations/mcp/config.js";
import { McpHub } from "../integrations/mcp/hub.js"; import type { McpOAuth } from "../integrations/mcp/oauth.js";
import { registerMcpRoutes } from "../integrations/mcp/routes.js";
import { registerProjectMemoryRoutes } from "../memory/routes.js";
import { peekActiveRepoMapSummary } from "../tools/os/code/memory-graph-store.js";
import { registerCodeGraphRoutes } from "../tools/os/code/routes.js";
import { createScheduleNotifier } from "../channels/notify.js";
import { createAntigravityService } from "../models/antigravity/service.js";
import { registerAntigravityRoutes } from "../models/antigravity/routes.js";
import { ChatGptService } from "../models/chatgpt/service.js";
import { registerChatGptRoutes } from "../models/chatgpt/routes.js";
import { buildProactiveContext, recordRecoveredPitfall } from "./proactive-context.js";
import { cachedBehaviorReport } from "../learning/behavior-source.js";
import { wrapSmartModel, type SmartGatewayHooks } from "./smart-gateway.js";
import { readLedger } from "../learning/ledger.js";
import { ProjectMemoryStore } from "../memory/store.js";
import { createProDreaming, type PersonalDreamRunner } from "../dreaming/runtime.js";
import { SecretBox } from "../auth/crypto.js";
import { GitHubCredentials } from "../integrations/github/credentials.js";
import { registerGitHubRoutes } from "../integrations/github/routes.js";
import { registerEvalBenchmarkRoutes } from "../evolution/benchmark-route.js";
import { osServerOptions } from "./os-server-options.js";
import { exposureWarning } from "./exposure.js";
import { registerPlanModeRoutes } from "./plan-mode-routes.js";
import { startBackground } from "./start-background.js";

import { dreamingEvolutionTriage } from "../evolution/dreaming-triage.js";
import { modelManagerAuthorizer } from "../models/management-access.js";
function createShutdown(cleanup: () => (() => Promise<unknown> | unknown)[]) {
  let closing: Promise<void> | undefined;
  return () => closing ??= (async () => {
    const results = [];
    for (const work of cleanup()) {
      try { await work(); } catch (error) { results.push(error); }
    }
    if (results.length) throw new Error("Pro shutdown failed");
  })();
}

interface RouteDeps {
  readonly app: Parameters<typeof registerArtifactRoute>[0];
  readonly artifacts: ReturnType<typeof artifactSigner>;
  readonly authenticate: Parameters<typeof registerArtifactRoute>[1]["authenticate"];
  readonly rootFor: (scope: TrustedScope, workspaceId: string) => Promise<string>;
  readonly accountRuntime: Awaited<ReturnType<typeof prepareAccounts>>;
  readonly modelManager: DynamicModelManager;
  readonly skillsDir: string;
  readonly canManageSkills: ReturnType<typeof modelManagerAuthorizer>;
  readonly onSkillsChanged?: () => Promise<void>;
  readonly onGoogleChanged: (actorId?: string) => Promise<unknown>;
  readonly projectMemoryStore?: WorkspaceStore;
  readonly mcpHub?: { readonly store: AuthStore; readonly hub: McpHub; readonly oauth?: McpOAuth; readonly workspaceRoot: string; readonly onChanged: () => Promise<unknown> };
  readonly antigravity: { readonly accounts: AuthStore; readonly service: ReturnType<typeof createAntigravityService>; readonly appId: string };
  readonly chatgpt: { readonly accounts: AuthStore; readonly service: ChatGptService; readonly appId: string };
  readonly github?: { readonly store: AuthStore; readonly box: SecretBox; readonly credentials: GitHubCredentials };
  readonly followups?: FollowupStore;
}
function registerProRoutes(deps: RouteDeps) {
  registerArtifactRoute(deps.app, { signer: deps.artifacts, authenticate: deps.authenticate, rootFor: deps.rootFor, log: e => console.log(JSON.stringify(e)) });
  deps.accountRuntime.register(deps.app, deps.modelManager, deps.onGoogleChanged);
  const skillLoader = new SkillLoader(deps.skillsDir);
  registerSkillsRoutes(deps.app, skillLoader, deps.onSkillsChanged);
  registerGitHubSkillRoutes(deps.app, { loader: skillLoader, authenticate: deps.authenticate,
    authorize: deps.canManageSkills, onChanged: deps.onSkillsChanged, reserved: BUILTIN_SKILLS });
  if (deps.mcpHub) registerMcpRoutes(deps.app, deps.mcpHub);
  if (deps.projectMemoryStore) registerProjectMemoryRoutes(deps.app, { store: deps.projectMemoryStore, authenticate: deps.authenticate });
  registerAntigravityRoutes(deps.app, { accounts: deps.antigravity.accounts, tokens: deps.antigravity.service.tokens,
    appId: deps.antigravity.appId, verify: deps.antigravity.service.verify, resolveClient: deps.antigravity.service.resolveClient,
    client: deps.antigravity.service.client });
  registerChatGptRoutes(deps.app, deps.chatgpt);
  registerCodeGraphRoutes(deps.app, { authenticate: deps.authenticate, resolveRoot: scope => deps.rootFor(scope, "") });
  if (deps.followups) registerFollowupRoutes(deps.app, { store: deps.followups, authenticate: deps.authenticate });
  if (deps.accountRuntime.google) registerGoogleSummaryRoute(deps.app, { auth: deps.antigravity.accounts, googleDeps: { accounts: deps.antigravity.accounts, google: deps.accountRuntime.google } });
  registerOptimizationRoutes(deps.app, { authenticate: deps.authenticate, store: deps.antigravity.accounts });
  registerEvalBenchmarkRoutes(deps.app, deps.authenticate);
  registerPlanModeRoutes(deps.app, deps.authenticate);
  if (deps.github) registerGitHubRoutes(deps.app, { store: deps.github.store, box: deps.github.box, github: deps.github.credentials });
}

export interface ProDependencies {
  readonly createModel?: typeof createProModelBinding;
  readonly authenticate?: Authenticate;
  readonly dreamingRunner?: PersonalDreamRunner;
}

/** PLAN-CONVERSATION-SEARCH: owner-scoped chat history tools, on unless VIPER_CONVERSATION_HISTORY_ENABLED=false. */
function legacyLocalAllowed(config: AppConfig) {
  return config.database.driver === "postgres" && !setupExposed(config);
}

function wrapProModels(models: ReturnType<typeof resolveProModels>, hooks: SmartGatewayHooks) {
  const resolveRunModel = models.resolveRunModel;
  return {
    model: wrapSmartModel(models.model, hooks),
    ...(resolveRunModel ? {
      resolveRunModel: async (pinned?: { readonly provider: string; readonly model: string }) =>
        wrapSmartModel(await Promise.resolve(resolveRunModel(pinned)), hooks),
    } : {}),
  };
}

function createProactiveHelpers(
  workspaces: WorkspaceResourcesPool,
  pool: Parameters<typeof readLedger>[0] & ConstructorParameters<typeof ProjectMemoryStore>[0],
  userMemory: boolean,
  procedures?: ProcedureBank,
) {
  const getProactiveContext = async (scope: TrustedScope, history: Parameters<typeof buildProactiveContext>[2]) => {
    const ctx = await workspaces.resolve(scope, undefined, false).catch(() => undefined);
    if (!ctx) return undefined;
    const memory = userMemory ? new ProjectMemoryStore(pool, ctx.workspace.id) : undefined;
    return buildProactiveContext({ progress: ctx.progress, ...(memory ? { memory } : {}), ...(procedures ? { procedures } : {}),
      recommendSkills: async (prompt, previous) => recommendSkills(await ctx.skills.loaderRef.catalog(), prompt, previous),
      readLedger: days => readLedger(pool, scope, days),
      readCodeMap: () => peekActiveRepoMapSummary(ctx.workspaceRoot),
      ...(userMemory ? { readBehavior: () => cachedBehaviorReport(pool, scope) } : {}) }, scope, history);
  };
  const onPitfallRecovered: SmartGatewayHooks["onPitfallRecovered"] = async (scope, pitfall) => {
    if (!userMemory) return;
    const ctx = await workspaces.resolve(scope, undefined, true).catch(() => undefined);
    if (!ctx) return;
    await recordRecoveredPitfall(new ProjectMemoryStore(pool, ctx.workspace.id), scope, pitfall.tool, pitfall.errorSnippet, pitfall.recoverySnippet);
  };
  return { getProactiveContext, onPitfallRecovered };
}

async function buildEvolutionService(config: AppConfig, pool: ConstructorParameters<typeof EvolutionStore>[0], workspaces: WorkspaceResourcesPool) {
  if (!config.evolution.enabled) return undefined;
  const dockerRunning = (await new AdaptiveSandboxRunner(config.workspaceRoot).getDockerState().catch(() => ({ daemonRunning: false }))).daemonRunning;
  const { evaluate, harnessDigest } = selectEvolutionEvaluator(config, dockerRunning);
  return new EvolutionService(config.workspaceRoot, workspaces, new EvolutionStore(pool, workspaces.store), evaluate, !config.requireDocker, harnessDigest, dreamingEvolutionTriage(pool));
}

function resolveSmartModels(
  dependencies: ProDependencies,
  modelManager: DynamicModelManager,
  config: AppConfig,
  pool: Parameters<typeof runEffortFromDatabase>[0] & Parameters<typeof readLedger>[0] & ConstructorParameters<typeof ProjectMemoryStore>[0],
  workspaces: WorkspaceResourcesPool,
  procedures?: ProcedureBank,
) {
  const smart = createProactiveHelpers(workspaces, pool, config.userMemory, procedures);
  const models = wrapProModels(resolveProModels(dependencies, modelManager, config.model, pool), {
    onPitfallRecovered: smart.onPitfallRecovered,
  });
  return { models, getProactiveContext: smart.getProactiveContext };
}

function resolveProModels(dependencies: ProDependencies, modelManager: DynamicModelManager, configModel: AppConfig["model"], pool: Parameters<typeof runEffortFromDatabase>[0]) {
  return dependencies.createModel
    ? { model: dependencies.createModel(configModel, { now: () => Date.now() }, runEffortFromDatabase(pool)) }
    : { model: modelManager.getBinding(), resolveRunModel: modelManager.resolveRunModel.bind(modelManager) };
}

function createProAuthenticator(auth: ReturnType<typeof authentication>, pool: Parameters<typeof ensureOsMcpServer>[0], appId: string, osMcpUrl: string) {
  return async (token: string) => {
    const identity = await auth.authenticate(token);
    if (!identity) return undefined;
    if (identity.tenantId) await ensureOsMcpServer(pool, appId, osMcpUrl, identity.tenantId);
    await ensureOsConnectionForActor(pool, identity.actorId, appId, identity.tenantId);
    return identity;
  };
}

function workspaceRouteOptions(pool: Awaited<ReturnType<typeof openProDatabase>>, appId: string, workspaces: WorkspaceResourcesPool) {
  return {
    rootFor: async (scope: TrustedScope, workspaceId: string) => (await workspaces.resolve(scope, workspaceId || undefined, false)).workspaceRoot,
    onSkillsChanged: async () => { await workspaces.refreshAllSkills(); await touchConnectionRevision(pool, undefined, appId); },
    onGoogleChanged: (actorId?: string) => touchConnectionRevision(pool, actorId, appId),
  };
}

export async function startPro(config: AppConfig, dependencies: ProDependencies = {}) {
  await assertWorkspace(config.workspaceRoot);
  const lock = await lockProDatabase(config.database, config.appId, config.singletonWaitMs);
  const pool = await openProDatabase(config.database).catch(async error => { await lock.release(); throw error; });
  const accounts = new AuthStore(pool), chatgpt = new ChatGptService(accounts, antigravitySecret(config));
  const auth = authentication(config.access, dependencies.authenticate, accounts, legacyLocalAllowed(config));
  const canManageModels = modelManagerAuthorizer(accounts, auth.verified, config.access.operators);
  let os: Awaited<ReturnType<typeof startOsMcpHttpServer>> | undefined;
  let host: Awaited<ReturnType<typeof startProEngineHost>> | undefined;
  let channels: Awaited<ReturnType<typeof prepareAccounts>>["telegram"] | undefined;
  let dreaming: ReturnType<typeof createProDreaming> | undefined;
  const workspaces = new WorkspaceResourcesPool(new WorkspaceStore(pool), config, auth.verified, () => accounts.cachedOwnerActor()), followups = new FollowupStore(pool);
  const close = createShutdown(() => [
    () => dreaming?.stop(), () => chatgpt.close(), () => followups.stop(), () => channels?.supervisor.stopAll(), () => host?.close(), () => os?.close(), () => workspaces.close(),
    () => closeSharedBrowserPool(), () => pool.end(), () => lock.release(),
  ]);
  try {
    await prepareDatabase(pool, config, followups);
    const accountRuntime = await prepareAccounts(accounts, config); // before the model binding: loads saved keys
    const hub = new McpHub(await loadMcpHub(config.workspaceRoot), pool, scope => workspaces.operator(scope), accounts, accountRuntime.google, accountRuntime.mcpOAuth);
    const procedures = config.proceduresEnabled ? new ProcedureBank(createEngineRecall(pool), createEngineLearning(pool), new ProcedureEvidenceReader(pool)) : undefined;
    const evolution = await buildEvolutionService(config, pool, workspaces);
    let modelManagerRef: DynamicModelManager | undefined;
    const githubBox = new SecretBox(antigravitySecret(config));
    const githubCreds = new GitHubCredentials(accounts, githubBox);
    const fingerprint = await startupFingerprint(config);
    os = await startOsMcpHttpServer(config.mcpPort, "127.0.0.1", osServerOptions({ config, pool, accounts, workspaces, accountRuntime, hub, procedures, evolution, followups,
      fingerprint, github: githubCreds, activeModelManager: () => modelManagerRef }));
    const osMcpUrl = os.url;
    await ensureOsMcpServer(pool, config.appId, osMcpUrl);
    await initClaudeIntegration(config.workspaceRoot);
    await loadOptimizationSettings(accounts);
    const antigravity = createAntigravityService(pool, accounts, antigravitySecret(config));
    const modelManager = new DynamicModelManager({ now: () => Date.now() }, runEffortFromDatabase(pool), antigravity.gateway, chatgpt.gateway);
    dreaming = createProDreaming(pool, config.appId, accounts, workspaces, modelManager, userModelSelection(accounts, modelManager, antigravity, chatgpt), dependencies.dreamingRunner);
    modelManagerRef = modelManager;
    const { models, getProactiveContext } = resolveSmartModels(dependencies, modelManager, config, pool, workspaces, procedures);
    const authenticate = createProAuthenticator(auth, pool, config.appId, os.url);
    const routes = (app: Parameters<typeof registerArtifactRoute>[0]) =>
      registerProRoutes({ app, artifacts: artifactSigner(config.cursorSecret, config.fileLinkTtlMs), authenticate, accountRuntime,
        ...workspaceRouteOptions(pool, config.appId, workspaces), modelManager, skillsDir: config.skillsDir, canManageSkills: canManageModels,
        antigravity: { accounts, service: antigravity, appId: config.appId }, chatgpt: { accounts, service: chatgpt, appId: config.appId },
        github: { store: accounts, box: githubBox, credentials: githubCreds },
        mcpHub: { store: accounts, hub, oauth: accountRuntime.mcpOAuth, workspaceRoot: config.workspaceRoot, onChanged: () => touchConnectionRevision(pool, undefined, config.appId) },
        ...(config.userMemory ? { projectMemoryStore: workspaces.store } : {}), followups });
    const exposed = exposureWarning(config.listen.host);
    if (exposed) console.warn(exposed);
    host = await startProEngineHost(pool, { listen: config.listen, modelManager, antigravity, chatgpt, canManageModels,
      routes: app => { routes(app); registerUsageRoutes(app, pool, authenticate); dreaming?.register(app); },
      notifySchedule: createScheduleNotifier({ accounts, telegram: accountRuntime.telegram, email: accountRuntime.email }),
      http: createProHttpOptions(authenticate, config.cursorSecret, config.userMemory, [...PUBLIC_HOST_ROUTES, ...PUBLIC_AUTH_ROUTES]), engine: {
        ...createProEngineAdapters({ config, osMcpUrl: os.url, osMcpToken: os.accessToken, credentialForScope: os.credentialForScope,
        activeModel: () => { const c = modelManager.getCatalog().current; return { provider: c.provider, model: c.model }; }, hub,
        getTelegramStatus: scope => telegramLiveStatus(accounts, accountRuntime.telegram, scope), getProactiveContext }), ...models } });
    channels = accountRuntime.telegram;
    startBackground(followups, dreaming, accounts, accountRuntime, { pool, skillsDir: config.skillsDir });
    void lock.lost.then(() => { process.exitCode = 1; return close(); }).catch(() => undefined);
    return { address: host.address, done: host.done, close };
  } catch (error) { await close().catch(() => undefined); throw error; }
}

async function prepareDatabase(pool: Awaited<ReturnType<typeof openProDatabase>>, config: AppConfig, followups: FollowupStore) {
  await upgradeSchema(pool, config.autoMigrate, config.appId);
  await assertSchemaReady(pool);
  await assertProSchema(pool);
  await followups.ensureSchema();
}

function antigravitySecret(config: AppConfig) { return process.env.VIPER_SECRET_KEY?.trim() || config.cursorSecret; }
