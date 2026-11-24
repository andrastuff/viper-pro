"use client";

import * as React from "react";
import { ChevronDown, Gauge, Sparkles, Zap } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { updatePrefs, usePrefs, type Effort } from "@/lib/prefs";
import { useModelConfig } from "@/lib/chat/use-model-config";
import { Menu, MenuItem, MenuLabel } from "@/components/ui/menu";

const ICONS: Record<Effort, React.ReactNode> = { low: <Zap />, medium: <Gauge />, high: <Sparkles /> };

/** Composer mode: how hard the model thinks for the next message (engine StartRun.options.effort). Remembered per browser. */
export function EffortPicker({ disabled }: { readonly disabled?: boolean }) {
  const { t } = useI18n();
  const { effort } = usePrefs();
  const { selectModel } = useModelConfig();
  const levels: Effort[] = ["low", "medium", "high"];

  const handleSelect = (level: Effort) => {
    updatePrefs({ effort: level });
    void selectModel({ effort: level }).catch(() => undefined);
  };
  return (
    <Menu
      side="top"
      trigger={({ toggle, ref, ...aria }) => (
        <button
          ref={ref}
          type="button"
          onClick={toggle}
          disabled={disabled}
          aria-label={`${t.effort.label}: ${t.effort[effort].title}`}
          {...aria}
          className="flex h-8 items-center gap-1.5 rounded-full px-2.5 text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 [&_svg]:size-4"
        >
          {ICONS[effort]}
          <span>{t.effort[effort].title}</span>
          <ChevronDown className="!size-3.5" />
        </button>
      )}
      className="w-64"
    >
      <MenuLabel>{t.effort.label}</MenuLabel>
      {levels.map((level) => (
        <MenuItem key={level} icon={ICONS[level]} description={t.effort[level].desc} checked={level === effort}
          onSelect={() => handleSelect(level)}>
          {t.effort[level].title}
        </MenuItem>
      ))}
    </Menu>
  );
}
