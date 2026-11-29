import { MAX_DIFF_LINES, diffLineArrays, splitLines, type DiffLine } from "./line-diff";

export interface EditorDiffRow {
  readonly type: "add" | "delete" | "context";
  readonly oldLine?: number;
  readonly newLine?: number;
  readonly text: string;
}

export interface EditorDiff {
  readonly rows: readonly EditorDiffRow[];
  readonly additions: number;
  readonly deletions: number;
}

export interface ChangeMarker {
  readonly start: number;
  readonly end: number;
  readonly kind: "add" | "delete" | "modify";
}

function commonEdges(a: readonly string[], b: readonly string[]) {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return { head, tail };
}

/**
 * Whole-file diff (every line is a row, like an editor's inline diff). The unchanged head and tail are trimmed
 * before the LCS so large files with small edits stay cheap; a huge changed middle falls back to delete + add.
 */
export function buildEditorDiff(base: string, current: string): EditorDiff {
  const a = splitLines(base), b = splitLines(current);
  const { head, tail } = commonEdges(a, b);
  const midA = a.slice(head, a.length - tail), midB = b.slice(head, b.length - tail);
  const middle: readonly DiffLine[] = midA.length > MAX_DIFF_LINES || midB.length > MAX_DIFF_LINES
    ? [
      ...midA.map((text, i) => ({ type: "delete" as const, content: text, oldLineNumber: head + 1 + i })),
      ...midB.map((text, i) => ({ type: "add" as const, content: text, newLineNumber: head + 1 + i })),
    ]
    : diffLineArrays(midA, midB, head + 1, head + 1);
  const rows: EditorDiffRow[] = [
    ...a.slice(0, head).map((text, i) => ({ type: "context" as const, oldLine: i + 1, newLine: i + 1, text })),
    ...middle.map(line => ({
      type: line.type, text: line.content,
      ...(line.oldLineNumber !== undefined ? { oldLine: line.oldLineNumber } : {}),
      ...(line.newLineNumber !== undefined ? { newLine: line.newLineNumber } : {}),
    })),
    ...a.slice(a.length - tail).map((text, i) => ({ type: "context" as const, oldLine: a.length - tail + 1 + i, newLine: b.length - tail + 1 + i, text })),
  ];
  return { rows, additions: rows.filter(r => r.type === "add").length, deletions: rows.filter(r => r.type === "delete").length };
}

/** Groups consecutive changed rows into markers for the overview ruler and next/previous navigation. */
export function changeMarkers(rows: readonly EditorDiffRow[]): ChangeMarker[] {
  const markers: ChangeMarker[] = [];
  let start = -1, adds = 0, dels = 0;
  const close = (end: number) => {
    if (start < 0) return;
    markers.push({ start, end, kind: adds && dels ? "modify" : adds ? "add" : "delete" });
    start = -1; adds = 0; dels = 0;
  };
  rows.forEach((row, index) => {
    if (row.type === "context") return close(index - 1);
    if (start < 0) start = index;
    if (row.type === "add") adds++; else dels++;
  });
  close(rows.length - 1);
  return markers;
}
