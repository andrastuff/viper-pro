"use client";

import type { ReactNode } from "react";
import { ArrowUpRight, ChartNoAxesCombined, FolderSearch, Globe, MonitorCog } from "lucide-react";
import { ViperWave } from "@/components/ui/ViperWave";
import { useI18n } from "@/lib/i18n";
import { firstName, useProfile } from "@/lib/profile";
import { isProEdition } from "@/lib/edition";

const STARTERS = [
  { icon: MonitorCog, color: "bg-brand-viper/10 text-brand-viper" },
  { icon: FolderSearch, color: "bg-violet-500/10 text-violet-600 dark:text-violet-300" },
  { icon: ChartNoAxesCombined, color: "bg-teal-500/10 text-teal-700 dark:text-teal-300" },
  { icon: Globe, color: "bg-orange-500/10 text-orange-700 dark:text-orange-300" },
] as const;

export function EmptyHero({ onSuggestion, dock }: {
  readonly onSuggestion: (prompt: string) => void;
  readonly dock: ReactNode;
}) {
  const { t } = useI18n();
  const profile = useProfile();
  const name = profile ? firstName(profile.name) : "";
  const isPro = isProEdition();
  const suggestions = isPro ? t.empty.proSuggestions : t.empty.suggestions;

  return (
    <div className="@container flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-5 sm:px-6">
      <div className="mx-auto my-auto flex w-full max-w-3xl shrink-0 flex-col gap-6 pb-4 @lg:gap-8 @lg:pb-12">
        <div className="space-y-2 text-center">
          <ViperWave />
          <h1 className="text-[26px] leading-tight font-semibold tracking-[-0.035em] text-balance [overflow-wrap:anywhere] @lg:text-[34px]">
            {name ? t.empty.greeting(name) : t.empty.greetingAnon}
          </h1>
          <p className="mx-auto max-w-xl text-sm leading-6 text-balance text-muted-foreground @lg:text-[15px]">
            {isPro ? t.empty.proSubtitle : t.empty.subtitle}
          </p>
        </div>
        <div className="w-full [&>div]:px-0 [&>div]:pb-0">{dock}</div>
        <div className="grid grid-cols-2 gap-2.5 @2xl:grid-cols-4 @2xl:gap-3">
          {suggestions.map((item, idx) => {
            const { icon: Icon, color } = STARTERS[idx % STARTERS.length]!;
            return (
              <button key={item.title} type="button" onClick={() => onSuggestion(item.prompt)}
                className="group flex flex-col gap-3 rounded-2xl border border-border bg-card p-3 text-left text-[13px] leading-5 font-medium text-balance shadow-2xs outline-none transition hover:border-brand-viper/45 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring @lg:p-4 @lg:text-sm">
                <span aria-hidden className="flex w-full items-center justify-between">
                  <span className={`grid size-8 place-items-center rounded-[10px] ${color}`}><Icon className="size-[18px]" /></span>
                  <ArrowUpRight className="size-4 text-muted-foreground/70 transition group-hover:text-brand-viper motion-safe:group-hover:translate-x-0.5 motion-safe:group-hover:-translate-y-0.5" />
                </span>
                {item.title}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
