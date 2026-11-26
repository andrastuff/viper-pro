"use client";

import * as React from "react";
import { Brain, Cpu, Database, Monitor, Moon, Palette, ShieldCheck, Sun, Zap } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n, type Locale } from "@/lib/i18n";
import { updatePrefs, usePrefs, type Theme } from "@/lib/prefs";
import { AUTO_CONTINUE_CHOICES } from "@/lib/chat/auto-continue";
import { Button } from "@/components/ui/button";
import { ConfirmModal } from "@/components/ui/modal";
import { refreshHistory } from "@/components/chat/use-conversations";
import { MemoryPanel } from "@/components/chat/MemoryPanel";
import { ProjectMemoryPanel } from "./ProjectMemoryPanel";
import { ModelSettings } from "@/components/chat/ModelSettings";
import { cn } from "@/lib/utils";
import { SettingsCard } from "./settings-ui";

function Row({ label, children, description }: { readonly label: string; readonly children: React.ReactNode; readonly description?: string }) {
  return (
    <div className="flex flex-col gap-2 border-b border-border/60 py-3.5 first:pt-0 last:border-b-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="text-sm font-medium">{label}</div>
        {description ? <p className="mt-0.5 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Segmented<T extends string>({ value, options, onChange, label }: {
  readonly value: T;
  readonly options: readonly { value: T; label: string; icon?: React.ReactNode }[];
  readonly onChange: (value: T) => void;
  readonly label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-xl border border-border bg-muted/40 p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
            value === option.value ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Theme and interface language (stored per browser). */
export function GeneralSection() {
  const { t, locale } = useI18n();
  const { theme, autoContinue, approvalMode } = usePrefs();
  const themes: { value: Theme; label: string; icon: React.ReactNode }[] = [
    { value: "system", label: t.settings.themeSystem, icon: <Monitor className="size-3.5" /> },
    { value: "light", label: t.settings.themeLight, icon: <Sun className="size-3.5" /> },
    { value: "dark", label: t.settings.themeDark, icon: <Moon className="size-3.5" /> },
  ];
  const locales: { value: Locale; label: string }[] = [{ value: "id", label: "Indonesia" }, { value: "en", label: "English" }];
  const continues = AUTO_CONTINUE_CHOICES.map((count) => ({ value: String(count), label: count === 0 ? t.settings.autoContinueOff : t.settings.autoContinueTimes(count) }));
  const continueValue = AUTO_CONTINUE_CHOICES.includes(autoContinue as (typeof AUTO_CONTINUE_CHOICES)[number]) ? String(autoContinue) : "3";
  return (
    <SettingsCard id="general" icon={<Palette />} title={t.account.generalTitle} description={t.account.generalDesc}>
      <Row label={t.settings.theme}>
        <Segmented label={t.settings.theme} value={theme} options={themes} onChange={(value) => updatePrefs({ theme: value })} />
      </Row>
      <Row label={t.settings.language}>
        <Segmented label={t.settings.language} value={locale} options={locales} onChange={(value) => updatePrefs({ locale: value })} />
      </Row>
      <Row label={t.settings.autoContinue}>
        <Segmented label={t.settings.autoContinue} value={continueValue} options={continues} onChange={(value) => updatePrefs({ autoContinue: Number(value) })} />
      </Row>
      <Row label={t.approval.title} description={t.approval.modeAskDesc}>
        <Segmented
          label={t.approval.title}
          value={approvalMode}
          options={[
            { value: "ask", label: t.approval.modeAsk, icon: <ShieldCheck className="size-3.5 text-amber-500" /> },
            { value: "always_allow", label: t.approval.modeAlwaysAllow, icon: <Zap className="size-3.5 text-[var(--brand-viper)]" /> },
          ]}
          onChange={(value) => updatePrefs({ approvalMode: value })}
        />
      </Row>
    </SettingsCard>
  );
}

/** Delete all conversation history (with confirmation). */
export function DataSection() {
  const { t } = useI18n();
  const { driver } = useChat();
  const [confirming, setConfirming] = React.useState(false);
  const [done, setDone] = React.useState(false);
  const clearAll = async () => {
    await driver.clearAllConversations();
    updatePrefs({ pinned: [] });
    refreshHistory();
    setDone(driver.getState().error === null);
  };
  return (
    <SettingsCard id="data" icon={<Database />} title={t.settings.data} description={t.account.dataDesc} tone="warning">
      <Row label={t.settings.clearHistory} description={done ? t.settings.cleared : t.settings.clearHistoryDesc}>
        <Button type="button" variant="outline" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => setConfirming(true)}>
          {t.settings.clearAll}
        </Button>
      </Row>
      <ConfirmModal
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => void clearAll()}
        title={t.settings.clearTitle}
        description={t.settings.clearDesc}
        confirmLabel={t.settings.clearAll}
        cancelLabel={t.common.cancel}
      />
    </SettingsCard>
  );
}

export function MemorySection() {
  const { t } = useI18n();
  return (
    <SettingsCard id="memory" icon={<Brain />} title={t.memory.title} description={t.account.memoryDesc}>
      <MemoryPanel />
      <ProjectMemoryPanel />
    </SettingsCard>
  );
}

/** Model picker of editions without Viper Pro accounts (keys come from the server .env). */
export function HostModelSection() {
  const { t } = useI18n();
  return (
    <SettingsCard id="model" icon={<Cpu />} title={t.account.modelTitle}>
      <ModelSettings />
    </SettingsCard>
  );
}
