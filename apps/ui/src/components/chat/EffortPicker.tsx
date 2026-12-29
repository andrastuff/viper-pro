"use client";

import * as React from "react";
import { Gauge, Sparkles, Zap } from "lucide-react";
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
          title={t.effort[effort].title}
          aria-label={`${t.effort.label}: ${t.effort[effort].title}`}
          {...aria}
          className="flex h-8 items-center gap-1.5 rounded-[10px] px-2 text-[13px] font-medium whitespace-nowrap text-foreground/80 outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-75 [&_svg]:size-4"
        >
          {ICONS[effort]}<span className="hidden @lg/toolbar:inline">{t.effort[effort].title}</span>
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
