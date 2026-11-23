import { toolKind } from "./tool-views";
import type { ToolActivity } from "./types";
import { formatDuration } from "./timeline";

export interface ProgressState {
  readonly percentage: number;
  readonly label?: string;
  readonly current?: number;
  readonly total?: number;
}

export interface TerminalData {
  readonly command: string;
  readonly cwd?: string;
  readonly stdout?: string;
  readonly stderr?: string;
  readonly exitCode?: number;
  readonly durationText?: string;
  readonly timedOut?: boolean;
  readonly cancelled?: boolean;
  readonly truncated?: boolean;
  readonly rawOutput: string;
  readonly progress?: ProgressState | null;
}

/** Parses progress indications from a string: e.g. "40%", "120/600", "PROGRESS 3/10". */
export function parseProgress(text: string): ProgressState | null {
  if (!text || typeof text !== "string") return null;

  const ratioMatch = text.match(/(?:progress\s*)?(\d+)\s*\/\s*(\d+)/i);
  if (ratioMatch) {
    const current = parseInt(ratioMatch[1], 10);
    const total = parseInt(ratioMatch[2], 10);
    if (total > 0 && current >= 0) {
      const percentage = Math.min(100, Math.max(0, Math.round((current / total) * 100)));
      return { percentage, current, total, label: `${current}/${total}` };
    }
  }

  const percentMatch = text.match(/(\d+(?:\.\d+)?)\s*%/);
  if (percentMatch) {
    const val = parseFloat(percentMatch[1]);
    if (!Number.isNaN(val)) {
      const percentage = Math.min(100, Math.max(0, Math.round(val)));
      return { percentage, label: `${percentage}%` };
    }
  }

  return null;
}

function findLatestProgress(output: string): ProgressState | null {
  if (!output) return null;
  const lines = output.split(/\r?\n/).filter((l) => l.trim().length > 0);
  for (let i = lines.length - 1; i >= 0; i--) {
    const parsed = parseProgress(lines[i]);
    if (parsed) return parsed;
  }
  return null;
}

function extractCommand(tool: ToolActivity): string {
  const args = tool.arguments;
  if (args) {
    if (typeof args.command === "string" && args.command.trim()) return args.command.trim();
    if (typeof args.cmd === "string" && args.cmd.trim()) return args.cmd.trim();
    if (typeof args.script === "string" && args.script.trim()) return args.script.trim();
  }
  return tool.name;
}

interface RawExecData {
  readonly stdout?: unknown;
  readonly stderr?: unknown;
  readonly exitCode?: unknown;
  readonly durationMs?: unknown;
  readonly timedOut?: unknown;
  readonly cancelled?: unknown;
  readonly truncated?: unknown;
  readonly progress?: unknown;
}

function parseResultData(data: unknown) {
  if (!data || typeof data !== "object") return {};
  const record = data as RawExecData;
  return {
    stdout: typeof record.stdout === "string" ? record.stdout : undefined,
    stderr: typeof record.stderr === "string" ? record.stderr : undefined,
    exitCode: typeof record.exitCode === "number" ? record.exitCode : undefined,
    durationMs: typeof record.durationMs === "number" ? record.durationMs : undefined,
    timedOut: Boolean(record.timedOut),
    cancelled: Boolean(record.cancelled),
    truncated: Boolean(record.truncated),
    progress: typeof record.progress === "string" ? parseProgress(record.progress) : null,
  };
}

/** Resolves execution duration string from result data or tool timestamps. */
function resolveDuration(tool: ToolActivity, durationMs?: number): string | undefined {
  if (typeof durationMs === "number" && durationMs >= 0) {
    return formatDuration(durationMs);
  }
  if (tool.startedAt !== undefined && tool.endedAt !== undefined && tool.endedAt >= tool.startedAt) {
    return formatDuration(tool.endedAt - tool.startedAt);
  }
  return undefined;
}

/** Resolves exit code taking into account explicit data or tool status. */
function resolveExitCode(tool: ToolActivity, dataExitCode?: number, cancelled?: boolean): number | undefined {
  if (dataExitCode !== undefined) return dataExitCode;
  if (cancelled) return 130;
  if (tool.status === "succeeded") return 0;
  if (tool.status === "failed") return 1;
  return undefined;
}

/** Extracts structured terminal and progress information from a tool activity. */
export function extractTerminalData(tool: ToolActivity): TerminalData | null {
  const kind = toolKind(tool.name);
  if (kind !== "shell" && kind !== "job") return null;

  const command = extractCommand(tool);
  const cwd = typeof tool.arguments?.cwd === "string" ? tool.arguments.cwd : undefined;
  const rawOutput = tool.result ?? "";
  const parsed = parseResultData(tool.resultData);

  const durationText = resolveDuration(tool, parsed.durationMs);
  const exitCode = resolveExitCode(tool, parsed.exitCode, parsed.cancelled);
  const progress = parsed.progress ?? findLatestProgress(parsed.stdout ?? rawOutput);

  return {
    command,
    cwd,
    stdout: parsed.stdout,
    stderr: parsed.stderr,
    exitCode,
    durationText,
    timedOut: parsed.timedOut,
    cancelled: parsed.cancelled,
    truncated: parsed.truncated,
    rawOutput,
    progress,
  };
}
