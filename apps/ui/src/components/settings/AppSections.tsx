"use client";

import * as React from "react";
import { Cpu, Database, Monitor, Moon, ShieldCheck, SlidersHorizontal, Sun, Zap } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n, type Locale } from "@/lib/i18n";
import { AUTO_CONTINUE_DEFAULT, updatePrefs, usePrefs, type Theme } from "@/lib/prefs";
import { readBrowserToken, standaloneAuth } from "@/lib/auth/session";
import { setApprovalMode, useApprovalModeSaveError } from "@/lib/auth/approval-mode";
import { AUTO_CONTINUE_CHOICES } from "@/lib/chat/auto-continue";
import { Button } from "@/components/ui/button";
import { ConfirmModal } from "@/components/ui/modal";
import { refreshHistory } from "@/components/chat/use-conversations";
export { MemorySection } from "./MemorySection";
import { ModelSettings } from "@/components/chat/ModelSettings";
import { cn } from "@/lib/utils";
import { SettingsCard } from "./settings-ui";
import { RunTokenBudgetSetting } from "./RunTokenBudgetSetting";

function Row({ label, info, children, description }: { readonly label: string; readonly info?: React.ReactNode; readonly children: React.ReactNode; readonly description?: string }) {
  return (
    <div className="flex flex-col gap-2 border-b border-border/60 py-3.5 first:pt-0 last:border-b-0 last:pb-0 @xl/settings:flex-row @xl/settings:items-center @xl/settings:justify-between @xl/settings:gap-5">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <span>{label}</span>
          {info}
        </div>
        {description ? <p className="mt-0.5 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      <div className="min-w-0 max-w-full @xl/settings:shrink-0">{children}</div>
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
    <div role="radiogroup" aria-label={label} className="inline-flex w-full max-w-full flex-wrap gap-0.5 rounded-xl bg-muted p-1 @lg/settings:w-auto">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "flex min-h-8 flex-1 items-center justify-center gap-1.5 rounded-lg px-1.5 py-1 text-[13px] @sm/settings:flex-auto @sm/settings:px-3 [&_svg]:hidden @sm/settings:[&_svg]:block outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
            value === option.value ? "bg-card font-semibold text-brand-viper shadow-sm" : "text-muted-foreground hover:text-foreground",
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
        checked ? "bg-primary" : "bg-muted-foreground/30",
      )}
    >
      <span
        className={cn(
          "pointer-events-none block size-5 rounded-full bg-white shadow-sm motion-safe:transition-transform",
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
function SectionGroup({ title, info, children }: { readonly title: string; readonly info?: React.ReactNode; readonly children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5 px-1">
        <h3 className="text-[13px] font-semibold text-foreground">{title}</h3>
        {info}
      </div>
      <div className="rounded-xl border border-border bg-card px-2.5 py-3 @md/settings:px-4">{children}</div>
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
  const approvalSaveFailed = useApprovalModeSaveError();
  const continues = AUTO_CONTINUE_CHOICES.map((count) => ({ value: String(count), label: count === 0 ? t.settings.autoContinueOff : t.settings.autoContinueTimes(count) }));
  const continueValue = AUTO_CONTINUE_CHOICES.includes(autoContinue as (typeof AUTO_CONTINUE_CHOICES)[number]) ? String(autoContinue) : String(AUTO_CONTINUE_DEFAULT);
  return (
    <SectionGroup title={locale === "id" ? "Perilaku & Persetujuan" : "Behavior & Approval"}>
      {standaloneAuth() ? <RunTokenBudgetSetting /> : null}
      <Row label={t.settings.autoContinue}>
        <Segmented label={t.settings.autoContinue} value={continueValue} options={continues} onChange={(value) => updatePrefs({ autoContinue: Number(value) })} />
      </Row>
      <Row label={t.approval.title} description={standaloneAuth()
        ? (locale === "id" ? "Berlaku di Web dan Telegram yang terhubung ke akun ini." : "Applies on the web and in Telegram linked to this account.")
        : t.approval.modeStandardDesc}>
        <Segmented
          label={t.approval.title}
          value={approvalMode}
          options={[
            { value: "ask", label: t.approval.modeAsk, icon: <ShieldCheck className="size-3.5 text-amber-500" /> },
            { value: "ask_risky", label: t.approval.modeStandard, icon: <ShieldCheck className="size-3.5 text-emerald-500" /> },
            { value: "always_allow", label: t.approval.modeAlwaysAllow, icon: <Zap className="size-3.5 text-[var(--brand-viper)]" /> },
          ]}
          onChange={(value) => void setApprovalMode(value)}
        />
      </Row>
      {approvalSaveFailed ? <p role="alert" className="text-sm text-destructive">{locale === "id"
        ? "Pengaturan persetujuan gagal disimpan. Pilih ulang untuk mencoba lagi."
        : "Approval settings could not be saved. Select the mode again to retry."}</p> : null}
    </SectionGroup>
  );
}

type OptimizationPatch = { compactShellOutput?: boolean; autoPitfallMemory?: boolean };

function ContextOptimizationGroup({ onUpdate }: { readonly onUpdate: (patch: OptimizationPatch) => void }) {
  const { t, locale } = useI18n();
  const { compactShellOutput, autoPitfallMemory } = usePrefs();
  return (
    <SectionGroup title={locale === "id" ? "Optimasi Konteks" : "Context Optimization"}>
      <Row label={t.settings.compactShellOutput} description={t.settings.compactShellOutputDesc}>
        <ToggleSwitch label={t.settings.compactShellOutput} checked={compactShellOutput} onChange={(next) => onUpdate({ compactShellOutput: next })} />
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
      .then((data: OptimizationPatch | null) => {
        if (!data) return;
        updatePrefs({
          ...(typeof data.compactShellOutput === "boolean" ? { compactShellOutput: data.compactShellOutput } : {}),
          ...(typeof data.autoPitfallMemory === "boolean" ? { autoPitfallMemory: data.autoPitfallMemory } : {}),
        });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  const updateOptimization = (patch: OptimizationPatch) => {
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

/** Model picker of editions without Viper Pro accounts (keys come from the server .env). */
export function HostModelSection() {
  const { t } = useI18n();
  return (
    <SettingsCard id="model" icon={<Cpu />} title={t.account.modelTitle}>
      <ModelSettings />
    </SettingsCard>
  );
}
