import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { ServerNotification, ServerRequest } from "@modelcontextprotocol/sdk/types.js";

/**
 * Keeps an in-flight tool call visibly alive.
 *
 * Node's fetch (undici) aborts a request whose body is idle for 300 s. A tool that legitimately
 * runs longer than that — a long shell command, a python job, a slow build — sends nothing while it
 * works, so the transport cut it and the caller saw an unexplained `transport` failure at ~300 s.
 * Measured in production: job_status 308.0 s, python_execute 303.7 s, os_shell_exec 300.7 s, all
 * recorded as `unknown`.
 *
 * A progress notification is a single small write on the open response stream, which refreshes the
 * idle timer. It carries no result and changes no outcome; it only says "still working". Servers send
 * it only when the caller asked for progress, per the MCP spec.
 */
export const HEARTBEAT_INTERVAL_MS = 15_000;

export interface ProgressSink {
  send: (progress: number, message: string) => void;
}

/** Starts a heartbeat; returns a stop function that is safe to call more than once. */
export function startHeartbeat(sink: ProgressSink, intervalMs = HEARTBEAT_INTERVAL_MS): () => void {
  let tick = 0;
  let stopped = false;
  const timer = setInterval(() => {
    if (stopped) return;
    tick += 1;
    try {
      sink.send(tick, "still working");
    } catch {
      // A failed heartbeat must never fail the tool call it is protecting.
      stop();
    }
  }, intervalMs);
  // Never keep the process alive just for a heartbeat.
  timer.unref?.();
  function stop(): void {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
  }
  return stop;
}

type ToolCallExtra = Pick<RequestHandlerExtra<ServerRequest, ServerNotification>, "_meta" | "sendNotification">;

/** Heartbeat for one MCP tool call. Silent when the caller did not ask for progress (MCP spec); call the result when the work ends. */
export function startToolHeartbeat(extra: ToolCallExtra): () => void {
  const progressToken = extra._meta?.progressToken;
  if (progressToken === undefined) return () => undefined;
  return startHeartbeat({
    send: (progress, message) => {
      void extra.sendNotification({ method: "notifications/progress", params: { progressToken, progress, message } }).catch(() => undefined);
    },
  });
}
