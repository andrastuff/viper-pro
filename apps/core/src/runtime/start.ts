import { fileScheduleGate } from "../followups/schedule-gate.js";
import { assertSchemaReady, createEngineLearning, createEngineRecall, runEffortFromDatabase, type TrustedScope } from "viper-engine";
import { ProcedureBank } from "../procedures/bank.js";
import { ProcedureEvidenceReader } from "../procedures/evidence.js";
import { ConversationHistoryReader } from "../conversations/reader.js";
import { createProModelBinding } from "../models/binding.js";
import { DynamicModelManager } from "../models/dynamic.js";
import { anthropicToolSearch } from "../models/anthropic-search-replay.js";
import { PUBLIC_HOST_ROUTES, startProEngineHost } from "./host.js";
import { AuthStore } from "../auth/store.js";
import { SecretBox } from "../auth/crypto.js";
import { keySourceAdmin } from "../auth/key-source-admin.js";
import { prepareAccounts, setupExposed } from "../auth/bootstrap.js";
import { PUBLIC_AUTH_ROUTES } from "../auth/routes.js";
import type { AppConfig } from "../config/env.js";
import { createProEngineAdapters, createProHttpOptions } from "./engine-options.js";
import { authentication, type Authenticate } from "./authentication.js";
import { ensureOsConnectionForActor, ensureOsMcpServer, touchConnectionRevision } from "./provisioning.js";
import { isSqlite, lockProDatabase, openProDatabase } from "./database.js";
import { startOsMcpHttpServer } from "../server/os-mcp-server.js";
import { createScheduleDelivery, FollowupStore } from "../followups/store.js";
import { registerFollowupRoutes } from "../followups/routes.js";
import { registerUsageRoutes } from "../usage/conversation-usage.js";
import { loadOptimizationSettings, registerOptimizationRoutes } from "./optimization-settings.js";
import { startupFingerprint } from "./fingerprint.js";
import { WorkClaims, claimsFile } from "../coordination/claims.js";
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
import { initClaudeIntegration, stopClaudeIntegration } from "../integrations/claude/routes.js";
import { userModelSelection } from "../models/user-selection.js";
import { registerTelegramRunDiscovery } from "../channels/telegram/run-discovery.js";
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
import { contextNotesHook, withNoteEffort } from "./context-notes.js";
import { readLedger } from "../learning/ledger.js";
import { ProjectMemoryStore } from "../memory/store.js";
import { createProDreaming, type PersonalDreamRunner } from "../dreaming/runtime.js";
import { dreamingEvolutionTriage } from "../evolution/dreaming-triage.js";
import { modelManagerAuthorizer } from "../models/management-access.js";
import { createShutdown } from "./shutdown.js";
import { startPromptMemory, stopPromptMemory } from "./prompt-memory-file.js";
import { startTelemetry } from "../telemetry/exporter.js";
import { createActiveModelReader } from "./active-model.js";
import { registerCustomAgents } from "../custom-agents/index.js";
import { agentReach } from "../custom-agents/reach.js";
import { AgentRegistry } from "../custom-agents/registry.js";
import { agentAudience, agentHostAccess, agentModel } from "../custom-agents/runtime.js";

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
  readonly followups?: FollowupStore;
}
function registerProRoutes(deps: RouteDeps) {
  registerArtifactRoute(deps.app, { signer: deps.artifacts, authenticate: deps.authenticate, rootFor: deps.rootFor, log: e => console.log(JSON.stringify(e)) });
  deps.accountRuntime.register(deps.app, deps.modelManager, deps.onGoogleChanged, {
    antigravity: { tokens: deps.antigravity.service.tokens, client: deps.antigravity.service.client, appId: deps.antigravity.appId },
    chatgpt: { service: deps.chatgpt.service, appId: deps.chatgpt.appId },
  });
  const skillLoader = new SkillLoader(deps.skillsDir);
  registerSkillsRoutes(deps.app, skillLoader, deps.onSkillsChanged);
  registerGitHubSkillRoutes(deps.app, { loader: skillLoader, authenticate: deps.authenticate,
    authorize: deps.canManageSkills, onChanged: deps.onSkillsChanged, reserved: BUILTIN_SKILLS });
  if (deps.mcpHub) registerMcpRoutes(deps.app, deps.mcpHub);
  if (deps.projectMemoryStore) registerProjectMemoryRoutes(deps.app, { store: deps.projectMemoryStore, authenticate: deps.authenticate });
  registerAntigravityRoutes(deps.app, { accounts: deps.antigravity.accounts, tokens: deps.antigravity.service.tokens,
    appId: deps.antigravity.appId, verify: deps.antigravity.service.verify, resolveClient: deps.antigravity.service.resolveClient });
  registerChatGptRoutes(deps.app, deps.chatgpt);
  registerCodeGraphRoutes(deps.app, { authenticate: deps.authenticate, resolveRoot: scope => deps.rootFor(scope, "") });
  if (deps.followups) registerFollowupRoutes(deps.app, { store: deps.followups, authenticate: deps.authenticate });
  registerOptimizationRoutes(deps.app, { authenticate: deps.authenticate, store: deps.antigravity.accounts });
}

