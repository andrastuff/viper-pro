import type { TrustedScope } from "viper-engine";
import type { prepareAccounts } from "../auth/bootstrap.js";
import type { AuthStore } from "../auth/store.js";
import type { AppConfig } from "../config/env.js";
import { WorkClaims, claimsFile } from "../coordination/claims.js";
import { ConversationHistoryReader } from "../conversations/reader.js";
import type { EvolutionService } from "../evolution/service.js";
import type { FollowupStore } from "../followups/store.js";
import { claudeAuthSource } from "../integrations/claude/routes.js";
import type { GitHubCredentials } from "../integrations/github/credentials.js";
import type { McpHub } from "../integrations/mcp/hub.js";
import type { DynamicModelManager } from "../models/dynamic.js";
import { userModelSelection } from "../models/user-selection.js";
import type { ProcedureBank } from "../procedures/bank.js";
import { artifactSigner } from "../artifacts/links.js";
import type { startOsMcpHttpServer } from "../server/os-mcp-server.js";
import type { WorkspaceResourcesPool } from "../workspace/resources.js";
import { isSqlite, type openProDatabase } from "./database.js";
import type { startupFingerprint } from "./fingerprint.js";
import { touchConnectionRevision } from "./provisioning.js";

type Pool = Awaited<ReturnType<typeof openProDatabase>>;
type OsOptions = Parameters<typeof startOsMcpHttpServer>[2];

function historyOption(config: AppConfig, pool: ConstructorParameters<typeof ConversationHistoryReader>[0]) {
  return config.conversationHistory ? { history: new ConversationHistoryReader(pool) } : {};
}

function createActiveModelReader(accounts: AuthStore, workspaceRoot: string, getManager: () => DynamicModelManager | undefined) {
  return async (scope: TrustedScope) => {
    const modelManager = getManager();
    if (!modelManager) return undefined;
    const selection = await userModelSelection(accounts, modelManager).current(scope);
    return { provider: selection.provider, model: selection.model, ...(selection.effort ? { effort: selection.effort } : {}),
      ...(selection.provider === "anthropic" ? { authSource: claudeAuthSource(workspaceRoot) } : {}) };
  };
}

export interface OsServerContext {
  readonly config: AppConfig;
  readonly pool: Pool;
  readonly accounts: AuthStore;
  readonly workspaces: WorkspaceResourcesPool;
  readonly accountRuntime: Awaited<ReturnType<typeof prepareAccounts>>;
  readonly hub: McpHub;
  readonly procedures: ProcedureBank | undefined;
  readonly evolution: EvolutionService | undefined;
  readonly followups: FollowupStore;
  readonly fingerprint: Awaited<ReturnType<typeof startupFingerprint>>;
  readonly github: GitHubCredentials;
  /** The model manager is created after the OS server starts, so it is read lazily. */
  readonly activeModelManager: () => DynamicModelManager | undefined;
}

/** Everything the local OS tool server (MCP over HTTP) needs from the running application. */
export function osServerOptions(ctx: OsServerContext): OsOptions {
  const { config, pool, accounts } = ctx;
  return { workspaceRoot: config.workspaceRoot, workspaces: ctx.workspaces,
    artifacts: artifactSigner(config.cursorSecret, config.fileLinkTtlMs),
    activeModel: createActiveModelReader(accounts, config.workspaceRoot, ctx.activeModelManager),
    telegram: ctx.accountRuntime.telegram, email: ctx.accountRuntime.email, elevenlabs: ctx.accountRuntime.elevenlabs, google: ctx.accountRuntime.googleTools, ...(ctx.fingerprint ? { fingerprint: ctx.fingerprint } : {}),
    claims: new WorkClaims(claimsFile(config.workspaceRoot)),
    ...(ctx.procedures ? { procedures: ctx.procedures } : {}), ...(ctx.evolution ? { evolution: ctx.evolution } : {}),
    hub: ctx.hub, github: ctx.github, projectMemoryEnabled: config.userMemory, budgetProfiles: config.budgetProfiles,
    loginHealth: async scope => scope.tenantId ? undefined : accounts.expiringSessions(scope.actorId),
    onReloadMcp: async () => ({ reloaded: true, count: await touchConnectionRevision(pool, undefined, config.appId) }),
    usageDb: { query: (sql, values) => pool.query(sql, values ? [...values] : undefined), ...(isSqlite(pool) ? { dialect: "sqlite" } : {}) },
    followups: ctx.followups, ...historyOption(config, pool) };
}
