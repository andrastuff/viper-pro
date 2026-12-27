import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sharedDirtyTracker } from "../dirty-files.js";
import { normalizeOsPath } from "../paths.js";
import { shellEnvironment } from "../shell-environment.js";
import { inWorkSlice } from "../work-slice.js";
import type { CodeWorkerMethods, CodeWorkerReply } from "./code-worker.js";
import { findProjectRoot } from "./project-root.js";
import type { RepoMapOptions } from "./repo-graph.js";

/**
 * Loading a TypeScript project blocks its process for seconds and keeps hundreds of MB that a cleared cache does not
 * give back. So the projects live in a child process, which is stopped when nobody has asked for a while.
 */
const IDLE_MS = 180_000;
const REPLY_MS = 60_000;
const EDIT_WAIT_MS = 15_000;
const HEAP_MB = 800;

type Method = keyof CodeWorkerMethods;
type Result<M extends Method> = Awaited<ReturnType<CodeWorkerMethods[M]>>;
interface Pending { readonly resolve: (value: unknown) => void; readonly reject: (error: Error) => void; readonly timer: NodeJS.Timeout }
interface Worker { readonly child: ChildProcess; readonly pending: Map<number, Pending>; idle?: NodeJS.Timeout }

let current: Worker | undefined;
let nextId = 0;

function start(): Worker {
  const self = fileURLToPath(import.meta.url);
  const target = inWorkSlice(process.execPath, [...process.execArgv, `--max-old-space-size=${HEAP_MB}`,
    path.join(path.dirname(self), `code-worker${path.extname(self)}`)]);
  const child = spawn(target.binary, target.args, { env: shellEnvironment(), windowsHide: true, serialization: "advanced",
    stdio: ["ignore", "inherit", "inherit", "ipc"] });
  const worker: Worker = { child, pending: new Map() };
  child.on("message", (reply: CodeWorkerReply) => settle(worker, reply));
  child.once("error", () => stop(worker));
  child.once("exit", () => stop(worker));
  return worker;
}

function stop(worker: Worker): void {
  if (current === worker) current = undefined;
  clearTimeout(worker.idle);
  for (const item of worker.pending.values()) { clearTimeout(item.timer); item.reject(new Error("Code analysis process stopped; try again")); }
  worker.pending.clear();
  worker.child.kill("SIGKILL");
}

function settle(worker: Worker, reply: CodeWorkerReply): void {
  const item = worker.pending.get(reply.id);
  if (!item) return;
  worker.pending.delete(reply.id);
  clearTimeout(item.timer);
  if (worker.pending.size === 0) rest(worker);
  if (reply.error === undefined) item.resolve(reply.value); else item.reject(new Error(reply.error));
}

/** An idle child must not keep this process alive, and is stopped after IDLE_MS. */
function rest(worker: Worker): void {
  worker.child.unref();
  worker.child.channel?.unref();
  worker.idle = setTimeout(() => stop(worker), IDLE_MS).unref();
}

function call<M extends Method>(method: M, ...args: Parameters<CodeWorkerMethods[M]>): Promise<Result<M>> {
  const worker = current ??= start(), id = ++nextId;
  clearTimeout(worker.idle);
  worker.child.ref();
  worker.child.channel?.ref();
  return new Promise<unknown>((resolve, reject) => {
    worker.pending.set(id, { resolve, reject, timer: setTimeout(() => stop(worker), REPLY_MS) });
    worker.child.send({ id, method, args }, error => { if (error) stop(worker); });
  }) as Promise<Result<M>>;
}

/** An edit is already on disk, so its checks may be skipped but must not hold up the result. */
async function forEdit<T>(work: Promise<T>): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), EDIT_WAIT_MS); });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}

export const navigateCode = (options: Parameters<CodeWorkerMethods["navigateCode"]>[0]) => call("navigateCode", options);

export async function buildRepoMap(options: RepoMapOptions = {}) {
  const projectRoot = await findProjectRoot(normalizeOsPath(options.path ?? "."), options.boundaryRoot);
  return call("buildRepoMap", { ...options, dirty: sharedDirtyTracker.listDirty(projectRoot) });
}

export const diagnoseEdited = (...args: Parameters<CodeWorkerMethods["diagnoseEdited"]>) => forEdit(call("diagnoseEdited", ...args));

/** Only a running child can know the file as it was before the edit, so none is started for this. */
export async function beforeEdit(...args: Parameters<CodeWorkerMethods["beforeEdit"]>) {
  return current ? forEdit(call("beforeEdit", ...args)) : undefined;
}

export async function afterEdit(...args: Parameters<CodeWorkerMethods["afterEdit"]>) {
  return await forEdit(call("afterEdit", ...args)) ?? [];
}

export function codeWorkerPid(): number | undefined { return current?.child.pid; }
export function stopCodeWorker(): void { if (current) stop(current); }
