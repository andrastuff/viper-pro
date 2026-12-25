import { engineTransactionStores, parseId, parseMessage, type TrustedScope } from "viper-engine";
import { isSqlite, proTransaction, type ProPool, type ProQuery } from "../runtime/database.js";
import { accountDisabled, ACTIVE_RUN_STATUSES as ACTIVE, buildFollowupRow, buildRunCreateInput, insertFollowupRow, lockFollowupOwner, newId, owner, scopeFromRow, stamp, view, type Row } from "./store-helpers.js";
import { FollowupError } from "./errors.js";
import { Wakeups } from "./wakeups.js";
import { canDispatchFollowup, finishOnceSchedule, materializeSchedules, pauseRecurringWithoutConversation } from "./schedule-queue.js";
import { ScheduleStore, type CreateScheduleInput } from "./schedule-store.js";
import { checkScheduleDelivery, deliverSchedules, type ScheduleDelivery } from "./schedule-delivery.js";
import { MAX_CHAIN, MAX_PENDING, MAX_PROMPT_CHARS, followupMessageText, resolveDueAt, type CreateFollowupInput, type FollowupView } from "./contracts.js";
export { FollowupError } from "./errors.js";
export { createScheduleDelivery } from "./schedule-delivery.js";
export { MAX_CHAIN, MAX_PENDING, MAX_DELAY_MINUTES, MAX_PROMPT_CHARS, followupMessageText, resolveDueAt, type FollowupView } from "./contracts.js";

/**
 * Scheduled follow-ups: the agent asks to be woken up later IN THE SAME CONVERSATION ("in 3 minutes, measure the cache", "when this run
 * has finished, run the tests again"). Stored in the database, so they survive a restart; a ticker queues them as an ordinary engine run
 * with a clearly marked user-role message once they are due AND the conversation has no active run. Bounded: at most MAX_PENDING
 * pending per user, and a chain of follow-ups that schedule follow-ups stops at MAX_CHAIN until a human message starts a fresh chain.
 */
const CALLER = "'running','waiting_for_input','waiting_for_approval'";

export class FollowupStore {
  readonly schedules: ScheduleStore;
  readonly wakeups: Wakeups;
  private readonly dialect: "sqlite" | "postgres";
  private ready: Promise<void> | undefined;
  private unavailable: string | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private active: Promise<unknown> | undefined;
  private lastError = "";
  delivery?: ScheduleDelivery;

