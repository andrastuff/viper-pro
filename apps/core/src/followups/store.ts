import { engineTransactionStores, parseId, parseMessage, type TrustedScope } from "viper-engine";
import { isSqlite, proTransaction, type ProPool, type ProQuery } from "../runtime/database.js";
import { accountDisabled, buildFollowupRow, buildRunCreateInput, insertFollowupRow, newId, owner, scopeFromRow, stamp, view, type Row } from "./store-helpers.js";

/**
 * Scheduled follow-ups: the agent asks to be woken up later IN THE SAME CONVERSATION ("in 3 minutes, measure the cache", "when this run
 * has finished, run the tests again"). Stored in the database, so they survive a restart; a ticker queues them as an ordinary engine run
 * with a clearly marked user-role message once they are due AND the conversation has no active run. Bounded: at most MAX_PENDING
 * pending per user, and a chain of follow-ups that schedule follow-ups stops at MAX_CHAIN until a human message starts a fresh chain.
 */
export const MAX_PENDING = 10;
export const MAX_CHAIN = 3;
export const MAX_DELAY_MINUTES = 7 * 24 * 60;
export const MAX_PROMPT_CHARS = 4000;

const ACTIVE = "'queued','running','waiting_for_input','waiting_for_approval','waiting_for_agents'";
const CALLER = "'running','waiting_for_input','waiting_for_approval'";

export class FollowupError extends Error {
  constructor(readonly code: "invalid" | "ambiguous" | "not_found" | "limit" | "chain" | "unavailable", message: string) { super(message); }
}

export interface FollowupView {
  readonly id: string;
  readonly conversationId: string;
  readonly status: "pending" | "started" | "cancelled" | "failed";
  readonly dueAt: string;
  readonly chainDepth: number;
  readonly prompt: string;
  readonly runId: string | null;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly error: string | null;
}

export interface CreateFollowupInput {
  readonly prompt: string;
  readonly delayMinutes?: number | undefined;
  readonly at?: string | undefined;
  readonly conversationId?: string | undefined;
}

/** The text the scheduled run starts with: marked as the agent's own note, never as something the user said. */
export function followupMessageText(prompt: string, createdAt: string, chainDepth: number): string {
  return `[Lanjutan terjadwal — catatan yang ditulis Viper sendiri pada ${createdAt} (rantai ${chainDepth}/${MAX_CHAIN}), BUKAN pesan pengguna. `
    + `Kerjakan isinya, lalu laporkan hasilnya kepada pengguna.]\n${prompt}`;
}

export function resolveDueAt(input: Pick<CreateFollowupInput, "delayMinutes" | "at">, now: number): number {
  if (input.at !== undefined && input.delayMinutes !== undefined) throw new FollowupError("invalid", "Use either delayMinutes or at, not both.");
  if (input.at !== undefined) {
    const at = Date.parse(input.at);
    if (!Number.isFinite(at)) throw new FollowupError("invalid", "at must be an ISO 8601 date-time, e.g. 2026-11-27T08:00:00Z.");
    if (at > now + MAX_DELAY_MINUTES * 60_000) throw new FollowupError("invalid", "at is more than 7 days ahead.");
    return Math.max(at, now);
  }
  const delay = input.delayMinutes ?? 0;
  if (!Number.isFinite(delay) || delay < 0 || delay > MAX_DELAY_MINUTES) throw new FollowupError("invalid", `delayMinutes must be 0..${MAX_DELAY_MINUTES}.`);
  return now + Math.round(delay * 60_000);
}

export class FollowupStore {
  private readonly dialect: "sqlite" | "postgres";
  private ready: Promise<void> | undefined;
  private unavailable: string | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private active: Promise<unknown> | undefined;
  private lastError = "";

  constructor(private readonly pool: ProPool, private readonly now: () => number = Date.now,
    private readonly log: (event: Record<string, unknown>) => void = event => console.log(JSON.stringify(event))) {
    this.dialect = isSqlite(pool) ? "sqlite" : "postgres";
  }

