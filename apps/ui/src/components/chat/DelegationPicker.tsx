"use client";

import * as React from "react";
import { ChevronDown, GitFork, ShieldCheck } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { updatePrefs, usePrefs, type DelegationMode } from "@/lib/prefs";
import { Menu, MenuItem, MenuLabel } from "@/components/ui/menu";
import { useSubAgentsAvailability } from "@/lib/agents/use-sub-agents";

const ICONS: Record<DelegationMode, React.ReactNode> = {
  auto: <GitFork />,
  off: <ShieldCheck />,
};

/**
 * Sub-agent delegation control: "Delegasi · Mati / Otomatis" in the composer.
 * Rendered only when sub-agents are enabled on the server (VIPER_SUB_AGENTS=on).
 * Controls whether Viper can spawn sub-agents for parallel work in this run.
 */
export function DelegationPicker({ disabled }: { readonly disabled?: boolean }) {
  const { t } = useI18n();
  const { delegation } = usePrefs();
  const enabled = useSubAgentsAvailability();

  // If sub-agents are not enabled on the server, hide the control entirely.
  if (!enabled) return null;

  const modes: DelegationMode[] = ["auto", "off"];

  return (
    <Menu
      side="top"
      trigger={({ toggle, ref, ...aria }) => (
        <button
          ref={ref}
          type="button"
          onClick={toggle}
          disabled={disabled}
          aria-label={`${t.delegation.label}: ${t.delegation[delegation].title}`}
          {...aria}
          className="flex h-8 items-center gap-1.5 rounded-full px-2.5 text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 [&_svg]:size-4"
        >
          {ICONS[delegation]}
          <span>{`${t.delegation.label}: ${t.delegation[delegation].title}`}</span>
          <ChevronDown className="!size-3.5" />
        </button>
      )}
      className="w-64"
    >
      <MenuLabel>{t.delegation.label}</MenuLabel>
      {modes.map((mode) => (
        <MenuItem
          key={mode}
          icon={ICONS[mode]}
          description={t.delegation[mode].desc}
          checked={mode === delegation}
          onSelect={() => updatePrefs({ delegation: mode })}
        >
          {t.delegation[mode].title}
        </MenuItem>
      ))}
    </Menu>
  );
}
