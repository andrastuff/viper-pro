import http from "node:http";
import { registerSelfCheckTools } from "../runtime/self-check/tools.js";
import path from "node:path";
import { z } from "zod";
import { scopedAccess } from "./scoped-access.js";
import type { TrustedScope } from "viper-engine";
import type { ProcedureBank } from "../procedures/bank.js";
import { registerProcedureTools } from "../procedures/mcp.js";
import type { ConversationHistoryReader } from "../conversations/reader.js";
import { registerConversationTools } from "../conversations/mcp.js";
import { handleMedia } from "./media-route.js";
import { toolFailure } from "./tool-errors.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { OS_REGISTRY, dispatchOsTool } from "../tools/os/index.js";
import { startToolHeartbeat } from "./tool-heartbeat.js";
import { sharedDirtyTracker } from "../tools/os/dirty-files.js";
import { finishVerification, snapshotVerification } from "../tools/os/revision-verification.js";
import { withEditSnapshot } from "../tools/os/code/edit-snapshot.js";
import { compactShellEnvelope } from "./shell-envelope.js";
import { withImage, withClaims, formatted, syncCodeGraphAfterTool } from "./mcp-result-pipeline.js";
import { recoveryEvidenceOf, recoveryEvidenceOfError, withRecoveryEvidence, type RecoveryEvidence } from "../tools/os/recovery-evidence.js";
import { withPublishedScreenshot } from "../browser/publish-screenshot.js";
import type { SkillEngine } from "../skills/index.js";
import { registerSkillTools } from "../skills/mcp.js";
import { registerPythonTools } from "../python/mcp.js";
import type { PythonWorkspace } from "../python/workspace.js";
import type { JobManager } from "../jobs/manager.js";
import { callingRun } from "./calling-run.js";
import { registerJobTools } from "../jobs/mcp.js";
import type { WorkspaceResourcesPool } from "../workspace/resources.js";
import { permittedOsTool } from "../workspace/access.js";
import { registerWorkspaceTools } from "../workspace/mcp.js";
import { routeWorkspace } from "./workspace-routing.js";
import type { EvolutionService } from "../evolution/service.js";
import { registerEvolutionTools } from "../evolution/mcp.js";
import { assertWorkspaceExecution } from "../workspace/security.js";
import { registerStatusTool, type ActiveModelInfo } from "./status-tool.js";
import { screenshotImage } from "./image-result.js";
import type { FingerprintRecord } from "../runtime/fingerprint.js";
import type { WorkClaims } from "../coordination/claims.js";
import { registerClaimTools } from "../coordination/mcp.js";
import { registerUsageTool } from "../usage/mcp.js";
import { registerFollowupTools } from "../followups/mcp.js";
import { registerSelfRestartTool } from "./self-restart-tool.js";
import { activeRunCounter } from "./active-runs.js";
import type { FollowupStore } from "../followups/store.js";
import { publishArtifact, type ArtifactSigner } from "../artifacts/links.js";
import { registerArtifactTools, type ArtifactPublisher } from "../artifacts/mcp.js";
import type { AwarenessOptions } from "../memory/mcp.js";
import { isAnalystActor } from "../analyst/profile.js";
import { createAnalystMcpServer, registerAnalystTools, type AnalystServices } from "../analyst/server.js";
import { runsAsAgent, type AgentLookup } from "../custom-agents/definition.js";
import { closedReach, type ReachOf } from "../custom-agents/reach.js";
import { filterTools, MEMORY_CHOICES, toolCollector, type AgentTool, type ToolFilter } from "../custom-agents/tools.js";

export interface OsSuiteOptions extends AwarenessOptions { readonly workspaceRoot?: string; readonly skills?: SkillEngine; readonly requireDocker?: boolean; readonly python?: PythonWorkspace; readonly jobs?: JobManager; readonly procedures?: ProcedureBank; readonly scope?: TrustedScope;
  readonly history?: ConversationHistoryReader;
  readonly workspaces?: WorkspaceResourcesPool; readonly workspaceContext?: Awaited<ReturnType<WorkspaceResourcesPool["resolve"]>>; readonly evolution?: EvolutionService;
  readonly artifacts?: ArtifactSigner; readonly fingerprint?: FingerprintRecord; readonly claims?: WorkClaims;
  /** The model new runs of `scope` use (viper_status). Late-bound: the model manager starts after this server. */
  readonly activeModel?: (scope: TrustedScope) => Promise<ActiveModelInfo | undefined>;
  /** Database handle for viper_usage (token ledger of the caller's own runs). */
  readonly usageDb?: { query(sql: string, values?: readonly unknown[]): Promise<{ rows: readonly unknown[] }>; readonly dialect?: string };
  /** Scheduled follow-ups in the same conversation (schedule_followup/list/cancel). */
  readonly followups?: FollowupStore;
  readonly telegram?: { registerMcp(server: McpServer, scope?: TrustedScope): void };
  readonly email?: { registerMcp(server: McpServer, scope?: TrustedScope): void };
  /** Tools of analyst accounts; those accounts get nothing else, also when this is missing. */
  readonly analyst?: AnalystServices;
  /** Agents built in Settings: only their ticked tools are registered; without a definition, none. */
  readonly agents?: AgentLookup;
  readonly toolFilter?: ToolFilter;
  /** Which chats of an agent the calling run may see. `agentReach` is for the whole server, `reachOf` for one agent's instance. */
  readonly agentReach?: ReachOf; readonly reachOf?: ReachOf;
  readonly elevenlabs?: { registerMcp(server: McpServer, scope?: TrustedScope, opts?: { workspaceRoot?: string }): void };
  readonly onReloadMcp?: () => Promise<{ reloaded: boolean; count?: number }> }