  /**
   * The table comes from the regular Pro migrations (followups/schema.ts), never from here: the SQLite migrator rejects unmanaged schema
   * objects. This only checks it exists; when it does not (VIPER_AUTO_MIGRATE=false and not migrated yet) the feature is off, core runs on.
   */
  ensureSchema(): Promise<void> {
    this.ready ??= (async () => {
      try { await this.pool.query("SELECT 1 FROM viper_pro.followups LIMIT 1"); }
      catch (error) {
        this.unavailable = error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200);
        this.log({ event: "followups_unavailable", reason: this.unavailable });
      }
    })();
    return this.ready;
  }

  private async usable() {
    await this.ensureSchema();
    if (this.unavailable) throw new FollowupError("unavailable", `Scheduled follow-ups are unavailable: ${this.unavailable}`);
  }

  async create(scope: TrustedScope, input: CreateFollowupInput): Promise<FollowupView> {
    await this.usable();
    const prompt = input.prompt.trim();
    if (!prompt) throw new FollowupError("invalid", "prompt is empty.");
    if (prompt.length > MAX_PROMPT_CHARS) throw new FollowupError("invalid", `prompt is longer than ${MAX_PROMPT_CHARS} characters.`);
    const at = this.now();
    const dueAt = resolveDueAt(input, at);
    return proTransaction(this.pool, async tx => {
      await this.lockOwner(tx, scope);
      const caller = await this.callerRun(tx, scope, input.conversationId);
      await this.assertPendingLimit(tx, scope);
      const depth = await this.nextChainDepth(tx, caller.runId);
      const model = await this.resolveFollowupModel(tx, caller.runId);
      const row = buildFollowupRow(scope, caller, prompt, dueAt, at, depth, model);
      await insertFollowupRow(tx, row);
      return view(row);
    });
  }

  private async assertPendingLimit(tx: ProQuery, scope: TrustedScope) {
    const pending = await tx.query(`SELECT count(*) AS n FROM viper_pro.followups WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3 AND status='pending'`, owner(scope));
    if (Number((pending.rows[0] as { n: number | string }).n) >= MAX_PENDING) {
      throw new FollowupError("limit", `There are already ${MAX_PENDING} pending follow-ups; cancel one first (schedule_cancel).`);
    }
  }

  private async nextChainDepth(tx: ProQuery, runId: string | undefined): Promise<number> {
    const parent = runId ? await tx.query("SELECT chain_depth FROM viper_pro.followups WHERE run_id=$1 AND status='started'", [runId]) : { rows: [] };
    const depth = parent.rows[0] ? Number((parent.rows[0] as { chain_depth: number | string }).chain_depth) + 1 : 1;
    if (depth > MAX_CHAIN) {
      throw new FollowupError("chain", `This run is itself follow-up ${depth - 1} of a chain; at most ${MAX_CHAIN} follow-ups in a row. Report to the user instead.`);
    }
    return depth;
  }

  private async resolveFollowupModel(tx: ProQuery, runId: string | undefined) {
    const model = runId ? await this.runModel(tx, runId) : undefined;
    if (model?.provider === "chatgpt") throw new FollowupError("unavailable", "Scheduled follow-ups are unavailable with ChatGPT plan models.");
    return model;
  }

  async list(scope: TrustedScope, limit = 20): Promise<FollowupView[]> {
    await this.usable();
    const result = await this.pool.query(`SELECT * FROM viper_pro.followups WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3
      ORDER BY CASE WHEN status='pending' THEN 0 ELSE 1 END, created_at DESC LIMIT ${Math.min(50, Math.max(1, Math.round(limit)))}`, owner(scope));
    return (result.rows as Row[]).map(view);
  }

  /**
   * For the chat UI: follow-ups of one conversation that are still waiting (pending) or whose run is executing right now (running).
   * Finished, cancelled and failed ones are left out: the chat shows those as the run's own messages.
   */
  async activeForConversation(scope: TrustedScope, conversationId: string): Promise<(FollowupView & { readonly phase: "pending" | "running" })[]> {
    await this.usable();
    const result = await this.pool.query(`SELECT f.*, r.status AS run_status FROM viper_pro.followups f
      LEFT JOIN viper_engine.runs r ON r.id=f.run_id
      WHERE f.actor_id=$1 AND f.app_id=$2 AND f.tenant_key=$3 AND f.conversation_id=$4
        AND (f.status='pending' OR (f.status='started' AND r.status IN (${ACTIVE})))
      ORDER BY f.due_at, f.id LIMIT ${MAX_PENDING + 5}`, [...owner(scope), conversationId]);
    return (result.rows as (Row & { run_status: string | null })[]).map(row => ({ ...view(row), phase: row.status === "pending" ? "pending" as const : "running" as const }));
  }

  async cancel(scope: TrustedScope, id: string): Promise<FollowupView> {
    await this.usable();
    return proTransaction(this.pool, async tx => {
      const found = await tx.query("SELECT * FROM viper_pro.followups WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3 AND id=$4", [...owner(scope), id]);
      const row = found.rows[0] as Row | undefined;
      if (!row) throw new FollowupError("not_found", "Follow-up not found.");
      if (row.status !== "pending") return view(row); // already started or cancelled: nothing to undo here
      await tx.query("UPDATE viper_pro.followups SET status='cancelled' WHERE id=$1 AND status='pending'", [id]);
      return view({ ...row, status: "cancelled" });
    });
  }

  /** Queues every due follow-up whose conversation is idle. Returns how many runs were queued. */
  async enqueueDue(maxPerTick = 4): Promise<number> {
    await this.ensureSchema();
    if (this.unavailable) return 0;
    let queued = 0;
    for (let index = 0; index < maxPerTick; index++) {
      const outcome = await this.enqueueOne();
      if (outcome === "none") break;
      if (outcome === "queued") queued++;
    }
    return queued;
  }

  start(intervalMs = 5000) {
    if (this.timer) return;
    const tick = () => {
      if (this.active) return;
      this.active = this.enqueueDue()
        .then(count => { if (count > 0) this.log({ event: "followups_queued", count }); this.lastError = ""; })
        .catch(error => {
          const message = error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200);
          if (message !== this.lastError) this.log({ event: "followups_tick_failed", error: message });
          this.lastError = message;
        })
        .finally(() => { this.active = undefined; });
    };
    this.timer = setInterval(tick, intervalMs);
    this.timer.unref?.();
    tick();
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.active;
  }

  private async enqueueOne(): Promise<"none" | "queued" | "skipped"> {
    return proTransaction(this.pool, async tx => {
      const row = await this.findDueFollowup(tx);
      if (!row) return "none";
      const scope = scopeFromRow(row);
      await this.lockOwner(tx, scope);
      return this.dispatchDueFollowup(tx, row, scope);
    });
  }

  private async findDueFollowup(tx: ProQuery): Promise<Row | undefined> {
    const due = await tx.query(`SELECT f.* FROM viper_pro.followups f WHERE f.status='pending' AND f.due_at <= $1
      AND NOT EXISTS (SELECT 1 FROM viper_engine.runs r WHERE r.conversation_id=f.conversation_id AND r.status IN (${ACTIVE}))
      ORDER BY f.due_at, f.id LIMIT 1`, [stamp(this.now())]);
    return due.rows[0] as Row | undefined;
  }

  private async failFollowup(tx: ProQuery, id: string, reason: string): Promise<"skipped"> {
    await tx.query("UPDATE viper_pro.followups SET status='failed', error=$2 WHERE id=$1 AND status='pending'", [id, reason.slice(0, 300)]);
    this.log({ event: "followup_failed", id, reason });
    return "skipped";
  }

  private async dispatchDueFollowup(tx: ProQuery, row: Row, scope: TrustedScope): Promise<"queued" | "skipped"> {
    const exists = await tx.query("SELECT 1 FROM viper_engine.runs WHERE id=$1", [row.run_id]);
    if (exists.rows.length > 0) { // queued earlier but the status update was lost (SQLite keeps engine and Pro data in separate files)
      await this.markStarted(tx, row.id);
      return "skipped";
    }
    if (await accountDisabled(tx, scope)) return this.failFollowup(tx, row.id, "account disabled");
    if (row.provider === "chatgpt") return this.failFollowup(tx, row.id, "ChatGPT plan does not support scheduled follow-ups");
    return this.enqueueFollowupRun(tx, row, scope);
  }

  private async enqueueFollowupRun(tx: ProQuery, row: Row, scope: TrustedScope): Promise<"queued" | "skipped"> {
    const engine = engineTransactionStores(tx, this.dialect);
    const conversationId = parseId("conversation", row.conversation_id);
    const locked = await engine.control.lockConversation(scope, conversationId);
    if (!locked.ok) return this.failFollowup(tx, row.id, "conversation not found or deleted");
    if (await engine.control.hasActiveRun(conversationId)) return "skipped";
    const at = this.now();
    const runId = parseId("run", row.run_id);
    const created = await engine.runs.create(scope, buildRunCreateInput(row, runId, conversationId, at));
    if (!created.ok) return this.failFollowup(tx, row.id, `run could not be created (${created.error.code})`);
    const message = parseMessage({ id: newId("message"), role: "user",
      content: [{ type: "text", text: followupMessageText(row.prompt, row.created_at, Number(row.chain_depth)) }] });
    const appended = await engine.messages.append(scope, conversationId, { expectedRevision: locked.value.revision, at, runId, messages: [message] });
    if (!appended.ok) throw new Error(`followup message append failed (${appended.error.code})`); // rolls back the run as well
    await this.markStarted(tx, row.id);
    return "queued";
  }

  private async markStarted(tx: ProQuery, id: string) {
    await tx.query("UPDATE viper_pro.followups SET status='started', started_at=$2 WHERE id=$1 AND status='pending'", [id, stamp(this.now())]);
  }

  /** The run that is calling the tool: the caller's single active top-level run, or the active run of the given conversation. */
  private async callerRun(tx: ProQuery, scope: TrustedScope, conversationId: string | undefined) {
    const order = this.dialect === "sqlite" ? "created_at_ms" : "created_at";
    if (conversationId !== undefined) return this.callerRunForConversation(tx, scope, conversationId, order);
    return this.callerRunFromActive(tx, scope, order);
  }

  private async callerRunForConversation(tx: ProQuery, scope: TrustedScope, conversationId: string, order: string) {
    const conversation = await tx.query(`SELECT id FROM viper_engine.conversations WHERE id=$1 AND actor_id=$2 AND app_id=$3 AND tenant_key=$4
      AND deleted_at${this.dialect === "sqlite" ? "_ms" : ""} IS NULL`, [conversationId, ...owner(scope)]);
    if (!conversation.rows[0]) throw new FollowupError("not_found", "Conversation not found.");
    const run = await tx.query(`SELECT id, effort FROM viper_engine.runs WHERE conversation_id=$1 AND status IN (${CALLER}) ORDER BY ${order} DESC LIMIT 1`, [conversationId]);
    const found = run.rows[0] as { id: string; effort: string | null } | undefined;
    return { conversationId, runId: found?.id, effort: found?.effort ?? undefined };
  }

  private async callerRunFromActive(tx: ProQuery, scope: TrustedScope, order: string) {
    const runs = await tx.query(`SELECT id, conversation_id, effort FROM viper_engine.runs WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3
      AND parent_run_id IS NULL AND status IN (${CALLER}) ORDER BY ${order} DESC LIMIT 3`, owner(scope));
    const rows = runs.rows as { id: string; conversation_id: string; effort: string | null }[];
    if (rows.length === 0) throw new FollowupError("ambiguous", "No active run found for this user; pass conversationId.");
    if (new Set(rows.map(row => row.conversation_id)).size > 1) {
      throw new FollowupError("ambiguous", "Several conversations are active right now; pass conversationId to choose one.");
    }
    return { conversationId: rows[0]!.conversation_id, runId: rows[0]!.id, effort: rows[0]!.effort ?? undefined };
  }

  private async runModel(tx: ProQuery, runId: string) {
    const order = this.dialect === "sqlite" ? "started_at_ms" : "started_at";
    const result = await tx.query(`SELECT provider, model FROM viper_engine.model_calls WHERE run_id=$1 ORDER BY ${order} DESC LIMIT 1`, [runId]);
    return result.rows[0] as { provider: string; model: string } | undefined;
  }

  private async lockOwner(tx: ProQuery, scope: TrustedScope) {
    if (this.dialect === "postgres") await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1))", [JSON.stringify(owner(scope))]);
  }
}

