// How `viper restart|stop` (scripts/service.mjs) talks to a running supervisor (scripts/start.mjs, `npm start`).
//
// With a supervisor running, a restart is a *request*: the supervisor stops and starts its own children (rebuilding
// first in production), so crash protection stays in place afterwards. The request is a file, written and answered
// without any process of the caller being involved, which is what makes it safe for Viper (running inside core) to
// restart itself: the command returns at once and core is replaced by a process that is not its child.
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./launch.mjs";
import { alive, commandLine } from "./service-process.mjs";

const STATE_DIR = path.join(ROOT, ".viper", "state");
export const SUPERVISOR_FILE = path.join(STATE_DIR, "supervisor.json");
export const RESTART_REQUEST = path.join(STATE_DIR, "restart-request.json");

/** The running supervisor ({ pid, mode }), or null. Verified by pid and command line, not just by the file. */
export function runningSupervisor() {
  let record;
  try { record = JSON.parse(fs.readFileSync(SUPERVISOR_FILE, "utf8")); } catch { return null; }
  if (!record?.pid || !alive(record.pid) || !/start\.mjs/.test(commandLine(record.pid))) return null;
  return record;
}

export function registerSupervisor(mode) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(SUPERVISOR_FILE, JSON.stringify({ pid: process.pid, mode, startedAt: new Date().toISOString() }, null, 2));
  process.on("exit", () => {
    try { if (JSON.parse(fs.readFileSync(SUPERVISOR_FILE, "utf8")).pid === process.pid) fs.rmSync(SUPERVISOR_FILE); } catch { /* gone */ }
  });
}

/** `waitIdleSeconds`: how long to wait for active runs before core is stopped; 0 stops it regardless. */
export function requestRestart(target, delaySeconds, waitIdleSeconds = 0) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const request = { at: new Date().toISOString(), target, delaySeconds, waitIdleSeconds };
  fs.writeFileSync(RESTART_REQUEST, JSON.stringify(request));
  return request;
}

/** Whether a newer request makes an older restart that is still waiting unnecessary. */
export const covers = (newer, older) => newer === "all" || newer === older;

/** Target of a request nobody has taken yet, or null. */
export function pendingRestartTarget() {
  try { return JSON.parse(fs.readFileSync(RESTART_REQUEST, "utf8")).target ?? null; } catch { return null; }
}

/** Takes a pending request (removing it), or null. Requests older than 10 minutes are dropped as stale. */
export function takeRestartRequest() {
  let request;
  try { request = JSON.parse(fs.readFileSync(RESTART_REQUEST, "utf8")); } catch { return null; }
  fs.rmSync(RESTART_REQUEST, { force: true });
  if (!request?.at || Date.now() - Date.parse(request.at) > 10 * 60_000) return null;
  return { target: ["core", "ui"].includes(request.target) ? request.target : "all", delaySeconds: Math.max(0, Number(request.delaySeconds) || 0),
    waitIdleSeconds: Math.max(0, Number(request.waitIdleSeconds) || 0) };
}
