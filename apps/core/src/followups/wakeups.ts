import type { TrustedScope } from "viper-engine";
import type { ProPool } from "../runtime/database.js";
import { MAX_PROMPT_CHARS, type FollowupView } from "./contracts.js";
import { owner, stamp, view, type Row } from "./store-helpers.js";

/** Follow-ups that wait for an event (the end of a background job) instead of a clock. Owner-scoped, like the store itself. */
export class Wakeups {
  constructor(private readonly pool: ProPool, private readonly now: () => number) {}

  /** Cancels a follow-up that has not started yet; undefined when it already started, ended or does not exist. */
  async cancelPending(scope: TrustedScope, id: string): Promise<FollowupView | undefined> {
    const found = await this.pool.query(`UPDATE viper_pro.followups SET status='cancelled'
      WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3 AND id=$4 AND status='pending' RETURNING *`, [...owner(scope), id]);
    return found.rows[0] ? view(found.rows[0] as Row) : undefined;
  }

  /** Makes a pending follow-up due now with a new prompt. False when it is no longer pending. */
  async expedite(scope: TrustedScope, id: string, prompt: string): Promise<boolean> {
    const found = await this.pool.query(`UPDATE viper_pro.followups SET due_at=$5, prompt=$6
      WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3 AND id=$4 AND status='pending' RETURNING id`,
    [...owner(scope), id, stamp(this.now()), prompt.slice(0, MAX_PROMPT_CHARS)]);
    return found.rows.length > 0;
  }

  async conversationOfRun(scope: TrustedScope, runId: string): Promise<string | undefined> {
    const found = await this.pool.query("SELECT conversation_id FROM viper_engine.runs WHERE id=$1 AND actor_id=$2 AND app_id=$3 AND tenant_key=$4", [runId, ...owner(scope)]);
    return (found.rows[0] as { conversation_id: string } | undefined)?.conversation_id;
  }
}
