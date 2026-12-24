import fs from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { normalizeOsPath } from "../paths.js";
import { DetailedToolError } from "../tool-error.js";
import { boundedRead, utf8Prefix } from "./read-source.js";
import type { GrepOptions, GrepMatch } from "../types.js";

const IGNORED_DIRS = new Set([
  "node_modules", ".git", ".hg", ".svn", ".next", ".venv", "venv", "__pycache__",
  "dist", "build", ".turbo", ".cache", "coverage", ".viper", ".viper-cache",
]);
/** Generated/minified/binary files: skipped during directory scans. Explicitly passed paths are still searched. */
const GENERATED_FILE = /(?:\.tsbuildinfo|\.min\.(?:js|css)|\.map|package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/i;
const BINARY_EXT = /\.(?:png|jpe?g|webp|gif|bmp|ico|mp4|mov|webm|mkv|avi|mp3|wav|ogg|zip|gz|tar|7z|rar|pdf|exe|dll|so|dylib|node|wasm|db|sqlite|db-wal|db-shm|woff2?|ttf|eot)$/i;
const MAX_SCAN_DEPTH = 12;
const MAX_SCAN_FILES = 5000;
const MAX_GLOBS = 64;
const BRACE_GROUP = /\{([^{}]*,[^{}]*)\}/;
const DIR_BATCH = 8;
const FILE_BATCH = 16;

interface RegexRunner {
  match(text: string, signal?: AbortSignal): Promise<number[]>;
  close(): void;
}

const WORKER_CODE = `const { parentPort, workerData } = require('node:worker_threads');
let compiled = null;
let compileFailed = false;
try { compiled = new RegExp(workerData.pattern, workerData.caseSensitive ? '' : 'i'); } catch { compileFailed = true; }
parentPort.on('message', (d) => {
  if (compileFailed || !compiled) { parentPort.postMessage({ id: d.id, error: true }); return; }
  const lines = d.text.split(/\\r?\\n/).flatMap((l, i) => compiled.test(l) ? [i] : []);
  parentPort.postMessage({ id: d.id, lines });
});`;

function createRegexRunner(pattern: string, caseSensitive: boolean): RegexRunner {
  const worker = new Worker(WORKER_CODE, { eval: true, workerData: { pattern, caseSensitive }, resourceLimits: { maxOldGenerationSizeMb: 32 } });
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
    worker.postMessage({ id, text });
  });
  return { match, close };
}

function literalLines(text: string, pattern: string, caseSensitive: boolean): number[] {
  const needle = caseSensitive ? pattern : pattern.toLowerCase();
  return text.split(/\r?\n/).flatMap((line, i) => ((caseSensitive ? line : line.toLowerCase()).includes(needle) ? [i] : []));
}

function buildFileMatcher(pattern?: string): (name: string) => boolean {
  if (!pattern) return () => true;
  const globs = expandBraces(pattern);
  if (globs.length === 1 && !/[*?]/.test(pattern)) return name => name.includes(pattern);
  const expressions = globs.map(glob => {
    const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
    return new RegExp(`^${escaped}$`, "i");
  });
  return name => expressions.some(expression => expression.test(name));
}

/**
 * `*.{ts,tsx}` is the usual glob for several extensions. It used to be matched literally, so the search looked at no file
 * and still reported "0 matches" (2026-12-25), which reads as "not in the code". Groups are expanded left to right.
 */
function expandBraces(pattern: string): string[] {
  let done = [""], rest = pattern;
  for (let group = BRACE_GROUP.exec(rest); group; group = BRACE_GROUP.exec(rest)) {
    const before = rest.slice(0, group.index), options = group[1]!.split(",");
    if (done.length * options.length > MAX_GLOBS) {
      throw new DetailedToolError("Invalid file pattern", `filePattern expands to more than ${MAX_GLOBS} globs; use fewer {a,b} groups.`);
    }
    done = done.flatMap(head => options.map(option => head + before + option));
    rest = rest.slice(group.index + group[0].length);
  }
  return done.map(head => head + rest);
}

interface ScanState {
  files: string[];
  queue: { dir: string; depth: number }[];
  truncated: boolean;
}

function isSearchableFile(name: string, matchFile: (name: string) => boolean): boolean {
  return matchFile(name) && !GENERATED_FILE.test(name) && !BINARY_EXT.test(name);
}

async function readDirEntries(item: { dir: string; depth: number }, state: ScanState) {
  return fs.readdir(item.dir, { withFileTypes: true }).catch(() => { state.truncated = true; return []; });
}

