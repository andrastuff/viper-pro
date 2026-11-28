"use client";

import * as React from "react";
import { Brain, Cpu, Database, Monitor, Moon, ShieldCheck, SlidersHorizontal, Sun, Zap } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n, type Locale } from "@/lib/i18n";
import { AUTO_CONTINUE_DEFAULT, updatePrefs, usePrefs, type Theme } from "@/lib/prefs";
import { readBrowserToken } from "@/lib/auth/session";
import { AUTO_CONTINUE_CHOICES } from "@/lib/chat/auto-continue";
import { Button } from "@/components/ui/button";
import { ConfirmModal } from "@/components/ui/modal";
import { refreshHistory } from "@/components/chat/use-conversations";
import { MemoryPanel } from "@/components/chat/MemoryPanel";
import { ProjectMemoryPanel } from "./ProjectMemoryPanel";
import { DreamingPanel } from "./DreamingPanel";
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

function ToggleSwitch({ checked, onChange, label }: {
  readonly checked: boolean;
  readonly onChange: (next: boolean) => void;
  readonly label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
        checked ? "bg-[var(--brand-viper)]" : "bg-muted-foreground/30",
      )}
    >
      <span
        className={cn(
          "pointer-events-none block size-5 rounded-full bg-background shadow-sm transition-transform",
          checked ? "translate-x-5" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

function optimizationApiBase() {
  return `${(process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "")}/api/pro/runtime/optimization`;
}

/** Theme and interface language (stored per browser). */
function SectionGroup({ title, children }: { readonly title: string; readonly children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <h3 className="px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</h3>
      <div className="rounded-xl border border-border/60 bg-muted/15 px-4 py-1">{children}</div>
    </div>
  );
}

function AppearanceGroup() {
  const { t, locale } = useI18n();
  const { theme } = usePrefs();
  const themes: { value: Theme; label: string; icon: React.ReactNode }[] = [
    { value: "system", label: t.settings.themeSystem, icon: <Monitor className="size-3.5" /> },
    { value: "light", label: t.settings.themeLight, icon: <Sun className="size-3.5" /> },
    { value: "dark", label: t.settings.themeDark, icon: <Moon className="size-3.5" /> },
  ];
  const locales: { value: Locale; label: string }[] = [{ value: "id", label: "Indonesia" }, { value: "en", label: "English" }];
  return (
    <SectionGroup title={locale === "id" ? "Tampilan & Bahasa" : "Appearance & Language"}>
      <Row label={t.settings.theme}>
        <Segmented label={t.settings.theme} value={theme} options={themes} onChange={(value) => updatePrefs({ theme: value })} />
      </Row>
      <Row label={t.settings.language}>
        <Segmented label={t.settings.language} value={locale} options={locales} onChange={(value) => updatePrefs({ locale: value })} />
      </Row>
    </SectionGroup>
  );
}

function BehaviorGroup() {
  const { t, locale } = useI18n();
  const { autoContinue, approvalMode } = usePrefs();
  const continues = AUTO_CONTINUE_CHOICES.map((count) => ({ value: String(count), label: count === 0 ? t.settings.autoContinueOff : t.settings.autoContinueTimes(count) }));
  const continueValue = AUTO_CONTINUE_CHOICES.includes(autoContinue as (typeof AUTO_CONTINUE_CHOICES)[number]) ? String(autoContinue) : String(AUTO_CONTINUE_DEFAULT);
  return (
    <SectionGroup title={locale === "id" ? "Perilaku & Persetujuan" : "Behavior & Approval"}>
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
    </SectionGroup>
  );
}

function ContextOptimizationGroup({ onUpdate }: { readonly onUpdate: (patch: { compactShellOutput?: boolean; observationMasking?: boolean; autoPitfallMemory?: boolean }) => void }) {
  const { t, locale } = useI18n();
  const { compactShellOutput, observationMasking, autoPitfallMemory } = usePrefs();
  return (
    <SectionGroup title={locale === "id" ? "Optimasi Konteks" : "Context Optimization"}>
      <Row label={t.settings.compactShellOutput} description={t.settings.compactShellOutputDesc}>
        <ToggleSwitch label={t.settings.compactShellOutput} checked={compactShellOutput} onChange={(next) => onUpdate({ compactShellOutput: next })} />
      </Row>
      <Row label={t.settings.observationMasking} description={t.settings.observationMaskingDesc}>
        <ToggleSwitch label={t.settings.observationMasking} checked={observationMasking} onChange={(next) => onUpdate({ observationMasking: next })} />
      </Row>
      <Row label={t.settings.autoPitfallMemory} description={t.settings.autoPitfallMemoryDesc}>
        <ToggleSwitch label={t.settings.autoPitfallMemory} checked={autoPitfallMemory} onChange={(next) => onUpdate({ autoPitfallMemory: next })} />
      </Row>
    </SectionGroup>
  );
}

export function GeneralSection() {
  const { t } = useI18n();

  React.useEffect(() => {
    const token = readBrowserToken();
    if (!token) return;
    const controller = new AbortController();
    void fetch(optimizationApiBase(), {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { compactShellOutput?: boolean; observationMasking?: boolean; autoPitfallMemory?: boolean } | null) => {
        if (!data) return;
        updatePrefs({
          ...(typeof data.compactShellOutput === "boolean" ? { compactShellOutput: data.compactShellOutput } : {}),
          ...(typeof data.observationMasking === "boolean" ? { observationMasking: data.observationMasking } : {}),
          ...(typeof data.autoPitfallMemory === "boolean" ? { autoPitfallMemory: data.autoPitfallMemory } : {}),
        });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  const updateOptimization = (patch: { compactShellOutput?: boolean; observationMasking?: boolean; autoPitfallMemory?: boolean }) => {
    updatePrefs(patch);
    const token = readBrowserToken();
    if (!token) return;
    void fetch(optimizationApiBase(), {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }).catch(() => undefined);
  };

  return (
    <SettingsCard id="general" icon={<SlidersHorizontal />} title={t.account.generalTitle} description={t.account.generalDesc}>
      <div className="space-y-5">
        <AppearanceGroup />
        <BehaviorGroup />
        <ContextOptimizationGroup onUpdate={updateOptimization} />
      </div>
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
  const { t, locale } = useI18n();
  return (
    <SettingsCard id="memory" icon={<Brain />} title={t.memory.title} description={t.account.memoryDesc}>
      <div className="space-y-5">
        <SectionGroup title={locale === "id" ? "Konsolidasi Memori" : "Memory Consolidation"}>
          <DreamingPanel />
        </SectionGroup>
        <MemoryPanel />
        <ProjectMemoryPanel />
      </div>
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
