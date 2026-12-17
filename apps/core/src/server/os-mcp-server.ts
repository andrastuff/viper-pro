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
import { startHeartbeat } from "./tool-heartbeat.js";
import { sharedDirtyTracker } from "../tools/os/dirty-files.js";
import { finishVerification, snapshotVerification } from "../tools/os/revision-verification.js";
import { checkEditedFileDiagnostics } from "../tools/os/code/post-edit-check.js";
import { compactProjectChecks, isDiagnosticFindingOnly } from "../tools/os/check-outcome.js";
import { afterEdit, matchesRevision, withEditSnapshot, type EditSnapshot } from "../tools/os/code/importer-diagnostics.js";
import { PREVIOUS_FILE_SHA256 } from "../tools/os/files/edit-revision.js";
import { invalidateWorkspaceGraph, touchActiveCodeFile } from "../tools/os/code/memory-graph-store.js";
import { boundMcpResult, resolveMcpResultLimit } from "./mcp-output.js";
import { compactShellEnvelope } from "./shell-envelope.js";
import { withPublishedScreenshot } from "../browser/publish-screenshot.js";
import type { SkillEngine } from "../skills/index.js";
import { registerSkillTools } from "../skills/mcp.js";
import { registerPythonTools } from "../python/mcp.js";
import type { PythonWorkspace } from "../python/workspace.js";
import type { JobManager } from "../jobs/manager.js";
import { registerJobTools } from "../jobs/mcp.js";
import type { WorkspaceResourcesPool } from "../workspace/resources.js";
import { permittedOsTool } from "../workspace/access.js";
import { registerWorkspaceTools } from "../workspace/mcp.js";
import { routeWorkspace } from "./workspace-routing.js";
import type { EvolutionService } from "../evolution/service.js";
import { registerEvolutionTools } from "../evolution/mcp.js";
import { assertWorkspaceExecution } from "../workspace/security.js";
import { registerStatusTool, type ActiveModelInfo } from "./status-tool.js";
import { hostError } from "./error-taxonomy.js";
import { screenshotImage, type AttachedImage } from "./image-result.js";
import type { FingerprintRecord } from "../runtime/fingerprint.js";
import { claimsFor, type WorkClaims } from "../coordination/claims.js";
import { registerClaimTools } from "../coordination/mcp.js";
import { registerUsageTool } from "../usage/mcp.js";
import { registerFollowupTools } from "../followups/mcp.js";
import { registerSelfRestartTool } from "./self-restart-tool.js";
import type { FollowupStore } from "../followups/store.js";
import { publishArtifact, type ArtifactSigner } from "../artifacts/links.js";
import { registerArtifactTools, type ArtifactPublisher } from "../artifacts/mcp.js";
import type { AwarenessOptions } from "../memory/mcp.js";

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
  readonly elevenlabs?: { registerMcp(server: McpServer, scope?: TrustedScope, opts?: { workspaceRoot?: string }): void };
  readonly onReloadMcp?: () => Promise<{ reloaded: boolean; count?: number }> }
