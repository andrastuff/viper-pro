import fs from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { normalizeOsPath } from "../paths.js";
import { boundedRead, utf8Prefix } from "./read.js";
import type { GrepOptions, GrepMatch } from "../types.js";

const IGNORED_DIRS = new Set([
  "node_modules", ".git", ".next", ".venv", "venv", "__pycache__", "dist", "build", ".turbo", ".cache", "coverage",
]);
/** Generated/minified files: huge single lines, never useful as search hits. A file passed by path is still searched. */
const GENERATED_FILE = /(?:\.tsbuildinfo|\.min\.(?:js|css)|\.map|package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/i;
const MAX_SCAN_DEPTH = 12;
const MAX_SCAN_FILES = 5000;

interface RegexRunner {
  match(text: string, signal?: AbortSignal): Promise<number[]>;
  close(): void;
}

const WORKER_CODE = `const { parentPort } = require('node:worker_threads');
parentPort.on('message', (d) => {
  try {
    const r = new RegExp(d.pattern, d.caseSensitive ? '' : 'i');
    const lines = d.text.split(/\\r?\\n/).flatMap((l, i) => r.test(l) ? [i] : []);
    parentPort.postMessage({ id: d.id, lines });
  } catch {
    parentPort.postMessage({ id: d.id, error: true });
  }
});`;

function createRegexRunner(pattern: string, caseSensitive: boolean): RegexRunner {
  const worker = new Worker(WORKER_CODE, { eval: true, resourceLimits: { maxOldGenerationSizeMb: 32 } });
  let nextId = 1;
  let closed = false;
  const close = () => { if (!closed) { closed = true; void worker.terminate(); } };
  const match = (text: string, signal?: AbortSignal) => new Promise<number[]>((resolve, reject) => {
    if (closed) { reject(new Error("Regex worker closed")); return; }
    signal?.throwIfAborted();
    const id = nextId++;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      worker.off("message", onMsg);
      worker.off("error", onErr);
    };
    const onAbort = () => { cleanup(); close(); reject(new Error("Search cancelled")); };
    const onErr = () => { cleanup(); close(); reject(new Error("Regex worker failed")); };
    const onMsg = (res: { id?: number; lines?: number[]; error?: boolean }) => {
      if (res.id !== id) return;
      cleanup();
      if (res.error) reject(new Error("Invalid regex"));
      else resolve(res.lines ?? []);
    };
    const timer = setTimeout(() => { cleanup(); close(); reject(new Error("Regex timed out; simplify the expression")); }, 1000);
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.on("message", onMsg);
    worker.once("error", onErr);
    worker.postMessage({ id, text, pattern, caseSensitive });
  });
  return { match, close };
}

function literalLines(text: string, pattern: string, caseSensitive: boolean): number[] {
  const needle = caseSensitive ? pattern : pattern.toLowerCase();
  return text.split(/\r?\n/).flatMap((line, i) => ((caseSensitive ? line : line.toLowerCase()).includes(needle) ? [i] : []));
}

function buildFileMatcher(pattern?: string): (name: string) => boolean {
  if (!pattern) return () => true;
  if (!/[*?]/.test(pattern)) return name => name.includes(pattern);
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  const re = new RegExp(`^${escaped}$`, "i");
  return name => re.test(name);
}

interface ScanState {
  files: string[];
  queue: { dir: string; depth: number }[];
  truncated: boolean;
}

async function scanDir(state: ScanState, recursive: boolean, matchFile: (name: string) => boolean) {
  const current = state.queue.shift()!;
  const entries = await fs.readdir(current.dir, { withFileTypes: true }).catch(() => { state.truncated = true; return []; });
  for (const entry of entries) {
    if (state.files.length >= MAX_SCAN_FILES) { state.truncated = true; return; }
    if (entry.isSymbolicLink()) continue;
    const full = path.join(current.dir, entry.name);
    if (entry.isFile() && matchFile(entry.name) && !GENERATED_FILE.test(entry.name)) state.files.push(full);
    else if (entry.isDirectory() && recursive && !IGNORED_DIRS.has(entry.name)) {
      if (current.depth < MAX_SCAN_DEPTH) state.queue.push({ dir: full, depth: current.depth + 1 });
      else state.truncated = true;
    }
  }
}

