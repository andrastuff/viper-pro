"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { memoryReviewDecision, rememberMemoryReview, type MemoryReviewDecision } from "@/lib/memory/reviews";
import type { MemorySuggestion } from "@/lib/memory/types";
import { MemoryEditor } from "./MemoryEditor";

type State = "review" | MemoryReviewDecision;

/**
 * One review card per proposal. The decision (saved / dismissed / cancelled) is remembered per browser,
 * so reloading the conversation never brings a reviewed proposal back.
 */
export function MemorySuggestionCard({ suggestion }: { readonly suggestion: MemorySuggestion }) {
  const { t } = useI18n();
  // A decision stored by an earlier visit hides the card immediately; "saved" only shows right after saving.
  const [state, setState] = useState<State>(() => (memoryReviewDecision(suggestion.id) ? "dismissed" : "review"));
  if (state === "dismissed") return null;
  const decide = (decision: MemoryReviewDecision) => {
    rememberMemoryReview(suggestion.id, decision);
    setState(decision);
  };
  if (state === "saved") return <p role="status" className="text-xs text-muted-foreground">{t.memory.saved}</p>;
  return <section aria-label={t.memory.suggestion} className="space-y-2 rounded-xl border border-border bg-muted/30 p-3">
    <p className="text-sm font-medium">{t.memory.suggestion}</p>
    <p className="text-xs text-muted-foreground">{suggestion.reason} {t.memory.pending}</p>
    <MemoryEditor initial={suggestion.text} requestId={suggestion.id} onSaved={() => decide("saved")} onCancel={() => decide("dismissed")}
      extra={<Button type="button" variant="ghost" size="sm" onClick={() => decide("dismissed")}>{t.memory.dismiss}</Button>} />
  </section>;
}