function withImage(result: Awaited<ReturnType<typeof formatted>>, image: AttachedImage) {
  if (!image.blocks.length && !image.note) return result;
  const structured = image.note ? { ...result.structuredContent, imageNote: image.note } : result.structuredContent;
  return { ...result, structuredContent: structured, content: [...result.content, ...image.blocks] };
}
async function withClaims(name: string, result: unknown, claims?: WorkClaims) {
  if (name !== "os_git_status" || !claims || !result || typeof result !== "object" || !("root" in result)) return result;
  const active = claimsFor(await claims.list().catch(() => []), String(result.root));
  return { ...result, claims: active };
}
function withCode(result: Record<string, unknown>) {
  const own = result.error;
  if (own && typeof own === "object" && "code" in own) return result;
  return { ...result, error: { ...hostError("COMMAND_FAILED"), ...(typeof own === "string" ? { detail: own } : {}) } };
}
function hasToolFailure(result: Record<string, unknown>) {
  return result.ok === false || (typeof result.exitCode === "number" && result.exitCode !== 0);
}
function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : { value };
}
function mcpSummaryText(error: boolean, findingOnly: boolean): string {
  if (error) return "Command failed; inspect the structured result.";
  return findingOnly ? "Check ran and reported issues; inspect structured checks and fix them." : "OS result attached.";
}
async function formatted(toolName: string, value: unknown, workspaceRoot?: string, args?: Record<string, unknown>) {
  const result = asRecord(value);
  const checks = compactProjectChecks(toolName, result);
  const limit = resolveMcpResultLimit(toolName, args);
  const reserve = checks === undefined ? 0 : Buffer.byteLength(JSON.stringify({ checks })) + 1;
  const preserveChecks = reserve <= limit / 2;
  const findingOnly = isDiagnosticFindingOnly(toolName, result);
  const error = !findingOnly && hasToolFailure(result);
  const bounded = await boundMcpResult(result, workspaceRoot, preserveChecks ? limit - reserve : limit);
  const evidence = checks !== undefined && preserveChecks && bounded !== result ? { ...bounded, checks } : bounded;
  return { isError: error, structuredContent: error ? withCode(evidence) : evidence, content: [{ type: "text" as const, text: mcpSummaryText(error, findingOnly) }] };
}

async function importerResults(executed: object, snapshot?: EditSnapshot) {
  const result = executed as Record<string, unknown>;
  const previousHash = (executed as Record<symbol, unknown>)[PREVIOUS_FILE_SHA256];
  if (!snapshot || previousHash !== snapshot.beforeSha256 || typeof result.sha256 !== "string") return [];
  return afterEdit(snapshot, result.sha256).catch(() => []);
}

async function attachPostEditDiagnostics(workspaceRoot: string | undefined, filePath: string, executed: unknown, mutated: boolean, unrestricted: boolean, snapshot?: EditSnapshot): Promise<unknown> {
  if (!mutated || typeof executed !== "object" || executed === null) return executed;
  const result = executed as Record<string, unknown>;
  const diags = await checkEditedFileDiagnostics(workspaceRoot, filePath, false, unrestricted).catch(() => undefined);
  const importers = await importerResults(executed, snapshot);
  const combined = [...(diags ?? []), ...importers].slice(0, 5);
  if (combined.length && typeof result.path === "string" && typeof result.sha256 === "string"
    && !await matchesRevision(result.path, result.sha256)) return executed;
  return combined.length ? { ...result, semanticDiagnostics: combined } : executed;
}

async function syncCodeGraphAfterTool(toolName: string, args: Record<string, unknown>, executed: unknown, unrestricted: boolean, workspaceRoot?: string, snapshot?: EditSnapshot): Promise<unknown> {
  if (/^os_(?:project_check|git_rollback|shell_exec)$/.test(toolName)) {
    invalidateWorkspaceGraph(workspaceRoot);
    return executed;
  }
  if (typeof args.path !== "string" || !/^os_(?:file_(?:read|write|edit)|code_(?:outline|navigate)|repo_map)$/.test(toolName)) {
    return executed;
  }
  const failed = typeof executed === "object" && executed !== null && hasToolFailure(executed as Record<string, unknown>);
  const mutated = (toolName === "os_file_write" || toolName === "os_file_edit") && !failed;
  await touchActiveCodeFile(workspaceRoot, args.path, false, toolName === "os_repo_map").catch(() => undefined);
  return attachPostEditDiagnostics(workspaceRoot, args.path, executed, mutated, unrestricted, snapshot);
}

