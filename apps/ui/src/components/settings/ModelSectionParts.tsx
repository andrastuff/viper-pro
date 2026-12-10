"use client";

import * as React from "react";
import { Plus, Trash2, X } from "lucide-react";
import { Field } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/button";
import type { AccountLabels } from "@/lib/auth/account-labels";
import { cn } from "@/lib/utils";
import { Pill } from "./settings-ui";
import type { AccountModel } from "./model-section-state";
import { PROVIDER_FAMILIES, type ProviderFamilyId, familyBadgeInfo } from "./provider-families";

export function FamilyPicker({ model, selected, onPick, l }: {
  readonly model: AccountModel; readonly selected: ProviderFamilyId;
  readonly onPick: (id: ProviderFamilyId) => void; readonly l: AccountLabels;
}) {
  const labels = { environment: l.keyEnvironment, saved: l.keySaved, missing: l.keyMissing };
  return (
    <div role="radiogroup" aria-label={l.provider} className="grid gap-2.5 sm:grid-cols-3">
      {PROVIDER_FAMILIES.map((family) => {
        const badge = familyBadgeInfo(family, model.current.provider, model.keys, model.oauth, model.providers, labels);
        const active = family.id === selected;
        return (
          <button key={family.id} type="button" role="radio" aria-checked={active} onClick={() => onPick(family.id)}
            className={cn("group flex h-full flex-col items-start justify-between gap-2 rounded-xl border p-3.5 text-left outline-none transition-all focus-visible:ring-4 focus-visible:ring-[var(--brand-viper)]/15",
              active ? "border-[var(--brand-viper)] bg-[var(--brand-viper)]/[0.06] shadow-sm shadow-[var(--brand-viper)]/10" : "border-border/80 hover:border-input hover:bg-muted/40")}>
            <span className="flex w-full items-center justify-between gap-2">
              <span className="truncate text-sm font-semibold">{family.name}</span>
              <span aria-hidden className={cn("size-4 shrink-0 rounded-full border-2 transition-colors", active ? "border-[var(--brand-viper)] bg-[var(--brand-viper)] shadow-[inset_0_0_0_3px_var(--card)]" : "border-muted-foreground/40")} />
            </span>
            <Pill tone={badge.tone}>{badge.text}</Pill>
          </button>
        );
      })}
    </div>
  );
}

export function SavedCustomModels({ models, onRemove }: {
  readonly models: readonly AccountModel["providers"][number]["models"][number][]; readonly onRemove: (id: string) => void;
}) {
  if (models.length === 0) return null;
  return (
    <div className="mt-4 space-y-2">
      <span className="block text-xs font-medium tracking-wide text-foreground/80">Model kustom tersimpan</span>
      <div className="flex flex-wrap gap-2">
        {models.map((custom) => (
          <div key={custom.id} className="inline-flex items-center gap-2 rounded-xl border border-border/80 bg-muted/40 px-3 py-1.5 text-xs text-foreground">
            <span className="font-mono text-xs">{custom.id}</span>
            <span className="rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-600 dark:text-amber-400">Kustom</span>
            <button type="button" title={`Hapus ${custom.id}`} aria-label={`Hapus ${custom.id}`} onClick={() => onRemove(custom.id)}
              className="ml-1 text-muted-foreground hover:text-destructive transition-colors outline-none focus-visible:ring-2 focus-visible:ring-destructive rounded">
              <Trash2 className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ManualModels({ values, onChange, label, removeLabel }: {
  readonly values: readonly string[]; readonly onChange: (values: string[]) => void; readonly label: string; readonly removeLabel: string;
}) {
  return (
    <div className="mt-4 space-y-2">
      {values.map((value, index) => (
        <div className="flex items-end gap-2" key={index}>
          <div className="min-w-0 flex-1">
            <Field label={`Model ID ${index + 1}`} value={value} autoComplete="off" spellCheck={false} maxLength={128}
              onChange={event => onChange(values.map((item, at) => at === index ? event.target.value : item))} />
          </div>
          <Button type="button" variant="ghost" size="icon" aria-label={removeLabel} onClick={() => onChange(values.filter((_item, at) => at !== index))}><X /></Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" disabled={values.length >= 12} onClick={() => onChange([...values, ""])}><Plus /> {label}</Button>
    </div>
  );
}
