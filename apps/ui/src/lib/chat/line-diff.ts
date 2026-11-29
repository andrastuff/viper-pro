import { toolKind } from "./tool-views";
import type { ToolActivity } from "./types";

export const MAX_DIFF_LINES = 400;

export interface DiffLine {
  readonly type: "add" | "delete" | "context";
  readonly content: string;
  readonly oldLineNumber?: number;
  readonly newLineNumber?: number;
}

export interface DiffHunk {
  readonly header?: string;
  readonly lines: readonly DiffLine[];
  readonly additions: number;
  readonly deletions: number;
  readonly isTooLarge?: boolean;
}

export interface FileDiffData {
  readonly path: string;
  readonly mode: "create" | "overwrite" | "edit";
  readonly label: string;
  readonly hunks: readonly DiffHunk[];
  readonly totalAdditions: number;
  readonly totalDeletions: number;
  readonly isTooLarge?: boolean;
}

/** Splits text into lines, handling both CRLF and LF and stripping a single trailing newline. */
export function splitLines(text: string): string[] {
  if (!text) return [];
  const normalized = text.endsWith("\r\n") ? text.slice(0, -2) : text.endsWith("\n") ? text.slice(0, -1) : text;
  return normalized.split(/\r?\n/);
}

function buildLcsTable(a: readonly string[], b: readonly string[]): number[][] {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }
  return dp;
}

function backtrackLcs(
  a: readonly string[],
  b: readonly string[],
  dp: readonly (readonly number[])[],
  startOld: number,
  startNew: number,
): DiffLine[] {
  let i = a.length;
  let j = b.length;
  const reversed: DiffLine[] = [];
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1]) {
      reversed.push({ type: "context", content: a[i - 1] });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      reversed.push({ type: "add", content: b[j - 1] });
      j--;
    } else {
      reversed.push({ type: "delete", content: a[i - 1] });
      i--;
    }
  }
  const result = reversed.reverse();
  return assignLineNumbers(result, startOld, startNew);
}

function assignLineNumbers(lines: DiffLine[], startOld: number, startNew: number): DiffLine[] {
  let oldNum = startOld;
  let newNum = startNew;
  return lines.map((line) => {
    if (line.type === "context") {
      return { ...line, oldLineNumber: oldNum++, newLineNumber: newNum++ };
    }
    if (line.type === "delete") {
      return { ...line, oldLineNumber: oldNum++ };
    }
    return { ...line, newLineNumber: newNum++ };
  });
}

/** Line-level LCS diff of two line arrays, numbered from the given starts. Callers must bound the sizes (MAX_DIFF_LINES). */
export function diffLineArrays(a: readonly string[], b: readonly string[], startOld = 1, startNew = 1): DiffLine[] {
  return backtrackLcs(a, b, buildLcsTable(a, b), startOld, startNew);
}

/** Computes a unified diff hunk between oldText and newText using LCS. */
export function diffText(oldText: string, newText: string, header?: string, startOld = 1, startNew = 1): DiffHunk {
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  if (oldLines.length > MAX_DIFF_LINES || newLines.length > MAX_DIFF_LINES) {
    return { header, lines: [], additions: newLines.length, deletions: oldLines.length, isTooLarge: true };
  }
  const dp = buildLcsTable(oldLines, newLines);
  const lines = backtrackLcs(oldLines, newLines, dp, startOld, startNew);
  const additions = lines.filter((l) => l.type === "add").length;
  const deletions = lines.filter((l) => l.type === "delete").length;
  return { header, lines, additions, deletions };
}

function extractPath(args: Record<string, unknown>): string {
  if (typeof args.path === "string" && args.path.trim()) return args.path.trim();
  if (typeof args.file === "string" && args.file.trim()) return args.file.trim();
  if (typeof args.filePath === "string" && args.filePath.trim()) return args.filePath.trim();
  return "file";
}

function buildWriteDiff(path: string, args: Record<string, unknown>): FileDiffData {
  const content = typeof args.content === "string" ? args.content : typeof args.text === "string" ? args.text : "";
  const overwrite = Boolean(args.overwrite);
  const lines = splitLines(content);
  const mode = overwrite ? "overwrite" : "create";
  const label = overwrite ? "ditulis ulang" : "file baru";
  if (lines.length > MAX_DIFF_LINES) {
    return { path, mode, label, hunks: [], totalAdditions: lines.length, totalDeletions: 0, isTooLarge: true };
  }
  const diffLines: DiffLine[] = lines.map((line, idx) => ({ type: "add", content: line, newLineNumber: idx + 1 }));
  const hunk: DiffHunk = { lines: diffLines, additions: lines.length, deletions: 0 };
  return { path, mode, label, hunks: [hunk], totalAdditions: lines.length, totalDeletions: 0 };
}