/* Result post-processing (bounding, checks, codes, screenshots) moved to ./mcp-result-pipeline.ts to keep this file
 * within the 300-line source budget. Composition order is unchanged: sync graph -> dirty tracker/verification ->
 * claims -> published screenshot -> formatted -> image blocks. */
export function createOsMcpServerInstance(options: OsSuiteOptions = {}) {
  if (options.workspaceContext) assertWorkspaceExecution(options.workspaceContext);
  if (options.requireDocker && options.python?.runtime.config.backend === "native") throw new Error("Mandatory Docker cannot expose native Python tools");
  const server = new McpServer({ name: "viper-pro-os-suite", version: "0.2.0" });
  if (options.toolFilter) filterTools(server, options.toolFilter);
  const publish = artifactPublisher(options);
  for (const tool of OS_REGISTRY) {
    if (options.workspaceContext && !permittedOsTool(tool.name, options.workspaceContext.operator)) continue;
    server.registerTool(tool.name, { description: tool.description, inputSchema: tool.schema,
      annotations: { readOnlyHint: tool.readOnly, destructiveHint: !tool.readOnly, openWorldHint: !tool.readOnly } }, async (args, extra) => {
      const stopHeartbeat = startToolHeartbeat(extra);
      try {
        const unrestricted = options.workspaceContext?.operator === true;
        const verification = tool.name === "os_project_check" ? await snapshotVerification(options.workspaceRoot, args.cwd) : undefined;
        let evidence: RecoveryEvidence | undefined;
        const synced = await withEditSnapshot(tool.name, args, options.workspaceRoot, unrestricted, async snapshot => {
          const executed = await dispatchOsTool(tool.name, args, { ...options, signal: extra.signal, unrestricted, runId: callingRun(extra._meta) });
          evidence = recoveryEvidenceOf(tool.name, executed, args, options.workspaceRoot);
          return syncCodeGraphAfterTool(tool.name, args, executed, unrestricted, options.workspaceRoot, snapshot);
        });
        const tracked = verification === undefined ? sharedDirtyTracker.syncToolResult(tool.name, args, synced, options.workspaceRoot) : await finishVerification(synced, verification);
        const withClaim = await withClaims(tool.name, tracked, options.claims);
        const enriched = await withPublishedScreenshot(tool.name, withClaim, publish, options.workspaceRoot);
        const result = await formatted(tool.name, compactShellEnvelope(tool.name, args, enriched), options.workspaceRoot, args);
        return withImage(withRecoveryEvidence(result, evidence), await screenshotImage(tool.name, enriched, options.workspaceRoot));
      }
      catch (error) { return withRecoveryEvidence(await toolFailure(error, options.workspaceRoot), recoveryEvidenceOfError(tool.name, error)); }
      finally { stopHeartbeat(); }
    });
  }
  registerExtensions(server, options);
  return server;
}
function agentServer(options: OsSuiteOptions, actorId: string): McpServer {
  const tools = new Set(options.agents?.get(actorId)?.tools ?? []);
  return createOsMcpServerInstance({ ...options, toolFilter: name => tools.has(name), reachOf: options.agentReach ?? closedReach });
}
/** Analyst accounts are recognised by their verified scope, before any general tool is registered. */
function serverFor(options: OsSuiteOptions, scope: TrustedScope | undefined): McpServer {
  if (scope && runsAsAgent(scope.actorId, options.agents)) return agentServer(options, scope.actorId);
  if (!scope || !isAnalystActor(scope.actorId)) return createOsMcpServerInstance(options);
  const context = options.workspaceContext;
  if (!options.analyst || !context) throw new Error("Analyst tools are unavailable");
  return createAnalystMcpServer(options.analyst, { scope, workspaceRoot: context.workspaceRoot, publish: artifactPublisher(options) });
}
/** Download links are bound to the authenticated workspace of this call, never to tool arguments. */
function artifactPublisher(options: OsSuiteOptions): ArtifactPublisher | undefined {
  const context = options.workspaceContext, signer = options.artifacts;
  if (!context || !signer) return undefined;
  return relPath => publishArtifact(signer, { workspaceId: context.workspace.id, actorId: context.scope.actorId, root: context.workspaceRoot }, relPath);
}
function registerExtensions(server: McpServer, options: OsSuiteOptions) {
  const publish = artifactPublisher(options);
  registerCoreExtensions(server, options, publish);
  registerWorkspaceExtensions(server, options);
  const workspace = options.workspaceContext;
  // Only for agents and their tool catalogue: an ordinary account has no filter and does not get the company database.
  if (options.toolFilter && options.analyst && workspace) registerAnalystTools(server, options.analyst, { scope: workspace.scope, workspaceRoot: workspace.workspaceRoot, publish });
  if (workspace?.operator === true) registerSelfRestartTool(server, { followups: options.followups, scope: workspace.scope, activeRuns: activeRunCounter(options.usageDb) });
}
function registerCoreExtensions(server: McpServer, options: OsSuiteOptions, publish: ArtifactPublisher | undefined) {
  if (publish) registerArtifactTools(server, publish);
  if (options.skills) registerSkillTools(server, options.skills, options.requireDocker, publish, options.onReloadMcp,
    options.workspaceContext?.operator !== false && options.workspaceContext?.workspace.kind !== "shared");
  if (options.python?.runtime.config.enabled) registerPythonTools(server, options.python);
  registerJobs(server, options);
}
function registerJobs(server: McpServer, options: OsSuiteOptions) {
  const scope = options.workspaceContext?.scope ?? options.scope;
  if (options.jobs) registerJobTools(server, options.jobs, options.followups && scope ? { followups: options.followups, scope } : undefined);
}
/** An agent's ticks decide, not its role. */
const channelTools = (options: OsSuiteOptions) => options.workspaceContext?.operator !== false || options.toolFilter !== undefined;
function registerWorkspaceScopedTools(server: McpServer, options: OsSuiteOptions, scope: OsSuiteOptions["scope"]) {
  if (options.procedures) registerProcedureTools(server, options.procedures, options.scope);
  if (options.workspaces && options.workspaceContext) registerWorkspaceTools(server, options.workspaces, options.workspaceContext.scope,
    options.workspaceContext.workspace.id, options.workspaceContext.workspaceRoot, options);
  if (channelTools(options)) {
    options.telegram?.registerMcp(server, scope);
    options.email?.registerMcp(server, scope);
    options.elevenlabs?.registerMcp(server, scope, options.workspaceRoot ? { workspaceRoot: options.workspaceRoot } : undefined);
  }
}
function registerWorkspaceExtensions(server: McpServer, options: OsSuiteOptions) {
  const scope = options.workspaceContext?.scope ?? options.scope;
  registerWorkspaceScopedTools(server, options, scope);
  registerEvolution(server, options);
  registerStatus(server, options);
  registerHistory(server, options);
  if (options.usageDb) registerUsageTool(server, options.usageDb, scope);
  registerSelfCheckTools(server, scope);
  if (options.followups) registerFollowupTools(server, options.followups, scope, options.reachOf);
  if (options.claims) registerClaimTools(server, options.claims);
  registerMcpReloadTool(server, options);
}
function registerMcpReloadTool(server: McpServer, options: OsSuiteOptions) {
  server.registerTool("os_mcp_reload", {
    description: "Hot-reload all MCP tools, installed skills, and workspace extensions without restarting the conversation or server. Call when skills, scripts, or plugins have been added or updated.",
    inputSchema: z.object({ reason: z.string().max(128).optional().describe("Optional short reason for reloading MCP tools/skills (max 128 chars).") }).strict(),
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const refreshedSkills = options.workspaces ? await options.workspaces.refreshAllSkills() : 0;
      if (options.skills) await options.skills.refresh();
      const customReload = options.onReloadMcp ? await options.onReloadMcp() : undefined;
      const skillsCount = options.skills?.loaderRef.list().length ?? 0;
      return formatted("os_mcp_reload", {
        ok: true,
        reloaded: true,
        skillsCount,
        refreshedWorkspaces: refreshedSkills,
        ...(customReload ? { details: customReload } : {}),
        timestamp: Date.now(),
        message: "MCP tools and skills hot-reloaded successfully. Newly installed capabilities are live.",
      });
    } catch (error) {
      return toolFailure(error, options.workspaceRoot);
    }
  });
}
/** Chat history is always the caller's own: scope comes from the verified credential, not from tool arguments. */
function registerHistory(server: McpServer, options: OsSuiteOptions) {
  if (options.history) registerConversationTools(server, options.history, options.workspaceContext?.scope ?? options.scope, options.reachOf);
}
function registerStatus(server: McpServer, options: OsSuiteOptions) {
  const context = options.workspaceContext;
  if (!context) return;
  const activeModel = options.activeModel;
  registerStatusTool(server, context.isolation, context.operator, options.fingerprint, { workspaceRoot: context.workspaceRoot, claims: options.claims,
    model: activeModel ? () => activeModel(context.scope) : undefined });
}
function registerEvolution(server: McpServer, options: OsSuiteOptions) {
  if (options.evolution && options.workspaceContext?.operator) registerEvolutionTools(server, options.evolution, options.workspaceContext.scope);
}
export interface OsMcpHttpServer { readonly url: string; readonly accessToken: string; credentialForScope(scope: TrustedScope): string; close(): Promise<void>;
  /** Every tool this account could tick for an agent. */
  toolCatalog(scope: TrustedScope): Promise<readonly AgentTool[]> }
