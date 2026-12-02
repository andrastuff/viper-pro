export interface LimitDiagnostics {
  readonly cause: string;
  readonly usedTokens: number | null;
  readonly maxTokens: number | null;
  readonly contextWindow: number | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cachedInputTokens: number | null;
  readonly measuredCalls: number;
}

const reasons: Readonly<Record<string, readonly [string, string]>> = {
  token_preflight: ["Sisa anggaran run tidak cukup untuk memulai panggilan model berikutnya.", "The remaining run budget was too small to start the next model call."],
  token_budget_exceeded: ["Pemakaian melampaui anggaran token run setelah panggilan model.", "Token usage exceeded the run budget after a model call."],
  token_limit: ["Run mencapai batas anggaran token.", "The run reached its token budget."],
  context_input_limit: ["Konteks tidak muat dalam batas satu permintaan setelah penyesuaian oleh engine.", "The context did not fit within a single request after engine compaction."],
  model_output_limit: ["Keluaran model melewati batas satu panggilan.", "The model output exceeded the per-call limit."],
  tool_output_limit: ["Keluaran tool melewati batas satu panggilan.", "Tool output exceeded the per-call limit."],
  total_output_limit: ["Total keluaran melewati batas run.", "Total output exceeded the run limit."],
  step_limit: ["Run mencapai batas langkah.", "The run reached its step limit."],
  tool_call_limit: ["Run mencapai batas panggilan tool.", "The run reached its tool-call limit."],
  model_call_limit: ["Run mencapai batas panggilan model.", "The run reached its model-call limit."],
  repetition_limit: ["Engine menjeda run karena panggilan tool yang terus berulang.", "The engine paused the run after repeated tool calls."],
  correction_limit: ["Run mencapai batas percobaan koreksi.", "The run reached its correction limit."],
  tool_search_limit: ["Run mencapai batas pencarian tool.", "The run reached its tool-search limit."],
  deadline_exceeded: ["Run mencapai batas waktu eksekusi.", "The run reached its execution deadline."],
};

export function limitCause(cause: string, en: boolean): string | undefined {
  return reasons[cause]?.[en ? 1 : 0];
}