async function collectFiles(root: string, recursive: boolean, filePattern?: string, signal?: AbortSignal) {
  const stat = await fs.stat(root);
  if (stat.isFile()) return { files: [root], truncated: false };
  const matchFile = buildFileMatcher(filePattern);
  const state: ScanState = { files: [], queue: [{ dir: root, depth: 1 }], truncated: false };
  while (state.queue.length && state.files.length < MAX_SCAN_FILES) {
    signal?.throwIfAborted();
    await scanDir(state, recursive, matchFile);
  }
  return { files: state.files, truncated: state.truncated || state.queue.length > 0 };
}

function validate(pattern: string, limit: number) {
  if (!pattern || pattern.length > 256) throw new Error("Invalid pattern");
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new Error("Invalid match limit");
}

async function searchOne(file: string, options: GrepOptions, limit: number, runner?: RegexRunner, signal?: AbortSignal) {
  const data = await boundedRead(file).catch(() => undefined);
  if (!data) return { matches: [] as GrepMatch[], truncated: true };
  if (data.bytes.includes(0)) return { matches: [] as GrepMatch[], truncated: false };
  const text = data.bytes.toString("utf8");
  const lines = text.split(/\r?\n/);
  const indexes = runner ? await runner.match(text, signal) : literalLines(text, options.pattern, Boolean(options.caseSensitive));
  const matches = indexes.slice(0, limit).map(index => ({ file, line: index + 1, text: utf8Prefix(lines[index] ?? "", 512) }));
  return { matches, truncated: data.partial || indexes.length > limit || indexes.some(index => Buffer.byteLength(lines[index] ?? "") > 512) };
}

/**
 * A literal search that found nothing although the pattern reads like a regex (`a|b`, `.*`, `\b`, `^x`, `(?:`): the
 * empty result is easily misread as "not in the code", so say how to search it as a regex instead.
 */
export function regexHint(pattern: string, isRegex: boolean | undefined, totalMatches: number): string | undefined {
  if (isRegex || totalMatches > 0) return undefined;
  const looksLikeRegex = /\w\|\w|\.\*|\.\+|\\[bdswBDSW.()|\[\]]|^\^|\$$|\(\?[:=!]|\[[^\]]+\][*+?]/.test(pattern);
  return looksLikeRegex
    ? "No literal match. The pattern looks like a regular expression (e.g. `|`, `.*`, `\\b`); it was searched as plain text. Repeat with isRegex: true."
    : undefined;
}

async function scanMatches(files: readonly string[], options: GrepOptions, limit: number, runner: ReturnType<typeof createRegexRunner> | undefined, initialTruncated: boolean, signal?: AbortSignal) {
  const matches: GrepMatch[] = [];
  let truncated = initialTruncated;
  for (const file of files) {
    signal?.throwIfAborted();
    const result = await searchOne(file, options, limit - matches.length, runner, signal);
    matches.push(...result.matches);
    truncated ||= result.truncated;
    if (matches.length >= limit) { truncated = true; break; }
  }
  return { matches, truncated };
}

export async function grepFiles(options: GrepOptions, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const limit = options.limit ?? 50;
  validate(options.pattern, limit);
  const scan = await collectFiles(normalizeOsPath(options.path), options.recursive ?? true, options.filePattern, signal);
  const runner = options.isRegex ? createRegexRunner(options.pattern, Boolean(options.caseSensitive)) : undefined;
  try {
    const { matches, truncated } = await scanMatches(scan.files, options, limit, runner, scan.truncated, signal);
    const hint = regexHint(options.pattern, options.isRegex, matches.length);
    return { pattern: options.pattern, matches, totalMatches: matches.length, truncated, ...(hint ? { hint } : {}) };
  } finally {
    runner?.close();
  }
}
