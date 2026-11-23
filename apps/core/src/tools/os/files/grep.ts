import { Worker } from "node:worker_threads";
import { normalizeOsPath } from "../paths.js";
import { boundedRead, utf8Prefix } from "./read.js";
import { listDirectory } from "./list.js";
import fs from "node:fs/promises";
import type { GrepOptions, GrepMatch } from "../types.js";
async function matchingLines(text: string, query: GrepOptions, signal?: AbortSignal): Promise<number[]> {
  signal?.throwIfAborted();
  if (!query.isRegex) return text.split(/\r?\n/).flatMap((line, i) => literalMatch(line, query) ? [i] : []);
  return new Promise((resolve, reject) => {
    const worker = new Worker(`const {parentPort,workerData:d}=require('node:worker_threads');
      try {const r=new RegExp(d.pattern,d.caseSensitive?'':'i'); parentPort.postMessage({lines:d.text.split(/\\r?\\n/).flatMap((l,i)=>r.test(l)?[i]:[])});}
      catch {parentPort.postMessage({error:true});}`, { eval: true, workerData: { text, pattern: query.pattern, caseSensitive: query.caseSensitive }, resourceLimits: { maxOldGenerationSizeMb: 32 } });
    const timer = setTimeout(() => { void worker.terminate(); reject(new Error("Regex timed out; simplify the expression")); }, 1000);
    const abort = () => { clearTimeout(timer); void worker.terminate(); reject(new Error("Search cancelled")); };
    signal?.addEventListener("abort", abort, { once: true });
    worker.once("exit", () => { signal?.removeEventListener("abort", abort); clearTimeout(timer); });
    if (signal?.aborted) abort();
    worker.once("message", (result: { lines?: number[]; error?: boolean }) => {
      clearTimeout(timer); void worker.terminate(); if (result.error) reject(new Error("Invalid regex")); else resolve(result.lines ?? []);
    });
    worker.once("error", () => { clearTimeout(timer); reject(new Error("Regex worker failed")); });
  });
}
function literalMatch(line: string, query: GrepOptions) { return query.caseSensitive ? line.includes(query.pattern) : line.toLowerCase().includes(query.pattern.toLowerCase()); }
export async function grepFiles(options: GrepOptions, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const root = normalizeOsPath(options.path); const limit = options.limit ?? 50; validate(options.pattern, limit); const stat = await fs.stat(root);
  const list = stat.isFile() ? { items: [{ path: root, name: root, isFile: true }], truncated: false }
    : await listDirectory({ path: root, recursive: options.recursive ?? true, maxDepth: 6, limit: 500 });
  const matches: GrepMatch[] = []; let truncated = list.truncated;
  for (const item of list.items) {
    signal?.throwIfAborted();
    if (!eligible(item, options)) continue;
    const result = await search(item.path, options, limit - matches.length, signal); matches.push(...result.matches); truncated ||= result.truncated;
    if (matches.length >= limit) { truncated = true; break; }
  }
  return { pattern: options.pattern, matches, totalMatches: matches.length, truncated };
}
function validate(pattern: string, limit: number) {
  if (!pattern || pattern.length > 256) throw new Error("Invalid pattern");
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new Error("Invalid match limit");
}
function eligible(item: { isFile: boolean; name: string }, options: GrepOptions) { return item.isFile && (!options.filePattern || item.name.includes(options.filePattern)); }
async function search(file: string, options: GrepOptions, limit: number, signal?: AbortSignal) {
  const data = await boundedRead(file).catch(() => undefined); if (!data) return { matches: [], truncated: true };
  if (data.bytes.includes(0)) return { matches: [], truncated: false };
  const text = data.bytes.toString("utf8"); const lines = text.split(/\r?\n/); const indexes = await matchingLines(text, options, signal);
  const matches = indexes.slice(0, limit).map(index => ({ file, line: index + 1, text: utf8Prefix(lines[index] ?? "", 512) }));
  return { matches, truncated: data.partial || indexes.length > limit || indexes.some(index => Buffer.byteLength(lines[index] ?? "") > 512) };
}
