import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { toolFailure } from "../server/tool-errors.js";
import { DetailedToolError } from "../tools/os/tool-error.js";
import { callingRun } from "../server/calling-run.js";
import type { JobManager } from "./manager.js";
import { MAX_CONTINUE_CHARS, settleContinuation, startWithContinuation, type ContinuationContext } from "./continuation.js";
import { JOB_TIMEOUT_MAX_MS, JOB_WAIT_MAX_MS } from "../config/limits.js";

const jobId = z.string().regex(/^[0-9]{8}-[0-9]{6}-[a-f0-9]{6}$/);
function result(value: unknown) {
  return { structuredContent: value as Record<string, unknown>, content: [{ type: "text" as const, text: "Job result attached." }] };
}
export function registerJobTools(server: McpServer, jobs: JobManager, continuation?: ContinuationContext) {
  server.registerTool("job_start", { description: "Start long-running work in the background (renders, builds, long tests, training) instead of splitting it to fit one tool call. kind=python runs a workspace .py file in a managed project environment (project, revision, file, expectedSha256, optional args); kind=shell runs a native shell command. Returns jobId immediately. Print lines like 'PROGRESS 40%' or '120/600' so job_status can report progress. For work longer than about 2 minutes, set continueWith (a note to yourself: what to check and report): the conversation continues by itself when the job ends, so end the run instead of waiting.",
    inputSchema: z.object({ kind: z.enum(["python", "shell"]), label: z.string().max(80).optional(), command: z.string().min(1).max(8192).optional(),
      project: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/).optional(), revision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      file: z.string().min(1).max(4096).optional(), expectedSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      args: z.array(z.string().max(512)).max(32).optional(), cwd: z.string().min(1).max(4096).optional(),
      timeoutMs: z.number().int().min(1000).max(JOB_TIMEOUT_MAX_MS).optional(), continueWith: z.string().trim().min(1).max(MAX_CONTINUE_CHARS).optional() }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true } }, async ({ continueWith, ...args }, extra) => {
    try {
      if (continueWith === undefined) return result(await jobs.start(args));
      if (!continuation) throw new DetailedToolError("Continuation unavailable", "continueWith needs scheduled follow-ups; start the job without it and use job_status.");
      return result(await startWithContinuation(jobs, continuation, args, continueWith, callingRun(extra._meta)));
    } catch (error) { return toolFailure(error); }
  });
  server.registerTool("job_status", { description: `Status of a background job with log tails and detected progress. waitMs (max ${JOB_WAIT_MAX_MS}) blocks until the job finishes or the wait elapses; prefer one long wait over frequent polling.`,
    inputSchema: z.object({ jobId, waitMs: z.number().int().min(0).max(JOB_WAIT_MAX_MS).optional(), tailBytes: z.number().int().min(256).max(16384).optional() }).strict(),
    annotations: { readOnlyHint: true } }, async (args, extra) => {
    try {
      const status = await jobs.status(args.jobId, { ...args, signal: extra.signal });
      return result({ ...status, ...await settleContinuation(continuation, status.followupId, status.state) });
    } catch (error) { return toolFailure(error); }
  });
  server.registerTool("job_cancel", { description: "Stop a running background job and its whole process tree (and container, for Docker Python).",
    inputSchema: z.object({ jobId }).strict(), annotations: { readOnlyHint: false, destructiveHint: true } }, async args => {
    try {
      const cancelled = await jobs.cancel(args.jobId);
      const { followupId } = await jobs.status(args.jobId);
      return result({ ...cancelled, ...await settleContinuation(continuation, followupId, cancelled.state) });
    } catch (error) { return toolFailure(error); }
  });
  server.registerTool("job_list", { description: "List recent background jobs (running and finished) with state and exit code.",
    inputSchema: z.object({ limit: z.number().int().min(1).max(100).optional() }).strict(), annotations: { readOnlyHint: true } }, async args => {
    try { return result(await jobs.list(args.limit)); } catch (error) { return toolFailure(error); }
  });
}