interface RawEditItem {
  readonly target?: unknown;
  readonly replacement?: unknown;
}

function buildEditsModeHunks(rawEdits: readonly unknown[]): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  for (let i = 0; i < rawEdits.length; i++) {
    const item = rawEdits[i] as RawEditItem | null;
    const target = typeof item?.target === "string" ? item.target : "";
    const replacement = typeof item?.replacement === "string" ? item.replacement : "";
    const header = `edit ${i + 1} dari ${rawEdits.length}`;
    hunks.push(diffText(target, replacement, header));
  }
  return hunks;
}

function formatRangeLabel(startLine: number, endLine: number): string {
  if (endLine < startLine) return `baris ${startLine} disisipkan`;
  if (startLine === endLine) return `baris ${startLine} diganti`;
  return `baris ${startLine}-${endLine} diganti`;
}

function buildRangeDiff(path: string, args: Record<string, unknown>, startLine: number): FileDiffData {
  const endLine = typeof args.endLine === "number" ? args.endLine : startLine;
  const replacement = typeof args.replacement === "string" ? args.replacement : "";
  const label = formatRangeLabel(startLine, endLine);
  if (typeof args.target === "string") {
    const hunk = diffText(args.target, replacement, label, startLine, startLine);
    return {
      path, mode: "edit", label, hunks: [hunk], totalAdditions: hunk.additions, totalDeletions: hunk.deletions, isTooLarge: hunk.isTooLarge,
    };
  }
  const newLines = splitLines(replacement);
  const deletions = Math.max(0, endLine - startLine + 1);
  if (newLines.length > MAX_DIFF_LINES) {
    return { path, mode: "edit", label, hunks: [], totalAdditions: newLines.length, totalDeletions: deletions, isTooLarge: true };
  }
  const diffLines: DiffLine[] = newLines.map((content, idx) => ({ type: "add", content, newLineNumber: startLine + idx }));
  const hunk: DiffHunk = { header: label, lines: diffLines, additions: newLines.length, deletions };
  return { path, mode: "edit", label, hunks: [hunk], totalAdditions: newLines.length, totalDeletions: deletions };
}

function buildTargetModeHunk(args: Record<string, unknown>): DiffHunk {
  const target = typeof args.target === "string" ? args.target : "";
  const replacement = typeof args.replacement === "string" ? args.replacement : "";
  return diffText(target, replacement);
}

function buildEditDiff(path: string, args: Record<string, unknown>): FileDiffData {
  if (Array.isArray(args.edits) && args.edits.length > 0) {
    const hunks = buildEditsModeHunks(args.edits);
    const totalAdditions = hunks.reduce((sum, h) => sum + h.additions, 0);
    const totalDeletions = hunks.reduce((sum, h) => sum + h.deletions, 0);
    const isTooLarge = hunks.some((h) => h.isTooLarge);
    return { path, mode: "edit", label: `${args.edits.length} perubahan`, hunks, totalAdditions, totalDeletions, isTooLarge };
  }
  if (typeof args.startLine === "number") {
    return buildRangeDiff(path, args, args.startLine);
  }
  const hunk = buildTargetModeHunk(args);
  return {
    path, mode: "edit", label: "edit baris", hunks: [hunk], totalAdditions: hunk.additions, totalDeletions: hunk.deletions, isTooLarge: hunk.isTooLarge,
  };
}

/** Extracts structured diff data from tool call arguments for file-write and file-edit tools. */
export function extractFileDiff(toolName: string, args: Record<string, unknown> | undefined): FileDiffData | null {
  if (!args || typeof args !== "object") return null;
  const kind = toolKind(toolName);
  if (kind !== "file-write" && kind !== "file-edit") return null;
  const path = extractPath(args);
  if (kind === "file-write") {
    return buildWriteDiff(path, args);
  }
  return buildEditDiff(path, args);
}

export interface FileSummaryItem {
  readonly toolId: string;
  readonly path: string;
  readonly additions: number;
  readonly deletions: number;
}

/** Aggregates all file modifications across tools in a message. */
export function extractMessageFileChanges(tools: readonly ToolActivity[]): readonly FileSummaryItem[] {
  const result: FileSummaryItem[] = [];
  for (const tool of tools) {
    const diff = extractFileDiff(tool.name, tool.arguments);
    if (diff) {
      result.push({
        toolId: tool.id,
        path: diff.path,
        additions: diff.totalAdditions,
        deletions: diff.totalDeletions,
      });
    }
  }
  return result;
}

