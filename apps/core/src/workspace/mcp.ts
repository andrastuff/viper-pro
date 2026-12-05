import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import type { WorkspaceResourcesPool } from "./resources.js";
import { progressBody } from "./progress.js";
import { mirrorProgress } from "./progress-view.js";
import { toolFailure } from "../server/tool-errors.js";
import { registerMemoryTools, type AwarenessOptions } from "../memory/mcp.js";
import { registerLearningTools } from "../learning/mcp.js";
import { registerGitHubTools } from "../integrations/github/mcp.js";
import { MEMORY_READ_TOOLS } from "../memory/schema.js";
export const workspaceCall = z.object({
  workspaceId: z.string().uuid().describe("Target shared workspace UUID (from workspace_list)."),
  tool: z.string().min(1).max(100).describe("Tool name to run inside the selected workspace (e.g. 'os_file_read')."),
  input: z.record(z.string(), z.unknown()).describe("Arguments object for the target tool."),
}).strict();
const READ = new Set(["os_file_read", "os_image_read", "os_code_outline", "os_directory_list", "os_grep", "sandbox_info", "python_environment_info", "job_status", "job_list", "skill_list", "skill_read", "progress_read", "progress_list",
  "web_search", "browser_fetch", "browser_extract", "web_read_document", ...MEMORY_READ_TOOLS]);
const WRITE = new Set(["os_file_write", "os_file_edit", "sandbox_exec", "python_environment_prepare", "python_execute", "python_kernel_close", "job_start", "job_cancel", "progress_update",
  "project_memory_save", "project_memory_forget"]);
export function workspaceTarget(name: string) { return READ.has(name) || WRITE.has(name); }
export function workspaceReadOnly(name: string) { return READ.has(name); }
export function registerWorkspaceTools(server: McpServer, pool: WorkspaceResourcesPool, scope: TrustedScope, workspaceId: string, root: string,
  options: AwarenessOptions = {}) {
  const call = workspaceResult;
  server.registerTool("workspace_list", { description: "List only your private and explicitly shared workspaces. Ordinary tools default to your private workspace; use workspace_tool for an explicit shared workspace. No global progress scan.",
    inputSchema: z.object({}).strict(), annotations: { readOnlyHint: true } }, () => call(() => pool.store.list(scope)));
  server.registerTool("workspace_create", { description: "Create a shared workspace owned by you. It remains inaccessible to other users until you explicitly grant membership. Runtime execution is container-only.",
    inputSchema: z.object({ label: z.string().min(1).max(120).describe("Human-readable workspace label (1..120 chars).") }).strict(), annotations: { readOnlyHint: false } }, args => call(() => pool.store.create(scope, args.label)));
  server.registerTool("workspace_member_set", { description: "Owner-only grant/revoke membership in a shared workspace, within the same tenant. Always requires approval. viewer permits reads; editor permits changes subject to approval policy. Never guess another user's identity.",
    inputSchema: z.object({
      workspaceId: z.string().uuid().describe("Target shared workspace UUID."),
      actorId: z.string().min(1).max(256).describe("Target user/actor ID within the same tenant."),
      role: z.enum(["viewer", "editor", "remove"]).describe("Membership role: 'viewer', 'editor', or 'remove'."),
    }).strict(), annotations: { readOnlyHint: false } }, args => call(() => pool.store.member(scope, args.workspaceId, args.actorId, args.role)));
  server.registerTool("workspace_tool", { description: "Run one file/Python/job/progress/sandbox tool in an explicitly selected authorized workspace: {workspaceId,tool,input}. Selection applies only to this call, so concurrent sessions cannot switch each other's workspace. Membership is rechecked on every call; viewers cannot mutate. No credentials/actor/root fields accepted.",
    inputSchema: workspaceCall, annotations: { readOnlyHint: false } }, async () => { throw new Error("Workspace routing is unavailable"); });
  registerProgress(server, pool, scope, workspaceId, root, call);
  registerMemoryTools(server, pool, scope, workspaceId, options);
  registerLearningTools(server, pool.store.pool, scope);
  if (options.github) registerGitHubTools(server, options.github);
}
async function workspaceResult(work: () => Promise<unknown>) {
  try { return { structuredContent: { kind: "viper_workspace_v1", data: await work() }, content: [{ type: "text" as const, text: "Workspace result attached." }] }; }
  catch (error) { return toolFailure(error); }
}
type Call = typeof workspaceResult;
function registerProgress(server: McpServer, pool: WorkspaceResourcesPool, scope: TrustedScope, id: string, root: string, call: Call) {
  const project = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/).describe("Short lowercase project slug matching ^[a-z0-9][a-z0-9_-]{0,47}$ (e.g. 'viper-pro').");
  const task = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/).default("main").describe("Short lowercase task slug matching ^[a-z0-9][a-z0-9_-]{0,47}$ (default: 'main'). Pick a distinct suffix for new work (avoid reusing generic slugs like 'main'); call progress_read first before reusing an existing project/task.");
  server.registerTool("progress_read", { description: "Read authoritative database progress/revision for this workspace project/task. PROGRESS.md is only a generated view. Do not assume yesterday's validation is still current.",
    inputSchema: z.object({ project, task }).strict(), annotations: { readOnlyHint: true } }, args => call(async () => (await pool.resolve(scope, id)).progress.read(args.project, args.task)));
  server.registerTool("progress_list", { description: "List recent task progress in the selected authorized workspace; no other user's or system evolution notes are included.",
    inputSchema: z.object({}).strict(), annotations: { readOnlyHint: true } }, () => call(async () => {
      const rows = await (await pool.resolve(scope, id)).progress.recent(20);
      return rows.map(row => ({ project: row.project_id, task: row.task_id, revision: row.revision, updatedAt: row.updated_at,
        goal: row.body.goal, status: row.body.status }));
    }));
  server.registerTool("progress_update", { description: "The visible plan: call before the first step of multi-step work (goal, status working, next[] = planned steps), after each major step (move items to completed[], add evidence[]) and at the end (status done/blocked). The UI renders it as the user's checklist. Save structured project/task progress with expectedRevision (0 ONLY when this project+task pair is brand new; otherwise call progress_read first or choose a distinct task slug). Conflicts require reading current state; never overwrite blindly. Writes an audit revision and a generated markdown view. Database remains authoritative if the view cannot be written.",
    inputSchema: z.object({
      project,
      task,
      expectedRevision: z.number().int().min(0).describe("Expected revision integer >= 0 (use 0 for a new task, or the current revision from progress_read)."),
      progress: progressBody.describe("Structured progress payload (goal, status, completed, next, blockers, evidence)."),
    }).strict(), annotations: { readOnlyHint: false } }, args => call(async () => {
      const r = await pool.resolve(scope, id, true), saved = await r.progress.save(scope, args.project, args.task, args.expectedRevision, args.progress);
      const ack = { ok: true, project: saved.project_id, task: saved.task_id, revision: saved.revision, status: saved.body.status };
      try { return { ...ack, mirror: await mirrorProgress(root, saved), mirrorSynced: true }; }
      catch { return { ...ack, mirrorSynced: false, warning: "Progress saved in database; markdown view was not synchronized." }; }
    }));
}
