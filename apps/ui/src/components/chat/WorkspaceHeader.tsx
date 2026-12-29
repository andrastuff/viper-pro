"use client";

import { Layers, Monitor, Moon, PanelLeftOpen, SquarePen, Sun } from "lucide-react";
import { Menu, MenuItem } from "@/components/ui/menu";
import { useI18n } from "@/lib/i18n";
import { usePrefs, updatePrefs } from "@/lib/prefs";
import { cn } from "@/lib/utils";
import { IconButton } from "./Sidebar";
import { TokenUsageMenu } from "./TokenUsageMenu";

function ThemeMenu() {
  const { t } = useI18n();
  const { theme } = usePrefs();
  const options = [
    { id: "system", icon: Monitor, label: t.settings.themeSystem },
    { id: "light", icon: Sun, label: t.settings.themeLight },
    { id: "dark", icon: Moon, label: t.settings.themeDark },
  ] as const;
  const Icon = options.find(option => option.id === theme)?.icon ?? Monitor;
  return (
    <Menu align="end" trigger={({ toggle, ref, ...aria }) => (
      <button type="button" ref={ref} {...aria} onClick={toggle} aria-label={t.settings.theme} title={t.settings.theme}
        className="grid size-9 place-items-center rounded-xl text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
        <Icon className="size-[18px]" />
      </button>
    )}>
      {options.map(option => (
        <MenuItem key={option.id} icon={<option.icon />} checked={theme === option.id} onSelect={() => updatePrefs({ theme: option.id })}>
          {option.label}
        </MenuItem>
      ))}
    </Menu>
  );
}

export function WorkspaceHeader({ sidebarOpen, onOpenSidebar, onNewChat, artifactsOpen, hasCodeGraph, onToggleArtifacts }: {
  readonly sidebarOpen: boolean; readonly onOpenSidebar: () => void; readonly onNewChat: () => void;
  readonly artifactsOpen: boolean; readonly hasCodeGraph: boolean; readonly onToggleArtifacts: () => void;
}) {
  const { t, locale } = useI18n();
  return (
    <header className="@container flex h-14 shrink-0 items-center justify-between gap-1 px-2 sm:h-16 sm:px-5">
      <div className="flex shrink-0 items-center gap-1">
        {!sidebarOpen && <>
          <IconButton label={t.nav.toggleSidebar} onClick={onOpenSidebar}><PanelLeftOpen /></IconButton>
          <IconButton label={t.nav.newChat} onClick={onNewChat}><SquarePen /></IconButton>
        </>}
      </div>
      <div className="flex min-w-0 items-center gap-1 @lg:gap-2">
        <TokenUsageMenu />
        <ThemeMenu />
        <button type="button" aria-label={t.artifacts.toggle} title={t.artifacts.toggle} aria-pressed={artifactsOpen}
          onClick={onToggleArtifacts}
          className={cn("relative flex h-9 shrink-0 items-center gap-2 rounded-xl border border-border bg-card px-2.5 text-[13px] font-medium outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring @lg:px-3",
            artifactsOpen && "border-brand-viper/30 bg-brand-viper/10 text-brand-viper")}>
          <Layers aria-hidden className="size-4" />
          <span className="hidden @lg:inline">{locale === "id" ? "Artefak" : "Artifacts"}</span>
          {hasCodeGraph && !artifactsOpen && <span aria-hidden className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-brand-viper ring-2 ring-background" />}
        </button>
      </div>
    </header>
  );
}
