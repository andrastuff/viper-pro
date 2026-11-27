import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import { MAX_PROMPT_CHARS, type FollowupStore } from "../followups/store.js";

const execFileAsync = promisify(execFile);
const installationRoot = fileURLToPath(new URL("../../../../", import.meta.url));

export const SELF_RESTART_TOOL_NAME = "self_restart";
export const DEFAULT_SELF_RESTART_PROMPT =
  "Laporkan status layanan setelah restart (node scripts/service.mjs status) dan lanjutkan tugas sebelumnya.";

export interface ServiceCommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export type ServiceRunner = (workspaceRoot: string, args: readonly string[]) => Promise<ServiceCommandResult>;

export interface SelfRestartOptions {
  readonly followups?: FollowupStore | undefined;
  readonly scope?: TrustedScope | undefined;
  readonly runService?: ServiceRunner | undefined;
}

async function defaultServiceRunner(workspaceRoot: string, args: readonly string[]): Promise<ServiceCommandResult> {
  const scriptPath = path.join(workspaceRoot, "scripts", "service.mjs");
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [scriptPath, ...args], {
      cwd: workspaceRoot,
      timeout: 20_000,
      windowsHide: true,
    });
    return { exitCode: 0, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (error) {
    const err = error as { code?: number | string; stdout?: string; stderr?: string; message?: string };
    return {
      exitCode: typeof err.code === "number" ? err.code : 1,
      stdout: (err.stdout ?? "").trim(),
      stderr: (err.stderr ?? err.message ?? "service.mjs failed").trim(),
    };
  }
}

function fail(code: string, message: string, extra?: Record<string, unknown>) {
  return {
    isError: true,
    structuredContent: { ok: false, error: { code, message }, ...extra },
    content: [{ type: "text" as const, text: `self_restart failed (${code}): ${message}` }],
  };
}

async function queueFollowup(options: SelfRestartOptions, prompt: string, at: string) {
  if (!options.followups || !options.scope) return { scheduled: false, warning: "Follow-up is unavailable for this session." } as const;
  try {
    const { id } = await options.followups.create(options.scope, { prompt, at });
    return { scheduled: true, id, prompt } as const;
  } catch (error) {
    const warning = error instanceof Error ? error.message : "Follow-up could not be scheduled.";
    return { scheduled: false, warning } as const;
  }
}

const restartInput = z.object({
  target: z.enum(["all", "core", "ui"]).default("all").describe("Service target: all (default), core, or ui."),
  autoFollowup: z.boolean().default(false).describe("Schedule a follow-up after the restart request is accepted."),
  followupPrompt: z.string().min(1).max(MAX_PROMPT_CHARS).optional().describe("Override the default status-check prompt for the follow-up."),
  delaySeconds: z.number().int().min(5).max(60).default(10).describe("Seconds before restarting (5..60, default 10)."),
  dryRun: z.boolean().default(false).describe("Only run pre-flight checks without scheduling a follow-up or restart."),
}).strict();

type RestartInput = z.output<typeof restartInput>;

function dryRunResult(args: RestartInput, options: SelfRestartOptions, prompt: string, serviceOutput: string) {
  return {
    structuredContent: {
      ok: true, dryRun: true, target: args.target, delaySeconds: args.delaySeconds, serviceOutput,
      followup: {
        wouldSchedule: args.autoFollowup && Boolean(options.followups && options.scope),
        ...(args.autoFollowup ? { prompt } : {}),
      },
    },
    content: [{ type: "text" as const, text: "self_restart dry-run succeeded." }],
  };
}

async function restartResult(args: RestartInput, options: SelfRestartOptions, prompt: string, serviceOutput: string) {
  const followupAt = new Date(Date.now() + (args.delaySeconds + 5) * 1000).toISOString();
  const followup = args.autoFollowup ? await queueFollowup(options, prompt, followupAt) : { scheduled: false } as const;
  const note = followup.scheduled ? ` Follow-up scheduled (${followup.id}).`
    : "warning" in followup ? ` Follow-up unavailable: ${followup.warning}` : "";
  return {
    structuredContent: { ok: true, dryRun: false, target: args.target, delaySeconds: args.delaySeconds, followup, serviceOutput },
    content: [{ type: "text" as const, text: `Restart (${args.target}) scheduled in ${args.delaySeconds}s.${note} Send your final reply now.` }],
  };
}

function serviceFailure(code: string, result: ServiceCommandResult, target: RestartInput["target"]) {
  return fail(code, result.stderr || result.stdout || "Viper service command failed.", { target, serviceOutput: result.stdout });
}

async function restart(args: RestartInput, options: SelfRestartOptions) {
  if (!fs.existsSync(path.join(installationRoot, "scripts", "service.mjs"))) {
    return fail("UNAVAILABLE", "scripts/service.mjs was not found in the Viper installation.");
  }

  const runService = options.runService ?? defaultServiceRunner;
  const dry = await runService(installationRoot, ["restart", args.target, "--dry-run"]);
  if (dry.exitCode !== 0) return serviceFailure("DRY_RUN_FAILED", dry, args.target);
  const prompt = args.followupPrompt ?? DEFAULT_SELF_RESTART_PROMPT;
  if (args.dryRun) return dryRunResult(args, options, prompt, dry.stdout);

  const result = await runService(installationRoot, ["restart", args.target, "--delay", String(args.delaySeconds)]);
  if (result.exitCode !== 0) return serviceFailure("RESTART_FAILED", result, args.target);
  return restartResult(args, options, prompt, result.stdout);
}

export function registerSelfRestartTool(server: McpServer, options: SelfRestartOptions) {
  server.registerTool(SELF_RESTART_TOOL_NAME, {
    description: "Restart Viper Pro services after a pre-flight check. Call only at the user's request and as the last tool in the turn. "
      + "Set autoFollowup only if the user asks to resume the conversation. Report that restart was scheduled before the delay elapses.",
    inputSchema: restartInput,
  }, args => restart(args, options));
}
