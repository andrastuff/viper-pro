"use client";

import { useId } from "react";
import { useI18n } from "@/lib/i18n";
import { updatePrefs, usePrefs } from "@/lib/prefs";
import { AUTO_RUN_TOKEN_CEILING, RUN_TOKEN_BUDGETS } from "@/lib/chat/run-token-budget";

export function RunTokenBudgetSetting() {
  const { tokenBudget } = usePrefs();
  const { locale } = useI18n();
  const id = useId();
  const en = locale === "en";
  const label = en ? "Token budget per run" : "Anggaran token per run";
  const options = en ? ["2.5M", "5M", "10M", "Auto"] : ["2,5 jt", "5 jt", "10 jt", "Auto"];
  const index = RUN_TOKEN_BUDGETS.indexOf(tokenBudget);
  const autoCeiling = new Intl.NumberFormat(locale, { notation: "compact" }).format(AUTO_RUN_TOKEN_CEILING);
  const selectedLabel = tokenBudget === "auto" ? `Auto · ${en ? "up to" : "maks."} ${autoCeiling}` : options[index];
  return (
    <div className="space-y-2 border-b border-border/60 py-3.5">
      <div className="flex items-center justify-between gap-3 text-sm font-medium">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id} className="text-muted-foreground">{selectedLabel}</output>
      </div>
      <input id={id} type="range" min={0} max={3} step={1} value={index} aria-valuetext={selectedLabel}
        aria-describedby={`${id}-help`} className="w-full accent-[var(--brand-viper)]"
        onChange={(event) => updatePrefs({ tokenBudget: RUN_TOKEN_BUDGETS[event.currentTarget.valueAsNumber] ?? "auto" })} />
      <div className="flex justify-between text-xs text-muted-foreground" aria-hidden>
        {options.map((option) => <span key={option}>{option}</span>)}
      </div>
      <p id={`${id}-help`} className="text-sm text-muted-foreground">
        {en ? "Applies to new runs. A lower server limit takes precedence."
          : "Berlaku untuk run baru. Jika batas server lebih rendah, Viper memakai batas server."}
      </p>
    </div>
  );
}
