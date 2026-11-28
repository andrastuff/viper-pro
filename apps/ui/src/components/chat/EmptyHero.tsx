"use client";

import * as React from "react";
import { Activity, ArrowUpRight, Cpu, FileSpreadsheet, FolderSearch, Globe, Sparkles } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { firstName, useProfile } from "@/lib/profile";
import { isProEdition } from "@/lib/edition";
import { useModelConfig } from "@/lib/chat/use-model-config";

const STARTER_ICONS = [Cpu, FolderSearch, FileSpreadsheet, Globe] as const;

function ContextStrip({ modelLabel }: { readonly modelLabel: string }) {
  const { locale } = useI18n();
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-muted/40 px-3 py-1 font-medium text-foreground/80">
        <Sparkles aria-hidden className="size-3 text-[var(--brand-viper)]" />
        <span>{modelLabel}</span>
      </span>
      <button
        type="button"
        onClick={() => window.dispatchEvent(new CustomEvent("viper:open-skills"))}
        className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-background px-3 py-1 transition hover:border-ring/40 hover:bg-accent hover:text-foreground"
      >
        <span>{locale === "id" ? "Jelajahi Skill" : "Browse Skills"}</span>
      </button>
      <button
        type="button"
        onClick={() => window.dispatchEvent(new CustomEvent("viper:open-status"))}
        className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-background px-3 py-1 transition hover:border-ring/40 hover:bg-accent hover:text-foreground"
      >
        <Activity aria-hidden className="size-3" />
        <span>{locale === "id" ? "Status Sistem" : "System Status"}</span>
      </button>
    </div>
  );
}

/**
 * Centered empty-state hero: compact context strip, greeting, integrated composer dock,
 * and 4 cross-OS starter cards. Moves to bottom-docked Thread once the first message is sent.
 */
export function EmptyHero({
  onSuggestion,
  dock,
}: {
  readonly onSuggestion: (prompt: string) => void;
  readonly dock: React.ReactNode;
}) {
  const { t } = useI18n();
  const profile = useProfile();
  const { catalog } = useModelConfig();
  const name = profile ? firstName(profile.name) : "";
  const isPro = isProEdition();
  const subtitle = isPro ? t.empty.proSubtitle : t.empty.subtitle;
  const suggestions = isPro ? t.empty.proSuggestions : t.empty.suggestions;
  const activeModel = catalog.providers.find((p) => p.id === catalog.current.provider)
    ?.models.find((m) => m.id === catalog.current.model)?.name ?? catalog.current.model;

  return (
    <div className="flex flex-1 min-h-0 flex-col items-center justify-center overflow-y-auto px-4 py-6">
      <div className="flex w-full max-w-3xl flex-col gap-5">
        <ContextStrip modelLabel={activeModel} />
        <div className="space-y-1.5 text-center">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            {name ? t.empty.greeting(name) : t.empty.greetingAnon}
          </h1>
          <p className="mx-auto max-w-xl text-sm leading-6 text-muted-foreground">{subtitle}</p>
        </div>
        <div className="w-full [&>div]:px-0 [&>div]:pb-0">{dock}</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {suggestions.map((item, idx) => {
            const Icon = STARTER_ICONS[idx % STARTER_ICONS.length]!;
            return (
              <button
                key={item.title}
                type="button"
                onClick={() => onSuggestion(item.prompt)}
                className="group flex items-center justify-between gap-3 rounded-xl border border-border/80 bg-card/50 px-3.5 py-3 text-left text-sm text-foreground outline-none transition hover:border-ring/40 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
                  <span className="truncate font-medium">{item.title}</span>
                </span>
                <ArrowUpRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
