"use client";

import * as React from "react";
import { useChat } from "@/lib/chat/use-chat";
import { useModelConfig } from "@/lib/chat/use-model-config";
import type { ChatMessage } from "@/lib/chat/types";
import { cn } from "@/lib/utils";

const SYSTEM_PROMPT_OVERHEAD_TOKENS = 1200;

const PROVIDER_DEFAULT_WINDOWS: Readonly<Record<string, number>> = {
  anthropic: 200_000,
  gemini: 1_000_000,
  qwen: 131_072,
  openai: 128_000,
};

function fallbackWindow(provider: string, model: string): number {
  const m = model.toLowerCase();
  if (m.includes("image") || m.includes("nano-banana")) return 65_536;
  return PROVIDER_DEFAULT_WINDOWS[provider] ?? 128_000;
}

export function estimateThreadTokens(messages: readonly ChatMessage[]): number {
  if (messages.length === 0) return 0;
  let chars = 0;
  for (const m of messages) {
    chars += m.text.length;
    for (const tool of m.tools) {
      chars += tool.name.length + tool.title.length + (tool.result?.length ?? 0) + JSON.stringify(tool.arguments ?? {}).length;
    }
  }
  return Math.round(chars / 4) + SYSTEM_PROMPT_OVERHEAD_TOKENS;
}

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return String(tokens);
}

/** Compact header indicator showing estimated conversation token consumption against the model's context window. */
export function ContextWindowBadge() {
  const { state } = useChat();
  const { catalog } = useModelConfig();
  const { provider, model } = catalog.current;

  const activeInfo = catalog.providers.find((p) => p.id === provider)?.models.find((m) => m.id === model);
  const windowTokens = activeInfo?.contextWindow ?? fallbackWindow(provider, model);
  const usedTokens = estimateThreadTokens(state.messages);
  const pct = Math.min(100, Math.round((usedTokens / Math.max(1, windowTokens)) * 100));

  if (state.messages.length === 0) return null;

  const barTone = pct >= 85 ? "bg-destructive" : pct >= 65 ? "bg-amber-500" : "bg-emerald-500";
  const textTone = pct >= 85 ? "text-destructive border-destructive/30 bg-destructive/10" : "text-muted-foreground border-border/70 bg-muted/40";
  const title = `Perkiraan teks riwayat: ~${usedTokens.toLocaleString()} token. Konteks aktual dapat berbeda karena batas riwayat, ringkasan, gambar, dan instruksi. Perkiraan jendela model: ${windowTokens.toLocaleString()} token.`;

  return (
    <div
      title={title}
      aria-label={title}
      className={cn("flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium", textTone)}
    >
      <span className="hidden sm:block h-1.5 w-8 overflow-hidden rounded-full bg-background/80 ring-1 ring-border/50">
        <span className={cn("block h-full rounded-full transition-all", barTone)} style={{ width: `${Math.max(4, pct)}%` }} />
      </span>
      <span className="tabular-nums">Riwayat ~{formatCompactTokens(usedTokens)} / {formatCompactTokens(windowTokens)}</span>
    </div>
  );
}
