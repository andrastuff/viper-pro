"use client";

import * as React from "react";
import { Cpu, Database, Monitor, Moon, SlidersHorizontal, Sun } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n, type Locale } from "@/lib/i18n";
import { updatePrefs, usePrefs, type Theme } from "@/lib/prefs";
import { Button } from "@/components/ui/button";
import { ConfirmModal, Modal } from "@/components/ui/modal";
import { cn } from "@/lib/utils";
import { refreshHistory } from "./use-conversations";
import { MemoryPanel } from "./MemoryPanel";
import { ModelSettings } from "./ModelSettings";
import { isMultiModelEnabled } from "@/lib/edition";

type Tab = "general" | "data" | "memory" | "model";

/** Settings: General (theme, language) and Data (delete all history). Opened from the profile menu or the panel header. */
export function SettingsDialog({ open, onClose }: { readonly open: boolean; readonly onClose: () => void }) {
  const { t } = useI18n();
  const [tab, setTab] = React.useState<Tab>("general");
  const multiModel = isMultiModelEnabled();
  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "general", label: t.settings.general, icon: <SlidersHorizontal className="size-4" /> },
    ...(multiModel ? [{ id: "model" as const, label: "Model & AI", icon: <Cpu className="size-4" /> }] : []),
    { id: "data", label: t.settings.data, icon: <Database className="size-4" /> },
    { id: "memory", label: t.memory.title, icon: <Database className="size-4" /> },
  ];
  return (
    <Modal open={open} onClose={onClose} title={t.settings.title} closeLabel={t.nav.close} className="max-w-xl">
      <div className="flex flex-col gap-4 sm:flex-row sm:gap-6">
        <div role="tablist" aria-orientation="vertical" className="flex gap-1 sm:w-36 sm:flex-col">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={cn(
                "flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                tab === item.id ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
              )}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
        <div role="tabpanel" className="min-h-48 flex-1">
          {tab === "general" ? <GeneralSettings /> : null}
          {tab === "model" ? <ModelSettings /> : null}
          {tab === "data" ? <DataSettings /> : null}
          {tab === "memory" ? <MemoryPanel /> : null}
        </div>
      </div>
    </Modal>
  );
}

function Row({ label, children, description }: { readonly label: string; readonly children: React.ReactNode; readonly description?: string }) {
  return (
    <div className="flex flex-col gap-2 border-b border-border py-3 first:pt-0 last:border-b-0 sm:flex-row sm:items-center sm:justify-between">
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
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
            value === option.value ? "bg-background font-medium text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );
}

function GeneralSettings() {
  const { t, locale } = useI18n();
  const { theme } = usePrefs();
  const themes: { value: Theme; label: string; icon: React.ReactNode }[] = [
    { value: "system", label: t.settings.themeSystem, icon: <Monitor className="size-3.5" /> },
    { value: "light", label: t.settings.themeLight, icon: <Sun className="size-3.5" /> },
    { value: "dark", label: t.settings.themeDark, icon: <Moon className="size-3.5" /> },
  ];
  const locales: { value: Locale; label: string }[] = [{ value: "id", label: "Indonesia" }, { value: "en", label: "English" }];
  return (
    <div>
      <Row label={t.settings.theme}>
        <Segmented label={t.settings.theme} value={theme} options={themes} onChange={(value) => updatePrefs({ theme: value })} />
      </Row>
      <Row label={t.settings.language}>
        <Segmented label={t.settings.language} value={locale} options={locales} onChange={(value) => updatePrefs({ locale: value })} />
      </Row>
    </div>
  );
}

function DataSettings() {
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
    <div>
      <Row label={t.settings.clearHistory} description={done ? t.settings.cleared : t.settings.clearHistoryDesc}>
        <Button type="button" variant="outline" size="sm" className="text-destructive hover:text-destructive" onClick={() => setConfirming(true)}>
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
    </div>
  );
}
