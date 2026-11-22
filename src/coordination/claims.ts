import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

/**
 * Advisory work claims (PLAN 12.9): several agents (Viper itself, Claude, Gemini, GPT...) work on the same machine and
 * repositories. A claim says "agent X is working on area/files until T" so others check before restarting Pro, editing
 * .env or touching the same files. Claims never block a tool; they are the shared notice board that prevents surprises.
 * Well-known areas: "pro-restart", "engine-repack", "env", "ui-dev-server"; any other area or file paths are allowed.
 */
export interface WorkClaim {
  readonly id: string; readonly agent: string; readonly area: string; readonly files: readonly string[];
  readonly note?: string; readonly claimedAt: string; readonly expiresAt: string;
}
export interface ClaimInput { readonly agent: string; readonly area: string; readonly files?: readonly string[] | undefined; readonly note?: string | undefined; readonly ttlMinutes?: number | undefined }

const DEFAULT_TTL_MINUTES = 60;
const MAX_TTL_MINUTES = 24 * 60;
const LOCK_STALE_MS = 5000;

export class WorkClaims {
  constructor(readonly file: string, private readonly now: () => number = Date.now) {}

  async list(): Promise<WorkClaim[]> { return this.active(await this.read()); }

  /** Re-claiming the same area by the same agent refreshes it; conflicts are other agents' overlapping claims. */
  async claim(input: ClaimInput) {
    return this.locked(async claims => {
      const ttl = Math.min(Math.max(input.ttlMinutes ?? DEFAULT_TTL_MINUTES, 1), MAX_TTL_MINUTES);
      const files = (input.files ?? []).map(normalize);
      const claim: WorkClaim = { id: randomUUID(), agent: input.agent.trim(), area: input.area.trim(), files,
        ...(input.note ? { note: input.note } : {}), claimedAt: this.iso(0), expiresAt: this.iso(ttl * 60_000) };
      const others = claims.filter(item => !(same(item.agent, claim.agent) && same(item.area, claim.area)));
      const conflicts = others.filter(item => !same(item.agent, claim.agent) && overlaps(item, claim));
      return { claims: [...others, claim], result: { claim, conflicts } };
    });
  }

  /** Releases by id, or every claim of the agent in an area (all of its claims when area is omitted). */
  async release(input: { agent: string; id?: string; area?: string }) {
    return this.locked(async claims => {
      const mine = (item: WorkClaim) => input.id ? item.id === input.id
        : same(item.agent, input.agent) && (input.area === undefined || same(item.area, input.area));
      const kept = claims.filter(item => !mine(item));
      return { claims: kept, result: { released: claims.length - kept.length } };
    });
  }

  private active(claims: readonly WorkClaim[]) { return claims.filter(item => Date.parse(item.expiresAt) > this.now()); }
  private iso(offsetMs: number) { return new Date(this.now() + offsetMs).toISOString(); }

  private async read(): Promise<WorkClaim[]> {
    const text = await fs.readFile(this.file, "utf8").catch(() => "[]");
    try { const parsed: unknown = JSON.parse(text); return Array.isArray(parsed) ? parsed as WorkClaim[] : []; } catch { return []; }
  }

  private async locked<T>(change: (claims: WorkClaim[]) => Promise<{ claims: WorkClaim[]; result: T }>): Promise<T> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const lock = this.file + ".lock"; await acquire(lock);
    try {
      const { claims, result } = await change(this.active(await this.read()));
      const temp = `${this.file}.${process.pid}.tmp`;
      await fs.writeFile(temp, JSON.stringify(claims, null, 2)); await fs.rename(temp, this.file);
      return result;
    } finally { await fs.rm(lock, { force: true }); }
  }
}

async function acquire(lock: string) {
  for (let attempt = 0; attempt < 200; attempt++) {
    try { await (await fs.open(lock, "wx")).close(); return; } catch {
      const stat = await fs.stat(lock).catch(() => undefined);
      if (stat && Date.now() - stat.mtimeMs > LOCK_STALE_MS) await fs.rm(lock, { force: true }); // a crashed writer
      else await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  throw new Error("Work claims are busy; retry shortly");
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const normalize = (file: string) => path.resolve(file).replace(/\\/g, "/").toLowerCase();
const within = (a: string, b: string) => a === b || a.startsWith(b.endsWith("/") ? b : b + "/");

function overlaps(a: WorkClaim, b: WorkClaim) {
  if (same(a.area, b.area)) return true;
  return a.files.some(x => b.files.some(y => within(x, y) || within(y, x)));
}

/** Claims touching a repository (by file path) or naming a machine-wide area, for os_git_status. */
export function claimsFor(claims: readonly WorkClaim[], root: string) {
  const repo = normalize(root);
  return claims.filter(item => item.files.length === 0 || item.files.some(file => within(file, repo) || within(repo, file)));
}

export function claimsFile(appRoot: string) { return path.join(appRoot, ".viper", "state", "work-claims.json"); }
