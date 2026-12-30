import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { toolFailure } from "../server/tool-errors.js";
import { hostError } from "../server/error-taxonomy.js";
import { startToolHeartbeat } from "../server/tool-heartbeat.js";
import { PythonWorkspace } from "./workspace.js";
import { PythonOperationError } from "./errors.js";
import { utf8Prefix } from "../tools/os/files/read.js";
import { ScriptChangedError, ScriptNotFoundError } from "../tools/os/tool-error.js";
import { pythonScriptEvidence, withRecoveryEvidence } from "../tools/os/recovery-evidence.js";
import { TOOL_TIMEOUT_MAX_MS } from "../config/limits.js";
const project = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/);
const revision = z.string().regex(/^[a-f0-9]{64}$/);
function result(value: unknown) {
  const data = bounded(parsed(value as Record<string, unknown>));
  return { isError: data.ok === false, structuredContent: { kind: "viper_python_result_v1", ...data, ...(data.ok === false ? { error: hostError("PYTHON_ERROR") } : {}) },
    content: [{ type: "text" as const, text: data.ok === false ? "Python execution failed; inspect diagnostics and correct the code." : "Managed Python result attached." }] };
}
function parsed(data: Record<string, unknown>) {
  if (data.ok !== true || data.truncated || typeof data.stdout !== "string") return data;
  try {
    const output: unknown = JSON.parse(data.stdout);
    if (!output || typeof output !== "object" || Array.isArray(output)) return data;
    const { stdout: _stdout, ...rest } = data; return { ...rest, parsedOutput: output };
  } catch { return data; }
}
function bounded(data: Record<string, unknown>) {
  if (Buffer.byteLength(JSON.stringify(data)) <= 49152) return data;
  const { parsedOutput, ...rest } = data;
  return { ...rest, stdout: utf8Prefix(String(data.stdout ?? ""), 8192), stderr: utf8Prefix(String(data.stderr ?? ""), 8192),
    ...(parsedOutput === undefined ? {} : { parsedOutputPreview: utf8Prefix(JSON.stringify(parsedOutput), 8192) }), truncated: true };
}
function failure(error: unknown) {
  if (error instanceof PythonOperationError) return { isError: true, structuredContent: { error: { code: error.code, retryable: false,
    diagnostic: error.diagnostic, fix: "Inspect the bounded installer/runtime diagnostic; correct packages or code, not global pip." } },
    content: [{ type: "text" as const, text: "Managed Python operation failed; inspect the diagnostic." }] };
  return toolFailure(error);
}
/** Refused before it started. A changed script is still wanted, so only that script ending well later clears it, not any success. */
function refusedScript(error: unknown, root: string, args: Parameters<typeof pythonScriptEvidence>[1]) {
  if (error instanceof ScriptChangedError) return pythonScriptEvidence(root, args, false);
  return error instanceof ScriptNotFoundError ? { notExecuted: true } as const : undefined;
}
export function registerPythonTools(server: McpServer, workspace: PythonWorkspace) {
  server.registerTool("python_environment_info", { description: "Discover reusable projects and resume work: omit project to list/search environments AND get recentProgress (latest projects/<id>/PROGRESS.md notes) - call this first when the user says 'lanjut'/'continue' without context. Supply project to inspect packages, revision, live kernels and its full PROGRESS.md. No installation.",
    inputSchema: z.object({ project: project.optional(), query: z.string().max(80).optional() }).strict(), annotations: { readOnlyHint: true } }, async args => {
    try { return result(await workspace.info(args.project, args.query)); } catch (error) { return failure(error); }
  });
  server.registerTool("python_environment_prepare", { description: "Create/reuse a persistent project venv and install missing packages there. Versioned environments protect active kernels; installs never use global pip. Only package names/version constraints and wheels, no URLs/options. Installed packages and scripts persist across questions.",
    inputSchema: z.object({ project, packages: z.array(z.string().min(1).max(160)).max(32).optional() }).strict(),
    annotations: { readOnlyHint: false } }, async (args, extra) => {
    const stopHeartbeat = startToolHeartbeat(extra);
    try { return result(await workspace.prepare(args.project, args.packages, extra.signal)); } catch (error) { return failure(error); }
    finally { stopHeartbeat(); }
  });
  server.registerTool("python_execute", { description: "Explore, simulate or build anything with approved Python code in a managed project environment. No skill required. Provide environment revision plus code OR a .py file and its expectedSha256. Reuse returned kernelId for variables/imports; kernels are temporary, files/environments persist. Inspect errors and improve code before retrying. Native venv is not OS isolation; Docker has no network.",
    inputSchema: z.object({ project, revision, kernelId: z.string().uuid().optional(), code: z.string().min(1).max(8192).optional().describe("Inline code. Relative paths in it resolve from projects/<project>, not the workspace root; use absolute paths for files elsewhere"),
      file: z.string().min(1).max(4096).optional().describe("Script path from the workspace root, e.g. projects/<project>/script.py"), expectedSha256: revision.optional(), params: z.record(z.string(), z.unknown()).optional(),
      keepKernel: z.boolean().optional().describe("Keep the kernel alive after this call. Default: true for code or when kernelId is given; false for a file run without kernelId (one-shot, frees the slot)."),
      timeoutMs: z.number().int().min(1000).max(TOOL_TIMEOUT_MAX_MS).optional().describe("Optional; defaults to and is capped by the configured limit shown in python_environment_info") }).strict(), annotations: { readOnlyHint: false } }, async (args, extra) => {
    const stopHeartbeat = startToolHeartbeat(extra);
    try {
      const executed = await workspace.execute(args, extra.signal);
      return withRecoveryEvidence(result(executed), args.file === undefined ? undefined : pythonScriptEvidence(workspace.runtime.paths.workspace, args, executed.ok));
    }
    catch (error) { return withRecoveryEvidence(failure(error), refusedScript(error, workspace.runtime.paths.workspace, args)); }
    finally { stopHeartbeat(); }
  });
  server.registerTool("python_kernel_close", { description: "Close a temporary Python kernel and release its resources. Variables are lost; project scripts, package locks and venv remain reusable.",
    inputSchema: z.object({ kernelId: z.string().uuid() }).strict(), annotations: { readOnlyHint: false } }, async args => {
    try { return result(await workspace.kernels.close(args.kernelId)); } catch (error) { return failure(error); }
  });
}
