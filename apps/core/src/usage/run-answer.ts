import type { TrustedScope } from "viper-engine";
import type { ProQuery } from "../runtime/database.js";
import { readPartialKind, type PartialKind } from "./partial-outcome.js";

async function lastAssistant(db: ProQuery, scope: TrustedScope, runId: string): Promise<{ text: string; calls: boolean }> {
  const result = await db.query(`SELECT content,tool_calls FROM viper_engine.messages WHERE actor_id=$1 AND app_id=$2 AND tenant_key=$3
    AND run_id=$4 AND role='assistant' ORDER BY position DESC LIMIT 1`, [scope.actorId, scope.appId, scope.tenantId ?? "", runId]);
  const last = result.rows[0] as { content: unknown; tool_calls: unknown } | undefined;
  const blocks = typeof last?.content === "string" ? JSON.parse(last.content) as unknown : last?.content;
  const text = !Array.isArray(blocks) ? "" : blocks
    .filter(block => block?.type === "text" && typeof block.text === "string").map(block => String(block.text)).join("\n").trim();
  return { text, calls: Boolean(last?.tool_calls) };
}

/** The answer a run ended with, or "". A run can be cut off between tool calls: its last remark ("now I will deploy") is not an answer. */
export async function finalAnswer(db: ProQuery, scope: TrustedScope, runId: string): Promise<string> {
  const { text, calls } = await lastAssistant(db, scope, runId);
  return calls ? "" : text;
}

/** The question a waiting run asked; it can stand next to the call that asks it. */
export async function waitingQuestion(db: ProQuery, scope: TrustedScope, runId: string): Promise<string> {
  return (await lastAssistant(db, scope, runId)).text;
}

export const NO_ANSWER = "Run berakhir tanpa jawaban akhir. Periksa Viper untuk rinciannya.";
const PARTIAL_WORDS: Readonly<Record<PartialKind, string>> = {
  answered: "Dijawab, ada langkah gagal", unconfirmed: "Hasil belum pasti", limit: "Terhenti di batas",
};
const STATUS_WORDS: Readonly<Record<string, string>> = { completed: "Selesai", partial: "Selesai sebagian", failed: "Gagal", cancelled: "Dibatalkan" };

/** How a settled run ended, in words for a message outside Viper. Plain text: it also becomes an email subject. */
export async function outcomeWords(db: ProQuery, scope: TrustedScope, runId: string, status: string): Promise<string> {
  const kind = status === "partial" ? await readPartialKind(db, scope, runId) : undefined;
  return kind ? PARTIAL_WORDS[kind] : STATUS_WORDS[status] ?? status;
}
