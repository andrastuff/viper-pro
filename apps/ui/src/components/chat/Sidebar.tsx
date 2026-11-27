"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, Copy, FolderClosed, PanelLeft, Plus, Search, Sparkles } from "lucide-react";
import { PluginsButton } from "@/components/plugins/PluginsButton";
import { useI18n } from "@/lib/i18n";
import { ViperIcon } from "@/components/ui/viper-icon";
import { cn } from "@/lib/utils";
import { isProEdition } from "@/lib/edition";
import { HistoryList } from "./HistoryList";
import { ProfileMenu } from "./ProfileMenu";
import { NAV_ITEM_CLASS } from "./nav-item";

export interface SidebarProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onNewChat: () => void;
  readonly onSelect: (id: string) => void;
  readonly onOpenSettings: () => void;
  readonly onOpenSkills?: () => void;
  readonly onOpenArtifacts?: () => void;
  readonly onOpenSearch?: () => void;
}

/** Full-page sidebar (/chat), Claude-style: window controls, main nav list, project/chat tree, account. */
export function Sidebar({ open, onClose, onNewChat, onSelect, onOpenSettings, onOpenSkills, onOpenArtifacts, onOpenSearch }: SidebarProps) {
  const { t } = useI18n();
  return (
    <>
      <div aria-hidden onClick={onClose}
        className={cn("fixed inset-0 z-30 bg-black/40 backdrop-blur-xs md:hidden", open ? "block" : "hidden")} />
      <aside
        aria-label={t.history.title}
        className={cn(
          "z-40 flex h-dvh w-[272px] shrink-0 flex-col border-r border-border/60 glass-bar",
          "fixed inset-y-0 left-0 md:static",
          open ? "flex" : "hidden",
        )}
      >
        <TopBar onClose={onClose} />
        <nav aria-label="Menu" className="flex flex-col gap-px px-2">
          <button type="button" onClick={onNewChat}
            className={cn(NAV_ITEM_CLASS, "bg-foreground/[0.07] font-medium text-foreground hover:bg-foreground/[0.1]")}>
            <Plus />
            <span>{t.nav.newChat}</span>
          </button>
          <NavItem icon={<Search />} label={t.nav.search} onClick={() => onOpenSearch?.()} />
          <NavItem icon={<FolderClosed />} label={t.nav.projects} onClick={() => scrollToSection(t.history.projects)} />
          {onOpenArtifacts ? <NavItem icon={<Copy />} label={t.nav.artifacts} onClick={onOpenArtifacts} /> : null}
          {onOpenSkills ? <NavItem icon={<Sparkles />} label={t.nav.skills ?? "Skills"} onClick={onOpenSkills} /> : null}
          <PluginsButton />
        </nav>
        <div className="min-h-0 flex-1 flex flex-col px-2 pb-2 pt-4">
          <HistoryList onSelect={onSelect} onActiveDeleted={onNewChat} enabled={open} />
        </div>
        <div className="border-t border-border/60 p-2">
          <ProfileMenu onOpenSettings={onOpenSettings} />
        </div>
      </aside>
    </>
  );
}

/** Window-style top row: collapse, back/forward (browser history) and the Viper badge on the right. */
function TopBar({ onClose }: { readonly onClose: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex h-12 shrink-0 items-center gap-0.5 px-3">
      <IconButton label={t.nav.toggleSidebar} onClick={onClose}><PanelLeft /></IconButton>
      <IconButton label={t.nav.back} onClick={() => window.history.back()}><ChevronLeft /></IconButton>
      <IconButton label={t.nav.forward} onClick={() => window.history.forward()} className="text-muted-foreground/60"><ChevronRight /></IconButton>
      <span className="ml-auto flex items-center gap-2 rounded-[10px] border border-border/60 bg-background/60 py-1 pl-1 pr-2.5 shadow-2xs">
        <span aria-hidden className="flex size-6 items-center justify-center rounded-[7px] brand-gradient gloss text-white">
          <ViperIcon size={13} />
        </span>
        <span className="text-[12.5px] font-semibold tracking-tight">{isProEdition() ? "Viper Pro" : "Ask Viper"}</span>
      </span>
    </div>
  );
}

/** Scrolls the tree to a section by its accessible name (e.g. "Projects") and expands it if collapsed. */
function scrollToSection(label: string) {
  const section = document.querySelector<HTMLElement>(`aside section[aria-label="${CSS.escape(label)}"]`);
  if (!section) return;
  section.scrollIntoView({ behavior: "smooth", block: "start" });
  const toggle = section.querySelector<HTMLButtonElement>("button[aria-expanded='false']");
  if (toggle && toggle.closest("section") === section && !toggle.closest("li")) toggle.click();
}

function NavItem({ icon, label, onClick }: { readonly icon: React.ReactNode; readonly label: string; readonly onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={NAV_ITEM_CLASS}>
      {icon}
      <span>{label}</span>
    </button>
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
      className={cn("flex size-8 items-center justify-center rounded-[10px] text-muted-foreground outline-none transition-all hover:bg-accent hover:text-foreground active:scale-95 focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-[17px]", className)}>
      {children}
    </button>
  );
}
