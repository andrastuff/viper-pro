/** Why a run is partial (core: usage/partial-outcome.ts), so an answered run does not look like one that was cut off. */
export type PartialKind = "answered" | "unconfirmed" | "limit";
/** An answer that came from a partial run; messageId is its stored message (ChatMessage.answerId). */
export interface PartialAnswer { readonly messageId: string; readonly kind: PartialKind }

const LABELS: Readonly<Record<"en" | "id", Readonly<Record<PartialKind, string>>>> = {
  id: { answered: "Dijawab · ada langkah gagal", unconfirmed: "Hasil belum pasti", limit: "Terhenti di batas" },
  en: { answered: "Answered · some steps failed", unconfirmed: "Outcome unconfirmed", limit: "Stopped at a limit" },
};
export const partialLabel = (kind: PartialKind, locale: string): string => LABELS[locale === "en" ? "en" : "id"][kind];

/** From a run.partial event. INVALID_STATE is the engine's catch-all code, so it means "answered" only with a final message. */
export function partialKindOfEvent(payload: Readonly<Record<string, unknown>>): PartialKind | undefined {
  const reason = payload.reason;
  const code = reason && typeof reason === "object" && "code" in reason ? reason.code : undefined;
  if (code === "OUTCOME_UNKNOWN") return "unconfirmed";
  if (code === "BUDGET_EXCEEDED") return "limit";
  return code === "INVALID_STATE" && typeof payload.finalMessageId === "string" && payload.finalMessageId !== "" ? "answered" : undefined;
}