function visitDirEntry(
  entry: import("node:fs").Dirent,
  parent: { dir: string; depth: number },
  state: ScanState,
  recursive: boolean,
  matchFile: (name: string) => boolean,
): boolean {
  if (state.files.length >= MAX_SCAN_FILES) { state.truncated = true; return false; }
  if (entry.isSymbolicLink()) return true;
  const full = path.join(parent.dir, entry.name);
  if (entry.isFile()) { if (isSearchableFile(entry.name, matchFile)) state.files.push(full); return true; }
  if (!entry.isDirectory() || !recursive || IGNORED_DIRS.has(entry.name)) return true;
  if (parent.depth < MAX_SCAN_DEPTH) state.queue.push({ dir: full, depth: parent.depth + 1 });
  else state.truncated = true;
  return true;
}

async function scanDirBatch(state: ScanState, recursive: boolean, matchFile: (name: string) => boolean) {
  const batch = state.queue.splice(0, DIR_BATCH);
  const lists = await Promise.all(batch.map(item => readDirEntries(item, state)));
  for (let i = 0; i < batch.length; i++) {
    for (const entry of lists[i]!) {
      if (!visitDirEntry(entry, batch[i]!, state, recursive, matchFile)) return;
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
    await scanDirBatch(state, recursive, matchFile);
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

/** Adds one batch of per-file results to `matches` (up to `limit`); counts the files whose results were taken. */
function absorb(matches: GrepMatch[], results: readonly { matches: GrepMatch[]; truncated: boolean }[], limit: number) {
  let truncated = false, examined = 0;
  for (const res of results) {
    const remaining = limit - matches.length;
    if (remaining <= 0) return { truncated: true, examined };
    matches.push(...res.matches.slice(0, remaining));
    truncated ||= res.truncated || res.matches.length > remaining;
    examined++;
  }
  return { truncated, examined };
}

async function scanMatches(files: readonly string[], options: GrepOptions, limit: number, runner: RegexRunner | undefined, initialTruncated: boolean, signal?: AbortSignal) {
  const matches: GrepMatch[] = [];
  let truncated = initialTruncated;
  const step = runner ? 1 : FILE_BATCH;
  let examined = 0;
  for (let i = 0; i < files.length && matches.length < limit; i += step) {
    signal?.throwIfAborted();
    const chunk = files.slice(i, i + step);
    const batch = absorb(matches, await Promise.all(chunk.map(file => searchOne(file, options, limit, runner, signal))), limit);
    truncated ||= batch.truncated;
    examined += batch.examined;
  }
  // Review 2026-11-30: reaching the limit exactly ended the loop with truncated=false although later files were never
  // searched, so "no other matches" was a wrong conclusion.
  if (matches.length >= limit && examined < files.length) truncated = true;
  return { matches, truncated };
}

/**
 * Models often write PCRE-style `(?i)pattern`; JavaScript RegExp rejects it and the failure surfaced only as a generic
 * INVALID_ARGUMENTS (2026-12-22 bench: a failed os_grep made a correct run end as `partial`). A leading `(?i)` means
 * case-insensitive, so honour it instead of failing.
 */
export function normalizeRegexFlags(options: GrepOptions): GrepOptions {
  if (!options.isRegex || !options.pattern.startsWith("(?i)") || options.pattern.length <= 4) return options;
  return { ...options, pattern: options.pattern.slice(4), caseSensitive: false };
}

export async function grepFiles(rawOptions: GrepOptions, signal?: AbortSignal) {
  const options = normalizeRegexFlags(rawOptions);
  signal?.throwIfAborted();
  const limit = options.limit ?? 50;
  validate(options.pattern, limit);
  const scan = await collectFiles(normalizeOsPath(options.path), options.recursive ?? true, options.filePattern, signal);
  const runner = options.isRegex ? createRegexRunner(options.pattern, Boolean(options.caseSensitive)) : undefined;
  try {
    const { matches, truncated } = await scanMatches(scan.files, options, limit, runner, scan.truncated, signal);
    // "No file was searched" and "searched, nothing found" are different answers.
    const hint = scan.files.length === 0 && options.filePattern && !scan.truncated
      ? `No file name matches filePattern ${JSON.stringify(options.filePattern)}, so nothing was searched. It is compared with the file name only, not the folder.`
      : regexHint(options.pattern, options.isRegex, matches.length);
    return { pattern: options.pattern, matches, totalMatches: matches.length, truncated, ...(hint ? { hint } : {}) };
  } finally {
    runner?.close();
  }
}
