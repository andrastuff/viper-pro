"use client";

import * as React from "react";
import { Activity, Bot, GitFork, Puzzle, Settings, ShieldCheck, Sparkles, Users } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { standaloneAuth } from "@/lib/auth/session";
import { updatePrefs, usePrefs, type DelegationMode } from "@/lib/prefs";
import { useSubAgentsAvailability } from "@/lib/agents/use-sub-agents";
import { openSettingsTab } from "@/lib/settings/navigation";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { cn } from "@/lib/utils";

const DELEGATION_ICONS: Record<DelegationMode, React.ReactNode> = {
  auto: <GitFork className="text-[var(--brand-viper)]" />,
  off: <ShieldCheck className="text-muted-foreground" />,
};

interface ComposerGearMenuProps {
  readonly disabled: boolean;
  readonly compact: boolean;
  readonly onSendToAgent: () => void;
}

function GearShortcuts({ onSendToAgent }: { readonly onSendToAgent: () => void }) {
  const { t } = useI18n();
  const dispatch = (name: string) => () => window.dispatchEvent(new CustomEvent(name));
  return (
    <>
      <MenuLabel>Agen &amp; Pengaturan</MenuLabel>
      <MenuItem icon={<Bot />} description="Kirim tugas atau draft ke agen permanen" onSelect={onSendToAgent}>
        {t.message.sendToAgent}
      </MenuItem>
      <MenuItem icon={<Users />} description="Atur profil agen & sub-agent kustom" onSelect={() => openSettingsTab("agents")}>
        Tim Agen &amp; Sub-Agent
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={<Sparkles />} description="Buka katalog & instalasi skills (/skills)" onSelect={dispatch("viper:open-skills")}>
        {t.nav.skills}
      </MenuItem>
      <MenuItem icon={<Puzzle />} description="Claude Pro, Google Workspace & Telegram (/plugins)" onSelect={() => openSettingsTab("plugins")}>
        Kelola Plugin
      </MenuItem>
      <MenuItem icon={<Activity />} description="Status runtime, model & integrasi (/status)" onSelect={dispatch("viper:open-status")}>
        Status Sistem
      </MenuItem>
    </>
  );
}

/** Gear menu housing sub-agent delegation, agent routing, and quick shortcuts (/ commands mirror). */
export function ComposerGearMenu({ disabled, compact, onSendToAgent }: ComposerGearMenuProps) {
  const { t } = useI18n();
  const { delegation } = usePrefs();
  const subAgentsEnabled = useSubAgentsAvailability();
  const showAgents = standaloneAuth() && !compact;

  if (!subAgentsEnabled && !showAgents) return null;

  const modes: DelegationMode[] = ["auto", "off"];
  const hasOverride = subAgentsEnabled && delegation === "off";

  return (
    <Menu
      side="top"
      align="start"
      wrapperClassName="shrink-0"
      className="w-72"
      trigger={({ toggle, ref, ...aria }) => (
        <button
          ref={ref}
          type="button"
          onClick={toggle}
          disabled={disabled}
          aria-label="Pengaturan agen dan opsi"
          title="Pengaturan agen, sub-agent & pintasan (/)"
          {...aria}
          className={cn(
            "relative flex size-8 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
            hasOverride && "text-[var(--brand-viper)]",
          )}
        >
          <Settings className="size-4" />
          {hasOverride ? <span aria-hidden className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-amber-500" /> : null}
        </button>
      )}
    >
      {subAgentsEnabled ? (
        <>
          <MenuLabel>{t.delegation.label}</MenuLabel>
          {modes.map((mode) => (
            <MenuItem
              key={mode}
              icon={DELEGATION_ICONS[mode]}
              description={t.delegation[mode].desc}
              checked={mode === delegation}
              onSelect={() => updatePrefs({ delegation: mode })}
            >
              {`${t.delegation.label}: ${t.delegation[mode].title}`}
            </MenuItem>
          ))}
        </>
      ) : null}
      {subAgentsEnabled && showAgents ? <MenuSeparator /> : null}
      {showAgents ? <GearShortcuts onSendToAgent={onSendToAgent} /> : null}
    </Menu>
  );
}
