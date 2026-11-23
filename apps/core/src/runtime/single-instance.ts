/**
 * viper-host must run as exactly one process per app: live answer streaming (message.delta) and read_page
 * (client tools) live in process memory, so a second replica would serve a browser that the first one is
 * talking to. This module enforces it at runtime with a Postgres session advisory lock held on a dedicated
 * connection for the whole life of the process.
 *
 * - A second instance waits (rolling deploy: the old process is still draining) and then refuses to start.
 * - If the lock connection dies or the lock is no longer held, `lost` resolves and the host shuts down;
 *   the orchestrator restarts it and the new process takes the lock again.
 *
 * Requires a session-mode connection (direct Postgres, or PgBouncer in session mode). In transaction mode
 * the lock would not belong to this process.
 */

/** The parts of a pg client this module uses (pg.PoolClient satisfies it). */
export interface LockClient {
  query(sql: string, params?: readonly unknown[]): Promise<{ rows: readonly Record<string, unknown>[] }>;
  on(event: "error" | "end", listener: (error?: Error) => void): unknown;
  release(destroy?: boolean | Error): void;
}

export interface SingleInstanceOptions {
  /** How long a second instance waits for the first to stop before giving up. */
  readonly waitMs: number;
  readonly pollMs?: number;
  /** How often the held lock is verified (also detects a silently dropped connection). */
  readonly heartbeatMs?: number;
  /** A heartbeat query that takes longer than this counts as a lost connection. */
  readonly heartbeatTimeoutMs?: number;
  readonly log?: (event: string, fields?: Record<string, unknown>) => void;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface SingleInstanceLock {
  /** Resolves (never rejects) with the reason when the lock is lost; never resolves after release(). */
  readonly lost: Promise<string>;
  release(): Promise<void>;
}

export class SingleInstanceError extends Error {
  override readonly name = "SingleInstanceError";
}

/** 'VIPR': namespaces our lock so it cannot collide with single-key advisory locks of other software. */
export const LOCK_CLASS = 0x56495052;
const OBJECT_ID = "hashtext($2)";

const sleepFor = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref?.(); });

export async function acquireSingleInstance(connect: () => Promise<LockClient>, appId: string,
  options: SingleInstanceOptions): Promise<SingleInstanceLock> {
  const defaults = { pollMs: 2000, heartbeatMs: 15000, heartbeatTimeoutMs: 10000, log: () => undefined, sleep: sleepFor };
  const { waitMs, pollMs, heartbeatMs, heartbeatTimeoutMs, log, sleep } = { ...defaults, ...options };
  const key = `viper-pro:${appId}`;
  const client = await connect();
  let failure: Error | undefined;
  const onError = (error?: Error) => { failure ??= error ?? new Error("connection ended"); };
  client.on("error", onError);
  client.on("end", onError);
  try {
    const started = Date.now();
    let waiting = false;
    for (;;) {
      if (failure) throw failure;
      const { rows } = await client.query(`SELECT pg_try_advisory_lock($1, ${OBJECT_ID}) AS locked`, [LOCK_CLASS, key]);
      if (rows[0]?.locked === true) break;
      const waited = Date.now() - started;
      if (waited >= waitMs) {
        throw new SingleInstanceError(`another instance for app "${appId}" is still running (waited ${Math.round(waited / 1000)}s). Run exactly one replica.`);
      }
      if (!waiting) { waiting = true; log("viper_host_waiting_for_lock", { appId, waitMs }); }
      await sleep(Math.min(pollMs, Math.max(0, waitMs - waited)));
    }
  } catch (error) {
    client.release(true);
    throw error;
  }
  if (failure) { client.release(true); throw failure; }
  log("viper_host_lock_acquired", { appId });
  return holdLock(client, key, { heartbeatMs, heartbeatTimeoutMs, log, appId }, (listener) => {
    if (failure) listener(failure); else { client.on("error", listener); client.on("end", listener); }
  });
}

interface HoldOptions {
  readonly heartbeatMs: number;
  readonly heartbeatTimeoutMs: number;
  readonly appId: string;
  readonly log: (event: string, fields?: Record<string, unknown>) => void;
}

function holdLock(client: LockClient, key: string, options: HoldOptions,
  onConnectionLoss: (listener: (error?: Error) => void) => void): SingleInstanceLock {
  let released = false;
  let destroyed = false;
  let resolveLost!: (reason: string) => void;
  const lost = new Promise<string>((resolve) => { resolveLost = resolve; });
  const fail = (reason: string) => {
    if (released || destroyed) return;
    destroyed = true;
    clearInterval(timer);
    options.log("viper_host_lock_lost", { appId: options.appId, reason });
    try { client.release(true); } catch { /* already gone */ }
    resolveLost(reason);
  };
  onConnectionLoss((error) => fail(error?.message ? `connection lost: ${error.message}` : "connection lost"));

  let checking = false;
  const heartbeat = async () => {
    if (checking || released || destroyed) return;
    checking = true;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const check = client.query(
        `SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND granted
           AND classid = $1::oid AND objid = (${OBJECT_ID})::oid AND objsubid = 2) AS held`, [LOCK_CLASS, key]);
      check.catch(() => undefined); // a timed-out query rejects later, when the connection is destroyed
      const timedOut = new Promise<"timeout">((resolve) => { timeout = setTimeout(() => resolve("timeout"), options.heartbeatTimeoutMs); });
      const result = await Promise.race([check, timedOut]);
      if (result === "timeout") fail("heartbeat timed out");
      else if (result.rows[0]?.held !== true) fail("lock no longer held");
    } catch (error) {
      fail(`heartbeat failed: ${error instanceof Error ? error.message : "unknown error"}`);
    } finally {
      clearTimeout(timeout);
      checking = false;
    }
  };
  const timer = setInterval(() => { void heartbeat(); }, options.heartbeatMs);
  timer.unref?.();

  return Object.freeze({
    lost,
    release: async () => {
      if (released || destroyed) return;
      released = true;
      clearInterval(timer);
      try {
        await client.query(`SELECT pg_advisory_unlock($1, ${OBJECT_ID})`, [LOCK_CLASS, key]);
        client.release();
      } catch {
        // Closing the session releases the lock anyway.
        try { client.release(true); } catch { /* already gone */ }
      }
    },
  });
}
