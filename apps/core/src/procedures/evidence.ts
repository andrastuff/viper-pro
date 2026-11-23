import type { TrustedScope } from "viper-engine";
import type { QueryableDb } from "../runtime/provisioning.js";
export interface ProcedureEvidence { proposalId: string; runId: string; noteRevision: number; feedbackRevision: number }
export interface EvidenceReader { accepted(scope: TrustedScope, noteIds: readonly string[]): Promise<Map<string, ProcedureEvidence>>; recent(scope: TrustedScope): Promise<unknown> }
/** Read-only provenance join; all writes still go through the engine's learning API. */
export class ProcedureEvidenceReader implements EvidenceReader {
  constructor(private readonly db: QueryableDb) {}
  async recent(scope: TrustedScope) {
    const result = await this.db.query(`SELECT r.id AS "runId", r.conversation_id AS "conversationId",
      viper_engine.learning_eligible(r.id) AS eligible, u.id AS "userMessageId", u.excerpt AS "userExcerpt"
      FROM viper_engine.runs r
      LEFT JOIN LATERAL (SELECT m.id, left((SELECT string_agg(b->>'text', ' ') FROM jsonb_array_elements(m.content) b WHERE b->>'type' = 'text'), 500) AS excerpt
        FROM viper_engine.messages m WHERE m.conversation_id = r.conversation_id AND m.role = 'user'
        AND m.position > coalesce((SELECT max(position) FROM viper_engine.messages WHERE run_id = r.id), 2147483647)
        ORDER BY m.position DESC LIMIT 1) u ON true
      WHERE r.actor_id = $1 AND r.app_id = $2 AND r.tenant_key = $3 AND r.status = 'completed'
      ORDER BY r.updated_at DESC, r.id DESC LIMIT 10`, [scope.actorId, scope.appId, scope.tenantId ?? ""]);
    return { items: result.rows, warning: "Later user messages are evidence candidates, not automatic confirmation. Interpret explicit feedback and request approval before recording it." };
  }
  async accepted(scope: TrustedScope, noteIds: readonly string[]) {
    if (!noteIds.length) return new Map<string, ProcedureEvidence>();
    const result = await this.db.query(`SELECT p.note_id, p.id, p.run_id, p.note_revision, p.feedback_revision
      FROM viper_engine.memory_proposals p
      JOIN LATERAL (SELECT revision, verdict FROM viper_engine.outcome_feedback f
        WHERE f.run_id = p.run_id ORDER BY revision DESC LIMIT 1) f ON true
      WHERE p.actor_id = $1 AND p.app_id = $2 AND p.tenant_key = $3 AND p.note_id = ANY($4::text[])
        AND p.status = 'accepted' AND f.verdict = 'confirmed' AND f.revision = p.feedback_revision`,
    [scope.actorId, scope.appId, scope.tenantId ?? "", noteIds.slice(0, 20)]);
    return new Map(result.rows.map(value => {
      const row = value as { note_id: string; id: string; run_id: string; note_revision: string; feedback_revision: string };
      return [row.note_id, { proposalId: row.id, runId: row.run_id, noteRevision: Number(row.note_revision), feedbackRevision: Number(row.feedback_revision) }];
    }));
  }
}
