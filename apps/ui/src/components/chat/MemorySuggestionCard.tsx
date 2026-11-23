"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import type { MemorySuggestion } from "@/lib/memory/types";
import { MemoryEditor } from "./MemoryEditor";

export function MemorySuggestionCard({ suggestion }: { readonly suggestion: MemorySuggestion }) {
  const { t } = useI18n();
  const [state, setState] = useState<"review" | "saved" | "dismissed">("review");
  if (state === "dismissed") return null;
  if (state === "saved") return <p role="status" className="text-xs text-muted-foreground">{t.memory.saved}</p>;
  return <section aria-label={t.memory.suggestion} className="space-y-2 rounded-xl border border-border bg-muted/30 p-3">
    <p className="text-sm font-medium">{t.memory.suggestion}</p>
    <p className="text-xs text-muted-foreground">{suggestion.reason} {t.memory.pending}</p>
    <MemoryEditor initial={suggestion.text} requestId={suggestion.id} onSaved={() => setState("saved")} onCancel={() => setState("dismissed")} />
    <Button type="button" variant="ghost" size="sm" onClick={() => setState("dismissed")}>{t.memory.dismiss}</Button>
  </section>;
}
