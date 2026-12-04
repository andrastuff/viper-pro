"use client";

import * as React from "react";
import { PanelLeftClose, Sparkles, SquarePen } from "lucide-react";
import { PluginsButton } from "@/components/plugins/PluginsButton";
import { useI18n } from "@/lib/i18n";
import { ViperIcon } from "@/components/ui/viper-icon";
import { cn } from "@/lib/utils";
import { isProEdition } from "@/lib/edition";
import { HistoryList } from "./HistoryList";
import { ProfileMenu } from "./ProfileMenu";

export interface SidebarProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onNewChat: () => void;
  readonly onSelect: (id: string) => void;
  readonly onOpenSettings: () => void;
  readonly onOpenAbout?: () => void;
  readonly onOpenSkills?: () => void;
}

/** Full-page sidebar (/chat): brand + collapse, New chat, history, account menu. Overlay below md. */
export function Sidebar({ open, onClose, onNewChat, onSelect, onOpenSettings, onOpenAbout, onOpenSkills }: SidebarProps) {
  const { t } = useI18n();
  return (
    <>
      <div aria-hidden onClick={onClose}
        className={cn("fixed inset-0 z-30 bg-black/40 backdrop-blur-xs md:hidden", open ? "block" : "hidden")} />
      <aside
        aria-label={t.history.title}
        className={cn(
          "z-40 flex h-dvh w-[268px] shrink-0 flex-col border-r border-border/70 bg-muted/30 dark:bg-muted/15 backdrop-blur-xs",
          "fixed inset-y-0 left-0 bg-background md:static md:bg-muted/30",
          open ? "flex" : "hidden",
        )}
      >
        <div className="flex h-14 items-center justify-between px-3">
          <div className="flex items-center gap-2.5 px-1">
            <span aria-hidden className="flex size-7 items-center justify-center rounded-lg bg-[var(--brand-viper)] text-white shadow-xs ring-1 ring-white/20">
              <ViperIcon size={15} />
            </span>
            <div className="flex flex-col">
              <span className="text-[14px] font-bold tracking-tight text-foreground leading-none">
                {isProEdition() ? "Viper Pro" : "Ask Viper"}
              </span>
            </div>
          </div>
          <IconButton label={t.nav.toggleSidebar} onClick={onClose}><PanelLeftClose /></IconButton>
        </div>
        <div className="space-y-1 px-2.5">
          <button type="button" onClick={onNewChat}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] font-medium text-foreground outline-none transition-colors hover:bg-accent/80 active:scale-[0.99] focus-visible:ring-2 focus-visible:ring-ring">
            <SquarePen className="size-4 text-[var(--brand-viper)] shrink-0" />
            <span>{t.nav.newChat}</span>
          </button>
          {onOpenSkills ? (
            <button type="button" onClick={onOpenSkills}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] font-medium text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground active:scale-[0.99] focus-visible:ring-2 focus-visible:ring-ring">
              <Sparkles className="size-4 text-[var(--brand-viper)] shrink-0" />
              <span>{t.nav.skills ?? "Skills"}</span>
            </button>
          ) : null}
          <PluginsButton />
        </div>
        <div className="my-2 border-t border-border/50 mx-3" />
        <div className="min-h-0 flex-1 flex flex-col px-2 pb-2">
          <HistoryList onSelect={onSelect} onActiveDeleted={onNewChat} enabled={open} />
        </div>
        <div className="border-t border-border/70 p-2">
          <ProfileMenu onOpenSettings={onOpenSettings} onOpenAbout={onOpenAbout} />
        </div>
      </aside>
    </>
  );
}

export function IconButton({ label, onClick, children, className }: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
  readonly className?: string;
}) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label}
      className={cn("flex size-8 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-[17px]", className)}>
      {children}
    </button>
  );
}