  constructor(private readonly pool: ProPool, private readonly now: () => number = Date.now,
    private readonly log: (event: Record<string, unknown>) => void = event => console.log(JSON.stringify(event)),
    private readonly gate?: import("./schedule-gate.js").ScheduleGate) {
    this.dialect = isSqlite(pool) ? "sqlite" : "postgres";
    this.schedules = new ScheduleStore(pool, now);
    this.wakeups = new Wakeups(pool, now);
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

  async createSchedule(scope: TrustedScope, input: CreateScheduleInput) {
    await this.usable();
    await checkScheduleDelivery(scope, input, this.delivery);
    return this.schedules.create(scope, input, async tx => {
      const caller = await this.callerRun(tx, scope, input.conversationId);
      const model = await this.resolveFollowupModel(tx, caller.runId);
      if (input.kind === "recurring" && model?.provider === "chatgpt") throw new FollowupError("unavailable", "Recurring schedules are unavailable with ChatGPT plan models.");
      return { ...caller, model };
    });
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
    if (!runId) return 1;
    const parent = await tx.query("SELECT chain_depth, token_budget FROM viper_pro.followups WHERE run_id=$1 AND status='started'", [runId]);
    const row = parent.rows[0] as { chain_depth: number | string; token_budget: number | null } | undefined;
    if (row?.token_budget) throw new FollowupError("chain", "An approved schedule cannot create another follow-up.");
    const depth = row ? Number(row.chain_depth) + 1 : 1;
    if (depth > MAX_CHAIN) {
      throw new FollowupError("chain", `This run is itself follow-up ${depth - 1} of a chain; at most ${MAX_CHAIN} follow-ups in a row. Report to the user instead.`);
    }
    return depth;
  }

  private async resolveFollowupModel(tx: ProQuery, runId: string | undefined) {
    return runId ? await this.runModel(tx, runId) : undefined;
  }

  async list(scope: TrustedScope, limit = 20, status?: string): Promise<FollowupView[]> {
    await this.usable();
    const filter = status === undefined ? "" : " AND status=$4";
    const result = await this.pool.query(`SELECT * FROM viper_pro.followups WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3
      ${filter} ORDER BY CASE WHEN status='pending' THEN 0 ELSE 1 END, created_at DESC LIMIT ${Math.min(50, Math.max(1, Math.round(limit)))}`,
    [...owner(scope), ...(status === undefined ? [] : [status])]);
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
      await this.lockOwner(tx, scope);
      const found = await tx.query(`UPDATE viper_pro.followups SET status='cancelled'
        WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3 AND id=$4 AND status='pending' RETURNING *`, [...owner(scope), id]);
      if (found.rows[0]) {
        await finishOnceSchedule(tx, id, "cancelled");
        return view(found.rows[0] as Row);
      }
      return this.findOwnedFollowup(tx, scope, id);
    });
  }

  private async findOwnedFollowup(tx: ProQuery, scope: TrustedScope, id: string) {
    const found = await tx.query("SELECT * FROM viper_pro.followups WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3 AND id=$4", [...owner(scope), id]);
    if (!found.rows[0]) throw new FollowupError("not_found", "Follow-up not found.");
    return view(found.rows[0] as Row);
  }

  /** Queues every due follow-up whose conversation is idle. Returns how many runs were queued. */
  async enqueueDue(maxPerTick = 4): Promise<number> {
    await this.ensureSchema();
    if (this.unavailable) return 0;
    await materializeSchedules(this.pool, this.now(), MAX_PENDING, maxPerTick, this.gate);
    let queued = 0;
    for (let index = 0; index < maxPerTick; index++) {
      const outcome = await this.enqueueOne();
      if (outcome === "none") break;
      if (outcome === "queued") queued++;
    }
    if (this.delivery) await deliverSchedules(this.pool, this.delivery, this.now);
    return queued;
  }

  start(intervalMs = 5000, delivery?: ScheduleDelivery) {
    if (this.timer) return;
    if (delivery) this.delivery = delivery;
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
      const current = await tx.query(`SELECT f.* FROM viper_pro.followups f WHERE f.id=$1 AND f.status='pending' AND ${canDispatchFollowup}`, [row.id]);
      const pending = current.rows[0] as Row | undefined;
      return pending ? this.dispatchDueFollowup(tx, pending, scope) : "skipped";
    });
  }

  private async findDueFollowup(tx: ProQuery): Promise<Row | undefined> {
    const due = await tx.query(`SELECT f.* FROM viper_pro.followups f WHERE f.status='pending' AND f.due_at <= $1 AND ${canDispatchFollowup}
      AND NOT EXISTS (SELECT 1 FROM viper_engine.runs r WHERE r.conversation_id=f.conversation_id AND r.status IN (${ACTIVE}))
      ORDER BY f.due_at, f.id LIMIT 1`, [stamp(this.now())]);
    return due.rows[0] as Row | undefined;
  }

  private async failFollowup(tx: ProQuery, id: string, reason: string): Promise<"skipped"> {
    await tx.query("UPDATE viper_pro.followups SET status='failed', error=$2 WHERE id=$1 AND status='pending'", [id, reason.slice(0, 300)]);
    await finishOnceSchedule(tx, id);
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
    if (row.provider === "chatgpt") {
      const recurring = await tx.query(`SELECT 1 FROM viper_pro.schedule_runs sr JOIN viper_pro.schedules s ON s.id=sr.schedule_id
        WHERE sr.followup_id=$1 AND s.kind='recurring'`, [row.id]);
      if (recurring.rows.length) return this.failFollowup(tx, row.id, "ChatGPT plan does not support recurring schedules");
    }
    return this.enqueueFollowupRun(tx, row, scope);
  }

  private async enqueueFollowupRun(tx: ProQuery, row: Row, scope: TrustedScope): Promise<"queued" | "skipped"> {
    const engine = engineTransactionStores(tx, this.dialect);
    const conversationId = parseId("conversation", row.conversation_id);
    const locked = await engine.control.lockConversation(scope, conversationId);
    if (!locked.ok) {
      await pauseRecurringWithoutConversation(tx, row.id);
      return this.failFollowup(tx, row.id, "conversation not found or deleted");
    }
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
    await finishOnceSchedule(tx, id);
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
    await lockFollowupOwner(tx, scope, this.dialect);
  }
}

