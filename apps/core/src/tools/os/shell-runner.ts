import { spawn } from "node:child_process";
import { shellEnvironment } from "./shell-environment.js";
import { stopOwnedChild } from "./process-tree.js";
import { inWorkSlice } from "./work-slice.js";
import type { ShellExecOptions, ShellExecResult } from "./types.js";

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "").replace(/[^\n]*\r(?!\n)/g, "");
}

function utf8PrefixBytes(buf: Buffer, maxBytes: number): Buffer {
  if (buf.length <= maxBytes) return buf;
  let end = maxBytes;
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end--;
  return buf.subarray(0, end);
}

function utf8SuffixBytes(buf: Buffer, maxBytes: number): Buffer {
  if (buf.length <= maxBytes) return buf;
  let start = buf.length - maxBytes;
  while (start < buf.length && (buf[start]! & 0xc0) === 0x80) start++;
  return buf.subarray(start);
}

function formatHeadTail(headBuf: Buffer, tailBuf: Buffer, omittedBytes: number, limit: number) {
  const marker = limit >= 256 ? `\n[... ${omittedBytes} bytes omitted ...]\n` : "\n...\n";
  const markerBytes = Buffer.byteLength(marker, "utf8");
  if (limit <= markerBytes + 16) return utf8SuffixBytes(tailBuf, limit).toString("utf8");
  const avail = limit - markerBytes;
  const headBudget = Math.floor(avail * 0.25);
  const tailBudget = avail - headBudget;
  return utf8PrefixBytes(headBuf, headBudget).toString("utf8") + marker + utf8SuffixBytes(tailBuf, tailBudget).toString("utf8");
}

function trimTailChunks(chunks: Buffer[], tailBytes: number, cap: number): number {
  if (chunks.length === 1 && tailBytes > cap) {
    chunks[0] = utf8SuffixBytes(chunks[0]!, cap);
    return chunks[0]!.length;
  }
  let bytes = tailBytes;
  while (chunks.length > 1 && bytes - chunks[0]!.length >= cap) {
    bytes -= chunks.shift()!.length;
  }
  return bytes;
}

function capture(limit: number) {
  const rawCap = limit * 2;
  let totalBytes = 0;
  let headBuf: Buffer | undefined;
  let chunks: Buffer[] = [];
  let tailBytes = 0;
  return {
    add(chunk: Buffer) {
      if (!chunk.length) return;
      totalBytes += chunk.length;
      chunks.push(chunk);
      tailBytes += chunk.length;
      if (!headBuf && totalBytes > rawCap) {
        headBuf = utf8PrefixBytes(Buffer.concat(chunks), Math.min(limit, rawCap));
      }
      if (headBuf) tailBytes = trimTailChunks(chunks, tailBytes, rawCap);
    },
    result() {
      if (!headBuf) {
        const cleaned = stripAnsi(Buffer.concat(chunks).toString("utf8"));
        const buf = Buffer.from(cleaned, "utf8");
        if (buf.length <= limit) return { text: cleaned, truncated: false };
        return { text: formatHeadTail(buf, buf, buf.length - limit, limit), truncated: true };
      }
      const headClean = Buffer.from(stripAnsi(headBuf.toString("utf8")), "utf8");
      const tailRaw = Buffer.concat(chunks);
      const tailClean = Buffer.from(stripAnsi(utf8SuffixBytes(tailRaw, rawCap).toString("utf8")), "utf8");
      return { text: formatHeadTail(headClean, tailClean, Math.max(1, totalBytes - limit), limit), truncated: true };
    },
  };
}

export function cleanStderr(raw: string): string {
  const unxml = raw.replace(/^#< CLIXML\r?\n<Objs\b[\s\S]*?<\/Objs>/gm, (block: string) =>
    Array.from(block.matchAll(/<S\s+S="(?:Error|Warning|Verbose|Debug|Information)">([\s\S]*?)<\/S>/g), match =>
      decodePowerShellText(match[1] ?? "")).join("\n"));
  return stripAnsi(unxml);
}

function decodePowerShellText(text: string) {
  const entities: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
  return text.replace(/&(amp|lt|gt|quot|apos);/g, match => entities[match] ?? match)
    .replace(/_x([0-9a-fA-F]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))).trimEnd();
}

export function spawnShell(executable: string, args: readonly string[], command: string, options: ShellExecOptions): Promise<ShellExecResult> {
  const started = Date.now(); const limit = options.maxBufferBytes ?? 16384;
  const stdout = capture(limit); const stderr = capture(limit);
  return new Promise(resolve => {
    const run = inWorkSlice(executable, args);
    const child = spawn(run.binary, run.args, { cwd: options.cwd, env: shellEnvironment(options.env),
      windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    let finished = false; let timedOut = false; let cancelled = false; let stoppingStarted = false;
    let grace: ReturnType<typeof setTimeout> | undefined; let stopping = Promise.resolve();
    const finish = (code: number) => {
      if (finished) return; finished = true; clearTimeout(timer); clearTimeout(grace);
      options.signal?.removeEventListener("abort", abort);
      const out = stdout.result(); const err = stderr.result();
      void stopping.finally(() => resolve({ command, stdout: out.text, stderr: cleanStderr(err.text),
        exitCode: code, durationMs: Date.now() - started, timedOut, cancelled, truncated: out.truncated || err.truncated }));
    };
    const stop = () => {
      if (finished || stoppingStarted) return; stoppingStarted = true; clearTimeout(timer);
      stopping = stopOwnedChild(child);
      grace = setTimeout(() => { stopping = stopOwnedChild(child); child.stdout.destroy(); child.stderr.destroy(); finish(cancelled ? 130 : 124); }, 3500);
    };
    const abort = () => { cancelled = true; stop(); };
    const timer = setTimeout(() => { timedOut = true; stop(); }, options.timeoutMs ?? 60000);
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    child.stdout.on("data", (chunk: Buffer) => stdout.add(chunk)); child.stderr.on("data", (chunk: Buffer) => stderr.add(chunk));
    child.once("error", (error: NodeJS.ErrnoException) => {
      const code = /^(ENOENT|EACCES|EPERM|ENOEXEC)$/.test(error.code ?? "") ? error.code : "UNAVAILABLE";
      stderr.add(Buffer.from(`Executable could not be started (${code})`)); finish(1);
    });
    child.once("close", code => finish(cancelled ? 130 : timedOut ? 124 : code ?? 1));
  });
}
