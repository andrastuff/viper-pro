import fs from "node:fs/promises";
import { isUtf8 } from "node:buffer";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { normalizeOsPath } from "../paths.js";
import type { FileWriteOptions, FileEditOptions } from "../types.js";
import { boundedRead } from "./read.js";
import { DetailedToolError, FileConflictError } from "../tool-error.js";
import { editHints } from "./edit-hints.js";
import { assertValidSyntaxBeforeWrite } from "./syntax-check.js";
import { PREVIOUS_FILE_SHA256 } from "./edit-revision.js";

const locks = new Map<string, Promise<void>>();
async function locked<T>(file: string, work: () => Promise<T>) {
  const key = process.platform === "win32" ? file.toLowerCase() : file;
  const previous = locks.get(key) ?? Promise.resolve(); let release!: () => void;
  const next = new Promise<void>(resolve => { release = resolve; }); locks.set(key, next);
  await previous;
  try { return await work(); } finally { release(); if (locks.get(key) === next) locks.delete(key); }
}
async function source(file: string) {
  try { const data = await boundedRead(file); if (data.partial) throw new Error("File too large for safe editing"); return data.bytes; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
}
function expected(file: string, bytes: Buffer | undefined, digest?: string) {
  if (digest === undefined) return;
  const actual = bytes === undefined ? undefined : createHash("sha256").update(bytes).digest("hex");
  if (!/^[0-9a-f]{64}$/.test(digest) || actual === undefined || actual !== digest) {
    const detail = actual
      ? `expectedSha256=${digest.slice(0, 12)}... does not match currentSha256=${actual}. Read the changed lines before retrying.`
      : "File does not exist yet; omit expectedSha256 to create a new file.";
    throw new FileConflictError(file, "File changed; read again before writing", detail);
  }
}
async function commit(file: string, content: string, overwrite: boolean) {
  const temporary = path.join(path.dirname(file), `.viper-${randomUUID()}.tmp`);
  await fs.mkdir(path.dirname(file), { recursive: true });
  try {
    const handle = await fs.open(temporary, "wx", 0o600);
    try { await handle.writeFile(content, "utf8"); await handle.sync(); } finally { await handle.close(); }
    if (overwrite) {
      const stat = await fs.stat(file); await fs.chmod(temporary, stat.mode & 0o777); await fs.rename(temporary, file);
    } else { await fs.link(temporary, file); }
  } finally { await fs.unlink(temporary).catch(() => undefined); }
}
export async function writeFileAtomic(options: FileWriteOptions) {
  const file = normalizeOsPath(options.path);
  if (typeof options.content !== "string" || Buffer.byteLength(options.content) > 262144) throw new Error("File write exceeds limit");
  return locked(file, async () => {
    const old = await source(file); expected(file, old, options.expectedSha256);
    if (old !== undefined && !options.overwrite) {
      throw new DetailedToolError("File already exists; overwrite requires explicit permission", "Pass overwrite: true to replace the existing file, or use os_file_edit for targeted changes.");
    }
    assertValidSyntaxBeforeWrite(file, options.content);
    await commit(file, options.content, old !== undefined);
    const result = { path: file, bytesWritten: Buffer.byteLength(options.content), created: old === undefined, overwritten: old !== undefined,
      sha256: digestOf(options.content), totalLines: lineCount(options.content) };
    if (old !== undefined) Object.defineProperty(result, PREVIOUS_FILE_SHA256, { value: createHash("sha256").update(old).digest("hex") });
    return result;
  });
}
type Span = [number, number];
const digestOf = (text: string) => createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
const lineCount = (text: string) => text.length === 0 ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
const lf = (value: string) => value.replace(/\r\n/g, "\n");
function occurrences(text: string, target: string) {
  const hits: number[] = [];
  for (let at = text.indexOf(target); at !== -1; at = text.indexOf(target, at + target.length)) hits.push(at);
  return hits;
}
/** Replace `hits` and return new text, replaced spans and a mapper for positions recorded before this step. */
function splice(text: string, target: string, replacement: string, hits: readonly number[]) {
  let out = "", last = 0; const spans: Span[] = [];
  for (const hit of hits) { out += text.slice(last, hit); spans.push([out.length, out.length + replacement.length]); out += replacement; last = hit + target.length; }
  out += text.slice(last);
  const delta = replacement.length - target.length;
  const map = (position: number) => {
    let shift = 0;
    for (const hit of hits) { if (hit + target.length <= position) shift += delta; else if (hit < position) return hit + shift; else break; }
    return position + shift;
  };
  return { out, spans, map };
}
function editMode(options: FileEditOptions) {
  const modes = [options.target !== undefined, options.edits !== undefined, options.startLine !== undefined].filter(Boolean).length;
  if (modes !== 1) throw new DetailedToolError("Invalid edit parameters", "Provide exactly one of: target+replacement, edits[], or startLine(+endLine)+replacement.");
  if (options.edits !== undefined) {
    if (!options.edits.length || options.edits.length > 50) throw new DetailedToolError("Invalid edit parameters", "edits must contain 1..50 operations.");
    return { kind: "text" as const, ops: options.edits };
  }
  if (typeof options.replacement !== "string") throw new DetailedToolError("Invalid edit parameters", "replacement must be a string.");
  if (options.startLine !== undefined) return { kind: "lines" as const, start: options.startLine, end: options.endLine ?? options.startLine, replacement: options.replacement };
  if (!options.target) throw new DetailedToolError("Invalid edit parameters", "Edit target must not be empty.");
  return { kind: "text" as const, ops: [{ target: options.target, replacement: options.replacement, replaceAll: options.replaceAll }] };
}
function snippets(text: string, spans: readonly Span[]) {
  const lines = text.split("\n"); const lineAt = (offset: number) => text.slice(0, offset).split("\n").length;
  const windows = spans.slice(0, 10).map(([a, b]) => [Math.max(1, lineAt(a) - 2), Math.min(lines.length, lineAt(Math.max(a, b - 1)) + 2)] as Span)
    .sort((x, y) => x[0] - y[0]).reduce<Span[]>((all, next) => {
      const prev = all.at(-1); if (prev && next[0] <= prev[1] + 1) prev[1] = Math.max(prev[1], next[1]); else all.push([...next] as Span); return all;
    }, []);
  let budget = 6000;
  return windows.flatMap(([from, to]) => {
    const end = Math.min(to, from + 39); const body = lines.slice(from - 1, end).map((line, i) => `${from + i}|${line}`).join("\n");
    if (budget <= 0) return []; const clipped = body.slice(0, budget); budget -= clipped.length;
    return [{ startLine: from, endLine: end, text: clipped + (end < to || clipped.length < body.length ? "\n  ...(clipped)" : "") }];
  });
}
export async function editFilePrecision(options: FileEditOptions) {
  const file = normalizeOsPath(options.path); const mode = editMode(options);
  return locked(file, async () => {
    const old = await source(file); if (!old) throw new Error("File not found"); expected(file, old, options.expectedSha256);
    if (!isUtf8(old) || old.includes(0)) throw new Error("Safe text editing requires a UTF-8 text file");
    const raw = old.toString("utf8"); let text = lf(raw); let spans: Span[] = []; let count = 0;
    ({ text, spans, count } = applyMode(file, text, mode));
    const updated = raw.includes("\r\n") ? text.replace(/\n/g, "\r\n") : text; const unchanged = updated === raw;
    if (Buffer.byteLength(updated) > 2097152) throw new Error("Edited file exceeds the safe editing size limit");
    if (!unchanged) {
      assertValidSyntaxBeforeWrite(file, updated);
      await commit(file, updated, true);
    }
    const result = { path: file, replacementsCount: count, unchanged, diffSummary: unchanged ? "No change: content already matches" : mode.kind === "lines"
      ? `Replaced lines ${mode.start}..${mode.end}` : `Applied ${mode.ops.length} edit(s), ${count} replacement(s)`,
      sha256: digestOf(updated), totalLines: lineCount(text), snippets: snippets(text, spans) };
    Object.defineProperty(result, PREVIOUS_FILE_SHA256, { value: createHash("sha256").update(old).digest("hex") });
    return result;
  });
}

type EditMode = ReturnType<typeof editMode>;
function applyMode(file: string, text: string, mode: EditMode) {
  return mode.kind === "lines" ? applyLines(text, mode) : applyOperations(file, text, mode.ops);
}
function validRange(start: number, end: number, length: number) {
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 1 && start <= length + 1 && end >= start - 1 && end <= length;
}
function applyLines(text: string, mode: Extract<EditMode, { kind: "lines" }>) {
  let spans: Span[] = []; let count = 0;
      const lines = text.split("\n"); const { start, end } = mode;
      if (!validRange(start, end, lines.length))
        throw new DetailedToolError("Invalid edit parameters", `Line range ${start}..${end} is outside 1..${lines.length}. Use endLine = startLine - 1 to insert.`);
      const replacement = lf(mode.replacement).replace(/\n$/, ""); const inserted = mode.replacement === "" ? [] : replacement.split("\n");
      const offset = lines.slice(0, start - 1).reduce((sum, line) => sum + line.length + 1, 0);
      lines.splice(start - 1, end - start + 1, ...inserted); text = lines.join("\n");
      spans = [[offset, offset + replacement.length]]; count = end - start + 1;

  return {text,spans,count};
}
function applyOperations(file: string, text: string, ops: readonly import("../types.js").FileEditOperation[]) {
  let spans: Span[] = []; let count = 0;

      for (const [index, op] of ops.entries()) {
        const target = lf(op.target), replacement = lf(op.replacement);
        if (!target) throw new DetailedToolError("Invalid edit parameters", `Edit ${index + 1}: target must not be empty.`);
        const hits = occurrences(text, target);
        if (hits.length !== 1 && !(hits.length > 1 && op.replaceAll)) throw new FileConflictError(file, "Edit requires a unique matching target",
          `Edit ${index + 1} of ${ops.length}: target matched ${hits.length} time(s)` + (hits.length ? "; add surrounding context or set replaceAll." : "; read the current lines and copy the exact text.")
          + " No changes were written (batch is atomic)." + hintForFailure(hits, index, text, target));
        const step = splice(text, target, replacement, op.replaceAll ? hits : hits.slice(0, 1));
        spans = spans.map(([a, b]) => { const s = step.map(a); return [s, Math.max(s, step.map(b))] as Span; }).concat(step.spans.slice(0, 3));
        text = step.out; count += op.replaceAll ? hits.length : 1;
      }
  return {text,spans,count};
}
function hintForFailure(hits: readonly number[], index: number, text: string, target: string) {
  if (hits.length > 1) {
    const lines = hits.slice(0, 5).map(offset => text.slice(0, offset).split("\n").length);
    return ` Matched at lines: ${lines.join(", ")}${hits.length > 5 ? ", ..." : ""}.`;
  }
  return (index ? " Hints reflect earlier edits staged in memory." : "") + editHints(text, target);
}