/** Stateless request-scoped transports support multiple engine clients without sharing protocol state. */
export async function startOsMcpHttpServer(port = 4401, host = "127.0.0.1", options: OsSuiteOptions = {}): Promise<OsMcpHttpServer> {
  const active = new Set<McpServer>(); let closing: Promise<void> | undefined;
  const access = scopedAccess();
  const server = http.createServer((req, res) => {
    void handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
  });
  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    if (!access.accepts(req)) { res.writeHead(401, { "Cache-Control": "no-store" }).end(); return; }
    const scope = access.scope(req);
    if (!workspaceAuthenticated(options, scope)) { res.writeHead(401).end(); return; }
    if (await handleMedia(req, res, options, scope)) return;
    if (!mcpPath(req.url)) { res.writeHead(404).end(); return; }
    if (req.method !== "POST") { res.writeHead(405, { Allow: "POST" }).end(); return; }
    if (serverBusy(closing, active.size)) { res.writeHead(503).end(); return; }
    const body = await requestBody(req);
    const routed = await authorizedRoute(options, scope, body, res); if (!routed) return;
    const mcp = serverFor(routed.options, scope); active.add(mcp);
    // Streamed responses (SSE) are required for notifications/progress: a single-shot JSON response
    // has no channel to carry them, so long tools appeared dead to the client transport.
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: false });
    const release = () => { active.delete(mcp); void mcp.close().catch(() => undefined); };
    res.once("close", release);
    try { await mcp.connect(transport); await transport.handleRequest(req, res, routed.body); }
    catch { if (!res.headersSent) res.writeHead(400); res.end(); release(); }
  }
  server.requestTimeout = 15000; server.headersTimeout = 10000; server.maxConnections = 64;
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(port, host, resolve); });
  const address = server.address(); if (!address || typeof address === "string") throw new Error("MCP bind failed");
  return { url: `http://${host}:${address.port}/mcp`, accessToken: access.token, credentialForScope: access.issue, toolCatalog: scope => toolCatalog(options, scope), close: () => closing ??= (async () => {
    await Promise.allSettled([...active].map(mcp => mcp.close()));
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  })() };
}
async function toolCatalog(options: OsSuiteOptions, scope: TrustedScope): Promise<readonly AgentTool[]> {
  const routed = await routeWorkspace(options, scope, { method: "tools/list" }), found: AgentTool[] = [];
  await createOsMcpServerInstance({ ...routed.options, toolFilter: toolCollector(found) }).close();
  return [...found, ...MEMORY_CHOICES].sort((a, b) => a.name.localeCompare(b.name));
}
function workspaceAuthenticated(options: OsSuiteOptions, scope?: TrustedScope) { return !options.workspaces || scope !== undefined; }
function serverBusy(closing: Promise<void> | undefined, count: number) { return closing !== undefined || count >= 16; }
async function authorizedRoute(options: OsSuiteOptions, scope: TrustedScope | undefined, body: unknown, res: http.ServerResponse) {
  try { return await routeWorkspace(options, scope, body); }
  catch (error) {
    const request = body as { method?: unknown; id?: unknown };
    if (request?.method === "tools/call") res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: toolFailure(error) }));
    else res.writeHead(403).end();
    return undefined;
  }
}

function mcpPath(url: string | undefined) { return (url ?? "").split("?")[0]?.replace(/\/$/, "") === "/mcp"; }
async function requestBody(req: http.IncomingMessage) {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of req) {
    const data = Buffer.from(chunk); size += data.length; if (size > 1048576) throw new Error("Request too large"); chunks.push(data);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}