export interface ProDependencies {
  readonly createModel?: typeof createProModelBinding;
  readonly authenticate?: Authenticate;
  readonly dreamingRunner?: PersonalDreamRunner;
}

/** PLAN-CONVERSATION-SEARCH: owner-scoped chat history tools, on unless VIPER_CONVERSATION_HISTORY_ENABLED=false. */
function historyOption(config: AppConfig, pool: ConstructorParameters<typeof ConversationHistoryReader>[0]) {
  return config.conversationHistory ? { history: new ConversationHistoryReader(pool) } : {};
}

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
  agents?: AgentRegistry,
) {
  const smart = createProactiveHelpers(workspaces, pool, config.userMemory, procedures);
  const models = wrapProModels(resolveProModels(dependencies, modelManager, config.model, pool),
    { onPitfallRecovered: smart.onPitfallRecovered, ...contextNotesHook(pool), ...(agents ? { agents } : {}) });
  return { models, getProactiveContext: smart.getProactiveContext };
}

function resolveProModels(dependencies: ProDependencies, modelManager: DynamicModelManager, configModel: AppConfig["model"], pool: Parameters<typeof runEffortFromDatabase>[0]) {
  return dependencies.createModel
    ? { model: dependencies.createModel(configModel, { now: () => Date.now() }, withNoteEffort(runEffortFromDatabase(pool))) }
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

function startBackground(followups: FollowupStore, dreaming: ReturnType<typeof createProDreaming>, accounts: AuthStore,
  { telegram, email }: Awaited<ReturnType<typeof prepareAccounts>>) {
  followups.start(undefined, createScheduleDelivery({ accounts, telegram, email }));
  dreaming.start();
  void telegram.supervisor.startAll().catch(error => console.log(JSON.stringify({ event: "telegram_start_failed", error: String(error).slice(0, 200) })));
}

export async function startPro(config: AppConfig, dependencies: ProDependencies = {}) {
  await assertWorkspace(config.workspaceRoot);
  const lock = await lockProDatabase(config.database, config.appId, config.singletonWaitMs);
  const pool = await openProDatabase(config.database).catch(async error => { await lock.release(); throw error; });
  return startProLocked(config, dependencies, lock, pool);
}

async function startProLocked(config: AppConfig, dependencies: ProDependencies,
  lock: Awaited<ReturnType<typeof lockProDatabase>>, pool: Awaited<ReturnType<typeof openProDatabase>>) {
  const accounts = new AuthStore(pool), agents = new AgentRegistry(accounts), inherit = agentModel(agents, accounts), chatgpt = new ChatGptService(accounts, antigravitySecret(config));
  const auth = authentication(config.access, dependencies.authenticate, accounts, legacyLocalAllowed(config));
  const canManageModels = modelManagerAuthorizer(accounts, auth.verified, config.access.operators);
  let os: Awaited<ReturnType<typeof startOsMcpHttpServer>> | undefined;
  let host: Awaited<ReturnType<typeof startProEngineHost>> | undefined;
  let channels: Awaited<ReturnType<typeof prepareAccounts>>["telegram"] | undefined, dreaming: ReturnType<typeof createProDreaming> | undefined, telemetry: ReturnType<typeof startTelemetry>;
  const workspaces = new WorkspaceResourcesPool(new WorkspaceStore(pool), config, auth.verified, () => accounts.cachedOwnerActor(), agentHostAccess(agents)), followups = new FollowupStore(pool, undefined, undefined, fileScheduleGate(config.workspaceRoot));
  const close = createShutdown(() => [
    () => telemetry?.stop(), () => dreaming?.stop(), () => chatgpt.close(), () => followups.stop(), () => channels?.supervisor.stopAll(), () => host?.close(), () => stopPromptMemory(), () => stopClaudeIntegration(), () => os?.close(), () => workspaces.close(),
    () => closeSharedBrowserPool(), () => pool.end(), () => lock.release(),
  ]);
  try {
    await prepareDatabase(pool, config, followups); await agents.load();
    const accountRuntime = await prepareAccounts(accounts, config, inboxes => agentAudience(agents, accounts, workspaces, inboxes)); // before the model binding: loads saved keys
    const hub = new McpHub(await loadMcpHub(config.workspaceRoot), pool, scope => workspaces.operator(scope), accounts, accountRuntime.google, accountRuntime.mcpOAuth);
    const procedures = config.proceduresEnabled ? new ProcedureBank(createEngineRecall(pool), createEngineLearning(pool), new ProcedureEvidenceReader(pool)) : undefined;
    const evolution = await buildEvolutionService(config, pool, workspaces);
    let modelManagerRef: DynamicModelManager | undefined;
    const fingerprint = await startupFingerprint(config); os = await startOsMcpHttpServer(config.mcpPort, "127.0.0.1", { workspaceRoot: config.workspaceRoot, workspaces,
      artifacts: artifactSigner(config.cursorSecret, config.fileLinkTtlMs),
      activeModel: createActiveModelReader(accounts, config.workspaceRoot, () => modelManagerRef, { inherit }), agents, agentReach: agentReach(pool, agents, accountRuntime.telegram.connections),
      telegram: accountRuntime.telegram, email: accountRuntime.email, analyst: accountRuntime.analyst, elevenlabs: accountRuntime.elevenlabs, ...(fingerprint ? { fingerprint } : {}), claims: new WorkClaims(claimsFile(config.workspaceRoot)),
      ...(procedures ? { procedures } : {}), ...(evolution ? { evolution } : {}),
      hub, projectMemoryEnabled: config.userMemory, budgetProfiles: config.budgetProfiles,
      loginHealth: async scope => scope.tenantId ? undefined : accounts.expiringSessions(scope.actorId),
      onReloadMcp: async () => ({ reloaded: true, count: await touchConnectionRevision(pool, undefined, config.appId) }),
      usageDb: { query: (sql, values) => pool.query(sql, values ? [...values] : undefined), ...(isSqlite(pool) ? { dialect: "sqlite" } : {}) }, followups, ...historyOption(config, pool) });
    await ensureOsMcpServer(pool, config.appId, os.url);
    await initClaudeIntegration(config.workspaceRoot);
    await loadOptimizationSettings(accounts); await startPromptMemory(config.workspaceRoot);
    const antigravity = createAntigravityService(pool, accounts, antigravitySecret(config));
    const modelManager = createRuntimeModelManager(pool, config, antigravity.gateway, chatgpt.gateway);
    dreaming = createProDreaming(pool, config.appId, accounts, workspaces, modelManager, userModelSelection(accounts, modelManager, antigravity, chatgpt), dependencies.dreamingRunner);
    modelManagerRef = modelManager;
    const { models, getProactiveContext } = resolveSmartModels(dependencies, modelManager, config, pool, workspaces, procedures, agents);
    const authenticate = createProAuthenticator(auth, pool, config.appId, os.url);
    const routes = (app: Parameters<typeof registerArtifactRoute>[0]) =>
      registerProRoutes({ app, artifacts: artifactSigner(config.cursorSecret, config.fileLinkTtlMs), authenticate, accountRuntime,
        ...workspaceRouteOptions(pool, config.appId, workspaces), modelManager, skillsDir: config.skillsDir, canManageSkills: canManageModels,
        antigravity: { accounts, service: antigravity, appId: config.appId }, chatgpt: { accounts, service: chatgpt, appId: config.appId },
        mcpHub: { store: accounts, hub, oauth: accountRuntime.mcpOAuth, workspaceRoot: config.workspaceRoot, onChanged: () => touchConnectionRevision(pool, undefined, config.appId) },
        ...(config.userMemory ? { projectMemoryStore: workspaces.store } : {}), followups });
    const mcp = os; host = await startProEngineHost(pool, { listen: config.listen, inheritModel: inherit, modelManager, antigravity, chatgpt, canManageModels,
      keySources: keySourceAdmin(accounts, new SecretBox(antigravitySecret(config)), modelManager, config.workspaceRoot),
      routes: app => { routes(app); registerUsageRoutes(app, pool, authenticate); registerTelegramRunDiscovery(app, pool, auth.authenticate); dreaming?.register(app);
        registerCustomAgents(app, { accounts, registry: agents, telegram: accountRuntime.telegram, os: mcp, port: config.listen.port,
          refreshTools: actorId => touchConnectionRevision(pool, actorId, config.appId) }); },
      notifySchedule: createScheduleNotifier({ accounts, telegram: accountRuntime.telegram, email: accountRuntime.email }),
      http: createProHttpOptions(authenticate, config.cursorSecret, config.userMemory, [...PUBLIC_HOST_ROUTES, ...PUBLIC_AUTH_ROUTES]), engine: {
        ...createProEngineAdapters({ config, osMcpUrl: os.url, osMcpToken: os.accessToken, credentialForScope: os.credentialForScope,
        activeModel: () => { const c = modelManager.getCatalog().current; return { provider: c.provider, model: c.model }; }, hub, agents,
        getTelegramStatus: scope => telegramLiveStatus(accounts, accountRuntime.telegram, scope), getProactiveContext }), ...models } });
    channels = accountRuntime.telegram;
    startBackground(followups, dreaming, accounts, accountRuntime); telemetry = startTelemetry(pool, process.env);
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

function createRuntimeModelManager(pool: Awaited<ReturnType<typeof openProDatabase>>, config: AppConfig,
  antigravity: ConstructorParameters<typeof DynamicModelManager>[2], chatgpt: ConstructorParameters<typeof DynamicModelManager>[3]) {
  const toolSearch = anthropicToolSearch(pool, antigravitySecret(config));
  return new DynamicModelManager({ now: Date.now }, withNoteEffort(runEffortFromDatabase(pool)), antigravity, chatgpt, toolSearch);
}
