import { z } from "zod";
import { fileTools } from "./files.js";
import { systemTools } from "./system.js";
import { dockerTools } from "./docker.js";
import { sandboxTools } from "./sandbox.js";
import { devTools } from "./dev.js";
import { worktreeTools } from "./worktrees.js";
import { browserTools } from "./browser.js";
import { browserSessionTools } from "./browser-session.js";
import { computerUseTools } from "./computer-use.js";
import { workspacePath } from "../workspace.js";
import { normalizeOsPath } from "../paths.js";
import { assertGitWorkspace } from "../git.js";
import { getAdaptiveSandbox } from "../../../sandbox/index.js";
import { assertExecutionPolicy } from "../../../sandbox/policy.js";
import type { WorkspaceIsolation } from "../../../sandbox/isolation.js";
import { takeScreenshot } from "../../../browser/screenshot.js";
import type { ScreenshotOptions } from "../../../browser/screenshot.js";
import { readImage, type ImageReadOptions } from "../../../browser/image-view.js";
import { recordPage, type RecordOptions } from "../../../browser/record.js";
import { navigateCode } from "../code/language-service.js";
import { buildRepoMap } from "../code/repo-graph.js";
import { checkToolLoop, loopScope } from "./loop-guard.js";
import { targetedProjectCheck } from "../targeted-check.js";
import { sharedDirtyTracker } from "../dirty-files.js";
import type { ProjectCheckOptions } from "../project-check.js";
/** `unrestricted`: the owner (super user) may use any host path; relative paths still start at the workspace root. */
interface DispatchOptions { workspaceRoot?: string; signal?: AbortSignal; requireDocker?: boolean; isolation?: WorkspaceIsolation; unrestricted?: boolean; runId?: string | undefined }
export const OS_REGISTRY = [
  ...systemTools, ...fileTools, ...dockerTools, ...sandboxTools,
  ...devTools, ...worktreeTools, ...browserTools, ...browserSessionTools,
  ...computerUseTools,
];
/** Tools whose cwd must be confined to the workspace (defaults to the workspace root). */
const CWD_TOOLS = new Set(["os_shell_exec", "os_docker_compose", "os_project_check", "os_git_status", "os_git_verify_revision", "os_git_diff", "os_git_checkpoint", "os_git_rollback"]);
export const OS_TOOLS_DEFINITIONS = OS_REGISTRY.map(tool => ({ name: tool.name, description: tool.description,
  inputSchema: z.toJSONSchema(tool.schema), annotations: { readOnlyHint: tool.readOnly } }));

const BOUNDARY_HANDLERS = {
  os_code_navigate: navigateCode,
  os_repo_map: buildRepoMap,
} as const;

function invokeScopedTool(
  tool: (typeof OS_REGISTRY)[number],
  name: string,
  input: Record<string, unknown>,
  options: DispatchOptions,
) {
  if (name === "browser_screenshot") {
    return takeScreenshot({
      ...(tool.schema.parse(input) as unknown as ScreenshotOptions),
      workspaceRoot: options.workspaceRoot ?? process.cwd(),
      signal: options.signal,
    });
  }
  if (name === "browser_record") {
    return recordPage({ ...(tool.schema.parse(input) as unknown as RecordOptions), workspaceRoot: options.workspaceRoot ?? process.cwd(), signal: options.signal });
  }
  if (name === "os_image_read") {
    return readImage({
      ...(tool.schema.parse(input) as unknown as ImageReadOptions),
      workspaceRoot: options.workspaceRoot ?? process.cwd(),
      signal: options.signal,
    });
  }
  if (name === "os_project_check") {
    const parsed = tool.schema.parse(input) as Omit<ProjectCheckOptions, "cwd"> & { cwd?: string };
    const cwd = parsed.cwd ?? ".";
    return targetedProjectCheck({ ...parsed, cwd, workspaceRoot: options.workspaceRoot, signal: options.signal }, sharedDirtyTracker.listDirty(cwd));
  }
  if (name in BOUNDARY_HANDLERS) {
    return dispatchBounded(name as keyof typeof BOUNDARY_HANDLERS, tool.schema.parse(input), options);
  }
  return tool.invoke(input, options.signal);
}

