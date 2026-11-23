import { statSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { SingleInstanceError } from "./single-instance.js";
import type { SingleInstanceLock, SingleInstanceOptions } from "./single-instance.js";

/** An OS-backed lock in a separate SQLite file. Process exit releases it without stale PID cleanup. */
export async function acquireSqliteInstance(file: string, options: SingleInstanceOptions): Promise<SingleInstanceLock> {
  const { DatabaseSync: Database } = await import("node:sqlite");
  const db = new Database(file);
  try {
    db.exec("PRAGMA busy_timeout = 0");
    await waitForLock(db, options);
    return holdLock(db, file, options);
  } catch (error) {
    db.close();
    throw error;
  }
}

function busy(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = Reflect.get(error, "errcode");
  return typeof code === "number" && (code & 255) === 5; // SQLITE_BUSY and its extended variants
}

async function waitForLock(db: DatabaseSync, options: SingleInstanceOptions): Promise<void> {
  const deadline = Date.now() + options.waitMs;
  const sleep = options.sleep ?? delay;
  for (;;) {
    try {
      db.exec("BEGIN IMMEDIATE");
      return;
    } catch (error) {
      if (!busy(error)) throw error;
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new SingleInstanceError("another Viper Pro instance is using this SQLite data directory");
      await sleep(Math.min(options.pollMs ?? 250, remaining));
    }
  }
}

function holdLock(db: DatabaseSync, file: string, options: SingleInstanceOptions): SingleInstanceLock {
  const identity = statSync(file, { bigint: true });
  let resolveLost!: (reason: string) => void;
  const lost = new Promise<string>(resolve => { resolveLost = resolve; });
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    clearInterval(heartbeat);
    db.close(); // closes the handle and rolls the transaction back
  };
  const heartbeat = setInterval(() => {
    try {
      const current = statSync(file, { bigint: true });
      if (!db.isTransaction || current.dev !== identity.dev || current.ino !== identity.ino) {
        throw new Error("SQLite instance lock was replaced");
      }
    } catch (error) {
      try { release(); }
      finally { resolveLost(error instanceof Error ? error.message : "SQLite instance lock no longer held"); }
    }
  }, options.heartbeatMs ?? 5000);
  heartbeat.unref();
  return Object.freeze({ lost, release: async () => release() });
}
