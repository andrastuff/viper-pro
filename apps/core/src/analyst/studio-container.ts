import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cleanupContainer } from "../sandbox/docker-cleanup.js";
import { executeProgram } from "../tools/os/shell.js";
import { shellEnvironment } from "../tools/os/shell-environment.js";
import { DetailedToolError } from "../tools/os/tool-error.js";

export interface StudioFile { readonly name: string; readonly content: Buffer }
export interface StudioLook { readonly file: string; readonly pages?: readonly number[] | undefined }
export interface StudioRequest { readonly files: readonly StudioFile[]; readonly run: boolean; readonly seconds: number; readonly look?: StudioLook | undefined }
export interface StudioShown { readonly file: string; readonly pages?: number; readonly shown?: number[]; readonly error?: string }
export interface StudioReply {
  readonly exitCode: number; readonly timedOut: boolean; readonly log: string; readonly problems: string[]; readonly skipped: string[];
  readonly shown: StudioShown[]; readonly files: StudioFile[]; readonly preview: Buffer;
}
export type StudioRunner = (request: StudioRequest, timeoutMs: number, signal?: AbortSignal) => Promise<StudioReply>;

const MAX_REPLY = 90 * 1024 * 1024, MAX_HEADER = 256 * 1024;
const IMAGE = /^[a-z0-9][a-z0-9_./:@-]{0,200}$/;

/**
 * The container gets no mount, network, capability or host variable. Its memory limit includes the two in-memory folders,
 * so it cannot fill the host's disk either. `--log-driver=none` keeps report data out of Docker's log files. It has the
 * lowest CPU share and is the first to be stopped when the host runs out of memory.
 */
export function studioArguments(image: string, name: string): string[] {
  return ["run", "--rm", "-i", "--pull=never", "--name", name, "--network=none", "--read-only", "--user=10001:10001", "--cap-drop=ALL",
    "--security-opt=no-new-privileges", "--memory=1g", "--memory-swap=1g", "--cpus=1", "--cpu-shares=128", "--pids-limit=256", "--oom-score-adj=1000",
    "--ulimit=core=0", "--ulimit=nofile=2048", "--tmpfs=/work:rw,nosuid,nodev,noexec,size=320m,uid=10001,gid=10001,mode=0700",
    "--tmpfs=/tmp:rw,nosuid,nodev,noexec,size=256m,uid=10001,gid=10001,mode=0700", "--log-driver=none", image];
}

/** Undefined when no image is configured: the design tool then reports that instead of running code anywhere else. */
export function studioRunner(env: NodeJS.ProcessEnv = process.env): StudioRunner | undefined {
  const image = env.VIPER_ANALYST_STUDIO_IMAGE?.trim();
  if (!image) return undefined;
  if (!IMAGE.test(image)) { console.error(JSON.stringify({ event: "viper_analyst_config_invalid", message: "VIPER_ANALYST_STUDIO_IMAGE is not an image name" })); return undefined; }
  return async (request, timeoutMs, signal) => {
    const name = `viper-studio-${randomUUID()}`;
    try { return decodeReply(await converse(studioArguments(image, name), encodeRequest(request), timeoutMs, signal)); }
    finally {
      if (!await cleanupContainer(name, executeProgram)) console.error(JSON.stringify({ event: "viper_studio_cleanup_unconfirmed", container: name }));
    }
  };
}

function frame(header: unknown, contents: readonly Buffer[]): Buffer {
  const body = Buffer.from(JSON.stringify(header)), size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  return Buffer.concat([size, body, ...contents]);
}
export function encodeRequest({ files, run, seconds, look }: StudioRequest): Buffer {
  return frame({ files: files.map(file => ({ name: file.name, bytes: file.content.length })), run, seconds, look: look ?? null }, files.map(file => file.content));
}

const invalid = () => new DetailedToolError("Sandbox failed", "The sandbox returned an unreadable result. Its memory limit is 1 GB: simplify the design or load less data.");
const strings = (value: unknown, count: number, length: number) => Array.isArray(value) ? value.slice(0, count).map(item => String(item).slice(0, length)) : [];

/** The reply was produced next to untrusted code: every field is re-read as plain data and every size must add up. */
export function decodeReply(raw: Buffer): StudioReply {
  const size = raw.length >= 4 ? raw.readUInt32BE(0) : 0;
  if (!size || size > MAX_HEADER || raw.length < 4 + size) throw invalid();
  let head: Record<string, unknown>;
  try { head = JSON.parse(raw.toString("utf8", 4, 4 + size)) as Record<string, unknown>; } catch { throw invalid(); }
  let offset = 4 + size;
  const take = (bytes: unknown) => {
    if (!Number.isSafeInteger(bytes) || (bytes as number) < 0 || offset + (bytes as number) > raw.length) throw invalid();
    return raw.subarray(offset, offset += bytes as number);
  };
  const listed = Array.isArray(head.files) ? head.files.slice(0, 8) as { name?: unknown; bytes?: unknown }[] : [];
  const files = listed.map(item => ({ name: String(item?.name), content: take(item?.bytes) }));
  return { exitCode: Number(head.exitCode) || 0, timedOut: head.timedOut === true, log: String(head.log ?? "").slice(0, 7000), problems: strings(head.problems, 5, 300),
    skipped: strings(head.skipped, 10, 80), shown: shownFiles(head.shown), files, preview: take(head.preview) };
}
function shownFiles(value: unknown): StudioShown[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 8).map((item: Record<string, unknown>) => ({ file: String(item?.file).slice(0, 90),
    ...(item?.error === undefined ? { pages: Number(item?.pages) || 0, shown: Array.isArray(item?.shown) ? item.shown.slice(0, 6).map(Number) : [] } : { error: String(item.error).slice(0, 200) }) }));
}

/** Runs docker with binary stdin and stdout. The size cap and the deadline stop the client; the caller removes the container. */
function converse(args: readonly string[], input: Buffer, timeoutMs: number, signal?: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", args, { env: shellEnvironment(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let bytes = 0, errors = "", failure: Error | undefined;
    const stop = (error: Error) => { failure ??= error; child.kill("SIGKILL"); };
    const timer = setTimeout(() => stop(new DetailedToolError("Sandbox failed", "The sandbox did not finish in time. Simplify the design or load less data.")), timeoutMs);
    const abort = () => stop(new Error("Cancelled"));
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_REPLY) stop(new DetailedToolError("Sandbox failed", "The report files are too large.")); else chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => { errors = (errors + chunk.toString()).slice(-2000); });
    child.stdin.on("error", () => undefined); // the container ended before reading everything; its exit is reported below
    child.once("error", () => { failure ??= new DetailedToolError("Sandbox unavailable", "Docker could not be started. Ask the operator to check it."); });
    child.once("close", () => {
      clearTimeout(timer); signal?.removeEventListener("abort", abort);
      if (failure) return reject(failure);
      if (!bytes) console.error(JSON.stringify({ event: "viper_studio_no_reply", error: errors.slice(-600) }));
      resolve(Buffer.concat(chunks));
    });
    child.stdin.end(input);
  });
}