export async function dispatchOsTool(name: string, args: Record<string, unknown>, options: DispatchOptions = {}) {
  const tool = OS_REGISTRY.find(candidate => candidate.name === name);
  if (!tool) throw new Error("Unknown OS tool");
  assertExecutionPolicy(name, options.requireDocker);
  if (options.requireDocker && args.renderJs === true) throw new Error("Docker sandbox requested: native browser rendering is disabled");
  if (name.startsWith("sandbox_")) return dispatchSandbox(name, tool.schema.parse(args), options);
  const input: Record<string, unknown> = { ...args };
  if (options.workspaceRoot) await scopePaths(name, input, options.workspaceRoot, options.unrestricted === true);
  checkToolLoop(loopScope(options.workspaceRoot, options.runId), name, input);
  return invokeScopedTool(tool, name, input, options);
}
function dispatchBounded(name: keyof typeof BOUNDARY_HANDLERS, parsed: Record<string, unknown>, options: DispatchOptions) {
  const boundaryRoot = options.unrestricted ? undefined : options.workspaceRoot;
  return BOUNDARY_HANDLERS[name]({ ...parsed, boundaryRoot } as never);
}
async function scopeCwd(name: string, input: Record<string, unknown>, root: string, unrestricted: boolean,
  resolve: (base: string, value: string) => Promise<string>) {
  if (!CWD_TOOLS.has(name) && !name.startsWith("os_git_worktree_")) return;
  input.cwd = await resolve(root, typeof input.cwd === "string" ? input.cwd : ".");
  if (name.startsWith("os_git_") && !unrestricted) await assertGitWorkspace(String(input.cwd), root);
}

async function scopePaths(name: string, input: Record<string, unknown>, root: string, unrestricted: boolean) {
    const resolve = unrestricted ? async (base: string, value: string) => normalizeOsPath(value, base) : workspacePath;
    if (name === "os_repo_map" || typeof input.path === "string") {
      input.path = await resolve(root, typeof input.path === "string" ? input.path : ".");
    }
    if (name === "os_image_read" && Array.isArray(input.paths)) {
      input.paths = await Promise.all(input.paths.map(item => {
        if (typeof item !== "string") throw new Error("Image path must be a string");
        return resolve(root, item);
      }));
    }
    await scopeCwd(name, input, root, unrestricted, resolve);
    if (name === "os_docker_compose" && typeof input.composeFile === "string") {
      input.composeFile = await resolve(root, input.composeFile);
    }
}
async function dispatchSandbox(name: string, input: Record<string, unknown>, options: DispatchOptions) {
  const runner = getAdaptiveSandbox(options.workspaceRoot);
  if (name === "sandbox_info") return sandboxInfo(await runner.getStatus(), options);
  assertIsolationPolicy(options);
  if (options.requireDocker && input.preferEngine === "native") throw new Error("Docker sandbox requested: native execution disabled by operator policy");
  return runner.execute({ command: String(input.command),
    ...(typeof input.cwd === "string" ? { cwd: input.cwd } : {}),
    ...(typeof input.timeoutMs === "number" ? { timeoutMs: input.timeoutMs } : {}),
    ...preference(input.preferEngine, options.requireDocker, options.isolation !== undefined && options.isolation.engine !== "docker"),
    ...(options.unrestricted ? { unrestricted: true } : {}),
    signal: options.signal });
}
/** The resolved isolation policy is authoritative: refuse before touching the host when it says no execution, and
 *  never fall back to native host execution for a policy that requires containers (the runner itself only sees the
 *  host's Docker state, so without this a refused policy could still run natively). */
function assertIsolationPolicy(options: DispatchOptions) {
  const isolation = options.isolation;
  if (!isolation) return;
  if (isolation.engine === "viper-container") return;
  if (isolation.engine === "unavailable") throw new Error("Docker sandbox requested: execution is refused by policy");
  if (isolation.requireDocker && isolation.engine !== "docker") throw new Error("Docker sandbox requested: policy requires containers");
}
/** The effective policy, not just what the host could do: never "native" when native execution is refused. */
function sandboxInfo(status: Awaited<ReturnType<ReturnType<typeof getAdaptiveSandbox>["getStatus"]>>, options: DispatchOptions) {
  const isolation = options.isolation;
  if (!isolation) return { ...status, nativeExecutionAllowed: !options.requireDocker };
  const activeEngine = isolation.engine === "docker" ? "docker" : isolation.engine === "unavailable" ? "none" : isolation.engine === "viper-container" ? "viper-container" : "native";
  return { ...status, activeEngine, nativeExecutionAllowed: !isolation.requireDocker, mode: isolation.mode, role: isolation.role === "operator" ? "owner" : "user",
    reason: isolation.reason, ...(isolation.fix ? { fix: isolation.fix } : {}) };
}
function preference(value: unknown, requireDocker = false, policyNative = false): { preferEngine?: "auto" | "docker" | "native" } {
  if (requireDocker) return { preferEngine: "docker" as const };
  if (policyNative) return { preferEngine: "native" as const };
  if (value === "auto" || value === "docker" || value === "native") return { preferEngine: value };
  return {};
}