export function createOsMcpServerInstance(options: OsSuiteOptions = {}) {
  if (options.workspaceContext) assertWorkspaceExecution(options.workspaceContext);
  if (options.requireDocker && options.python?.runtime.config.backend === "native") throw new Error("Mandatory Docker cannot expose native Python tools");
  const server = new McpServer({ name: "viper-pro-os-suite", version: "0.2.0" });
  const publish = artifactPublisher(options);
  for (const tool of OS_REGISTRY) {
    if (options.workspaceContext && !permittedOsTool(tool.name, options.workspaceContext.operator)) continue;
    server.registerTool(tool.name, { description: tool.description, inputSchema: tool.schema,
      annotations: { readOnlyHint: tool.readOnly, destructiveHint: !tool.readOnly, openWorldHint: !tool.readOnly } }, async (args, extra) => {
      // Progress notifications are only sent when the caller asked for them (MCP spec).
      const progressToken = extra._meta?.progressToken;
      const stopHeartbeat = progressToken === undefined ? undefined : startHeartbeat({
        send: (progress, message) => {
          void extra.sendNotification({ method: "notifications/progress",
            params: { progressToken, progress, message } }).catch(() => undefined);
        },
      });
      try {
        const unrestricted = options.workspaceContext?.operator === true;
        const verification = tool.name === "os_project_check" ? await snapshotVerification(options.workspaceRoot, args.cwd) : undefined;
        const synced = await withEditSnapshot(tool.name, args, options.workspaceRoot, unrestricted, async snapshot => {
          const executed = await dispatchOsTool(tool.name, args, { ...options, signal: extra.signal, unrestricted });
          return syncCodeGraphAfterTool(tool.name, args, executed, unrestricted, options.workspaceRoot, snapshot);
        });
        const tracked = verification === undefined ? sharedDirtyTracker.syncToolResult(tool.name, args, synced, options.workspaceRoot) : await finishVerification(synced, verification);
        const withClaim = await withClaims(tool.name, tracked, options.claims);
        const enriched = await withPublishedScreenshot(tool.name, withClaim, publish, options.workspaceRoot);
        const result = await formatted(tool.name, compactShellEnvelope(tool.name, args, enriched), options.workspaceRoot, args);
        return withImage(result, await screenshotImage(tool.name, enriched, options.workspaceRoot));
      }
      catch (error) { return toolFailure(error, options.workspaceRoot); }
      finally { stopHeartbeat?.(); }
    });
  }
  registerExtensions(server, options);
  return server;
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
  if (workspace?.operator === true) registerSelfRestartTool(server, { followups: options.followups, scope: workspace.scope });
}
function registerCoreExtensions(server: McpServer, options: OsSuiteOptions, publish: ArtifactPublisher | undefined) {
  if (publish) registerArtifactTools(server, publish);
  if (options.skills) registerSkillTools(server, options.skills, options.requireDocker, publish, options.onReloadMcp,
    options.workspaceContext?.operator !== false && options.workspaceContext?.workspace.kind !== "shared");
  if (options.python?.runtime.config.enabled) registerPythonTools(server, options.python);
  if (options.jobs) registerJobTools(server, options.jobs);
}
function registerWorkspaceScopedTools(server: McpServer, options: OsSuiteOptions, scope: OsSuiteOptions["scope"]) {
  if (options.procedures) registerProcedureTools(server, options.procedures, options.scope);
  if (options.workspaces && options.workspaceContext) registerWorkspaceTools(server, options.workspaces, options.workspaceContext.scope,
    options.workspaceContext.workspace.id, options.workspaceContext.workspaceRoot, options);
  if (options.workspaceContext?.operator !== false) {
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
  if (options.followups) registerFollowupTools(server, options.followups, scope);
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
  if (options.history) registerConversationTools(server, options.history, options.workspaceContext?.scope ?? options.scope);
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
export interface OsMcpHttpServer { readonly url: string; readonly accessToken: string; credentialForScope(scope: TrustedScope): string; close(): Promise<void> }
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
    const mcp = createOsMcpServerInstance(routed.options); active.add(mcp);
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
  return { url: `http://${host}:${address.port}/mcp`, accessToken: access.token, credentialForScope: access.issue, close: () => closing ??= (async () => {
    await Promise.allSettled([...active].map(mcp => mcp.close()));
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  })() };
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
