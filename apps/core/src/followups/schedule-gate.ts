import { access, rm } from "node:fs/promises";
import path from "node:path";

/**
 * Optional gate for recurring schedules: a host script decides whether an occurrence is worth a run (and its tokens).
 * A schedule is gated when `<workspace>/.viper/state/schedule-gates/<schedule id>/` exists; its occurrence then only runs while the file `wake` exists in it.
 * The gate can only suppress occurrences of a schedule the user already approved; it never supplies prompt text or permissions.
 */
export interface ScheduleGate {
  state(scheduleId: string): Promise<"none" | "closed" | "open">;
  consume(scheduleId: string): Promise<void>;
}

async function exists(file: string) {
  try { await access(file); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export function fileScheduleGate(workspaceRoot: string): ScheduleGate {
  const directory = (id: string) => {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("Invalid schedule id for gate");
    return path.join(workspaceRoot, ".viper", "state", "schedule-gates", id);
  };
  return {
    async state(id) {
      if (!await exists(directory(id))) return "none";
      return await exists(path.join(directory(id), "wake")) ? "open" : "closed";
    },
    consume: id => rm(path.join(directory(id), "wake"), { force: true }),
  };
}
